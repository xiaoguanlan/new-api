package model

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestMeaiccChannelPricingDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			kind := common.DatabaseTypeSQLite
			switch dialect {
			case "sqlite": driver = sqlite.Open(filepath.Join(t.TempDir(), "pricing.db"))
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" { t.Skip("TEST_MYSQL_DSN is not configured") }
				driver, kind = mysql.Open(dsn), common.DatabaseTypeMySQL
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" { t.Skip("TEST_POSTGRES_DSN is not configured") }
				driver, kind = postgres.Open(dsn), common.DatabaseTypePostgreSQL
			}
			db, err := gorm.Open(driver, &gorm.Config{})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			previousDB, previousRegistry, previousMap := DB, jsplugin.DefaultRegistry, common.OptionMap
			previousKind, previousMemory := common.MainDatabaseType(), common.MemoryCacheEnabled
			savedBilling := config.GlobalConfig.ExportAllConfigs()
			DB, jsplugin.DefaultRegistry, common.OptionMap = db, jsplugin.NewRegistry(), map[string]string{}
			common.SetMainDatabaseType(kind)
			common.MemoryCacheEnabled = false
			initCol()
			t.Cleanup(func() {
				require.NoError(t, db.Migrator().DropTable(&Ability{}, &Channel{}, &Option{}, &Model{}, &Vendor{}))
				DB, jsplugin.DefaultRegistry, common.OptionMap = previousDB, previousRegistry, previousMap
				common.SetMainDatabaseType(previousKind)
				common.MemoryCacheEnabled = previousMemory
				initCol()
				require.NoError(t, config.GlobalConfig.LoadFromDB(savedBilling))
				InvalidatePricingCache()
				require.NoError(t, sqlDB.Close())
			})
			for range 2 { require.NoError(t, db.AutoMigrate(&Option{}, &Channel{}, &Ability{}, &Model{}, &Vendor{})) }
			var version string
			versionSQL := "SELECT version()"
			if dialect == "sqlite" { versionSQL = "SELECT sqlite_version()" }
			require.NoError(t, db.Raw(versionSQL).Scan(&version).Error)
			t.Logf("%s version: %s", dialect, version)
			source, err := os.ReadFile("../plugins/tasks/meaicc/plugin.js")
			require.NoError(t, err)
			_, err = jsplugin.DefaultRegistry.RegisterFactory(string(source), jsplugin.Options{})
			require.NoError(t, err)
			channels := make([]Channel, 2)
			for i, resolution := range []string{"720p", "1080p"} {
				settings := map[string]any{"families": []any{map[string]any{"name": "video", "defaultResolution": resolution, "tiers": []any{map[string]any{"resolution": resolution, "upstream": "vendor-" + resolution, "duration": "5-15s", "defaultSeconds": 5}}}}}
				channels[i] = Channel{Name: resolution, Type: 61, Models: "alias", ModelMapping: common.GetPointer(`{"alias":"video"}`), Group: fmt.Sprintf("group-%d", i), Status: common.ChannelStatusEnabled, Key: "test-credential"}
				channels[i].SetSetting(dto.ChannelSettings{TaskPluginKey: "meaicc", TaskPluginSettings: map[string]map[string]any{"meaicc": settings}})
				require.NoError(t, db.Create(&channels[i]).Error)
				require.NoError(t, db.Create(&Ability{Group: channels[i].Group, Model: "alias", ChannelId: channels[i].Id, Enabled: true}).Error)
			}
			require.NoError(t, RefreshTaskPluginChannelSettings())
			firstScope := fmt.Sprintf("%d::meaicc", channels[0].Id)
			secondScope := fmt.Sprintf("%d::meaicc", channels[1].Id)
			const expression = `tier("base", 0.5 + u("seconds") * 0.1 + u("input_images") * 0.05)`
			pricing := PricingValues{
				billing_setting.ChannelBillingExprOption: map[string]any{firstScope: expression, secondScope: `tier("base", 2)`},
				billing_setting.ChannelReferenceMediaOption: map[string]any{firstScope: map[string]any{"720p": map[string]any{"image": map[string]any{"enabled": false, "maxCount": float64(0)}}}},
			}
			require.NoError(t, UpdateModelPricing([]ModelPricingChange{{ModelName: "alias", ExpectedVersion: ModelPricingVersion(PricingValues{}), Pricing: pricing}}))
			snapshot, err := GetModelPricingSnapshot([]string{"alias"})
			require.NoError(t, err)
			require.Len(t, snapshot.Entries, 1)
			entry := snapshot.Entries[0]
			assert.Equal(t, pricing, entry.Configured)
			require.Len(t, entry.ChannelVariants, 2)
			assert.Equal(t, "720p", entry.ChannelVariants[0].Resolutions[0].Resolution)
			assert.Equal(t, "1080p", entry.ChannelVariants[1].Resolutions[0].Resolution)
			assert.NotEqual(t, entry.ChannelVariants[0].BillingExpr, entry.ChannelVariants[1].BillingExpr)
			assert.Contains(t, entry.UsageSchema["resolution"].Enum, "720p")

			// Configuration and expression copies remain effective after later edits.
			plugin, ok := jsplugin.DefaultRegistry.Get("meaicc")
			require.True(t, ok)
			frozen, err := billing_setting.ApplyMeaiccReferenceMedia(plugin.ForChannel(channels[0].Id), "alias", "video", billing_setting.GetChannelReferenceMedia(channels[0].Id, "alias", "video"))
			require.NoError(t, err)
			frozenExpression, ok := billing_setting.ResolveChannelTaskBillingExpr(channels[0].Id, "meaicc", "alias", "video")
			require.True(t, ok)
			cost, _, err := billingexpr.RunExprWithRequest(frozenExpression, billingexpr.TokenParams{}, billingexpr.RequestInput{Usage: map[string]any{"seconds": float64(5), "input_images": float64(2)}})
			require.NoError(t, err)
			assert.InDelta(t, 1.1, cost, 1e-9)
			_, err = frozen.Engine.Call(t.Context(), "extractUsage", map[string]any{"model": "alias", "upstreamModel": "video", "settings": frozen.Settings, "requestBody": map[string]any{"seconds": 5, "resolution": "720p", "images": []any{"https://example.test/image.png"}}})
			require.ErrorContains(t, err, "disabled")

			// An invalid material override rolls back the price in the same draft.
			invalid := PricingValues{billing_setting.ChannelBillingExprOption: map[string]any{firstScope: `tier("base", 99)`}, billing_setting.ChannelReferenceMediaOption: map[string]any{firstScope: map[string]any{"1080p": map[string]any{"image": map[string]any{"enabled": true}}}}}
			require.ErrorContains(t, UpdateModelPricing([]ModelPricingChange{{ModelName: "alias", ExpectedVersion: entry.Version, Pricing: invalid}}), "unavailable")
			unchanged, err := GetModelPricingSnapshot([]string{"alias"})
			require.NoError(t, err)
			assert.Equal(t, entry.Version, unchanged.Entries[0].Version)
			assert.Equal(t, entry.Configured, unchanged.Entries[0].Configured)
			invalid = PricingValues{billing_setting.ChannelBillingExprOption: map[string]any{firstScope: `tier("base", u("missing"))`}}
			require.Error(t, UpdateModelPricing([]ModelPricingChange{{ModelName: "alias", ExpectedVersion: entry.Version, Pricing: invalid}}))
			require.ErrorIs(t, UpdateModelPricing([]ModelPricingChange{{ModelName: "alias", ExpectedVersion: "outdated", Pricing: pricing}}), ErrModelPricingConflict)

			// Existing option rows survive repeat migration/reload without rewrites.
			for range 2 {
				require.NoError(t, db.AutoMigrate(&Option{}, &Channel{}, &Ability{}, &Model{}, &Vendor{}))
				var options []Option
				require.NoError(t, db.Find(&options).Error)
				for _, option := range options { require.NoError(t, updateOptionMap(option.Key, option.Value)) }
				require.NoError(t, RefreshTaskPluginChannelSettings())
				reloaded, err := GetModelPricingSnapshot([]string{"alias"})
				require.NoError(t, err)
				assert.Equal(t, entry.Version, reloaded.Entries[0].Version)
			}
			public := pricingByModel(GetPricing())["alias"]
			require.Len(t, public.ChannelPricing, 2)
			assert.Equal(t, []string{"group-0"}, public.ChannelPricing[0].EnableGroups)
			assert.Equal(t, false, public.ChannelPricing[0].Resolutions[0].ReferenceMedia["image"].(map[string]any)["enabled"])
			encoded, err := common.Marshal(public)
			require.NoError(t, err)
			assert.NotContains(t, string(encoded), "test-credential")

			updated := PricingValues{billing_setting.ChannelBillingExprOption: map[string]any{firstScope: `tier("base", 3)`}, billing_setting.ChannelReferenceMediaOption: map[string]any{}}
			require.NoError(t, UpdateModelPricing([]ModelPricingChange{{ModelName: "alias", ExpectedVersion: entry.Version, Pricing: updated}}))
			frozenRules, err := frozen.Engine.Call(t.Context(), "referenceRules", frozen.Settings, "video", "alias", "720p")
			require.NoError(t, err)
			assert.Equal(t, false, frozenRules.(map[string]any)["image"].(map[string]any)["enabled"])
			actualCost, _, err := billingexpr.RunExprWithRequest(frozenExpression, billingexpr.TokenParams{}, billingexpr.RequestInput{Usage: map[string]any{"seconds": float64(10), "input_images": float64(0)}})
			require.NoError(t, err)
			assert.InDelta(t, 1.5, actualCost, 1e-9)
			assert.Equal(t, expression, frozenExpression)
		})
	}
}
