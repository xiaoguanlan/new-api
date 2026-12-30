package model

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func TestTaskPluginEnabledOptionUpdatesRegistry(t *testing.T) {
	originalEnabled := constant.TaskPluginEnabled
	originalMap := common.OptionMap
	common.OptionMap = map[string]string{}
	const key = "option-master-off"
	source := `
export const meta = {apiVersion: 1, key: "option-master-off", name: "Option Master", version: "1.0.0", author: {name: "Test"}, models: ["option-master-model"], fetchMode: "per_task"};
export function buildSubmitRequest() { return {}; }
export function parseSubmitResponse() { return {}; }
export function buildQueryRequest() { return {}; }
export function parseTaskResult() { return {}; }
`
	_, err := jsplugin.DefaultRegistry.RegisterFactory(source, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() {
		constant.TaskPluginEnabled = originalEnabled
		jsplugin.DefaultRegistry.SetEnabled(originalEnabled)
		common.OptionMap = originalMap
	})

	_, ok := jsplugin.DefaultRegistry.Get(key)
	require.True(t, ok)

	require.NoError(t, updateOptionMap("TaskPluginEnabled", "false"))

	assert.False(t, constant.TaskPluginEnabled)
	assert.Equal(t, "false", common.OptionMap["TaskPluginEnabled"])
	_, ok = jsplugin.DefaultRegistry.Get(key)
	assert.False(t, ok)

	require.NoError(t, updateOptionMap("TaskPluginEnabled", "true"))
	_, ok = jsplugin.DefaultRegistry.Get(key)
	assert.True(t, ok)
}

func TestTaskPluginDisabledFactoryKeysOptionUpdatesRegistry(t *testing.T) {
	originalMap := common.OptionMap
	common.OptionMap = map[string]string{}
	const key = "option-factory-off"
	source := `
export const meta = {apiVersion: 1, key: "option-factory-off", name: "Option Factory", version: "1.0.0", author: {name: "Test"}, models: ["option-factory-model"], fetchMode: "per_task"};
export function buildSubmitRequest() { return {}; }
export function parseSubmitResponse() { return {}; }
export function buildQueryRequest() { return {}; }
export function parseTaskResult() { return {}; }
`
	_, err := jsplugin.DefaultRegistry.RegisterFactory(source, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() {
		jsplugin.DefaultRegistry.SetDisabledFactoryKeys(nil)
		common.OptionMap = originalMap
	})

	_, ok := jsplugin.DefaultRegistry.Get(key)
	require.True(t, ok)

	require.NoError(t, updateOptionMap(setting.TaskPluginDisabledFactoryKeysKey, `["option-factory-off"]`))

	assert.Equal(t, `["option-factory-off"]`, common.OptionMap[setting.TaskPluginDisabledFactoryKeysKey])
	_, ok = jsplugin.DefaultRegistry.Get(key)
	assert.False(t, ok)
	assert.Equal(t, []string{key}, jsplugin.DefaultRegistry.Snapshot().DisabledFactory)
}

// The settings option is the only path that applies a stored configuration to
// the live registry, so the option update must publish derived models and keep
// the base plugin serving when the stored object is invalid.
func TestTaskPluginSettingsOptionAppliesConfiguration(t *testing.T) {
	originalMap := common.OptionMap
	common.OptionMap = map[string]string{}
	const key = "option-settings"
	source := `
export const meta = {
  apiVersion: 1, key: "option-settings", name: "Option Settings", version: "1.0.0", author: {name: "Test"},
  models: ["option-settings-base"], fetchMode: "per_task",
  settings: {fields: {extra: {type: "array", item: {type: "object", fields: {
    name: {type: "string", required: true},
    upstream: {type: "string", required: true},
  }}}}},
};
export function applySettings(settings) {
  return {models: (settings.extra || []).map((entry) => entry.name)};
}
export function buildSubmitRequest() { return {}; }
export function parseSubmitResponse() { return {}; }
export function buildQueryRequest() { return {}; }
export function parseTaskResult() { return {}; }
`
	_, err := jsplugin.DefaultRegistry.RegisterFactory(source, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() {
		require.NoError(t, jsplugin.DefaultRegistry.ResetSettings(nil))
		common.OptionMap = originalMap
	})

	stored := `{"` + key + `":{"extra":[{"name":"option-settings-added","upstream":"up-1"}]}}`
	require.NoError(t, updateOptionMap(setting.TaskPluginSettingsKey, stored))
	assert.Equal(t, stored, common.OptionMap[setting.TaskPluginSettingsKey])
	plugin, ok := jsplugin.DefaultRegistry.Get(key)
	require.True(t, ok)
	assert.Contains(t, plugin.Meta.Models, "option-settings-added")
	assert.Equal(t, "up-1", plugin.Settings["extra"].([]any)[0].(map[string]any)["upstream"])

	// A stored object that no longer matches the schema is reported, and the
	// base plugin keeps serving its declared model.
	invalid := `{"` + key + `":{"extra":"not-an-array"}}`
	require.Error(t, updateOptionMap(setting.TaskPluginSettingsKey, invalid))
	plugin, ok = jsplugin.DefaultRegistry.Get(key)
	require.True(t, ok)
	assert.Equal(t, []string{"option-settings-base"}, plugin.Meta.Models)
	assert.NotEmpty(t, jsplugin.DefaultRegistry.SettingsErrors())
}

// The settings option is persisted like every other option, so it must round
// trip on all three supported databases and re-apply after a restart without
// duplicating or losing derived models. Each dialect uses a prefixed table so
// the test never reads or writes real option rows.
func TestTaskPluginSettingsOptionDatabaseMatrix(t *testing.T) {
	const key = "option-settings-matrix"
	source := `
export const meta = {
  apiVersion: 1, key: "option-settings-matrix", name: "Settings Matrix", version: "1.0.0", author: {name: "Test"},
  models: ["matrix-base"], fetchMode: "per_task",
  settings: {fields: {models: {type: "array", item: {type: "object", fields: {
    name: {type: "string", required: true},
    upstream: {type: "string", required: true},
    description: {type: "string", maxLength: 1024},
    enabled: {type: "boolean"},
  }}}}},
};
export function applySettings(settings) {
  return {models: (settings.models || []).filter((entry) => entry.enabled !== false).map((entry) => entry.name),
    modelResolutions: {"matrix-added": [{resolution: "720p", description: (settings.models || [])[0] ? settings.models[0].description : "", enabled: true}]}};
}
export function buildSubmitRequest() { return {}; }
export function parseSubmitResponse() { return {}; }
export function buildQueryRequest() { return {}; }
export function parseTaskResult() { return {}; }
`
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect.kind {
			case "sqlite":
				driver = sqlite.Open(filepath.Join(t.TempDir(), "settings-option.db"))
			default:
				dsn := os.Getenv(dialect.env)
				if dsn == "" {
					t.Skip("set " + dialect.env + " to run this database")
				}
				if dialect.kind == "mysql" {
					driver = mysql.Open(dsn)
				} else {
					driver = postgres.Open(dsn)
				}
			}
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "settings_verify_"}})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			previousDB, previousMap := DB, common.OptionMap
			DB = db
			common.OptionMap = map[string]string{}
			// Running AutoMigrate twice proves the added option key needs no
			// schema change and leaves an existing table alone.
			require.NoError(t, DB.AutoMigrate(&Option{}))
			require.NoError(t, DB.AutoMigrate(&Option{}))
			t.Cleanup(func() {
				require.NoError(t, DB.Migrator().DropTable(&Option{}))
				DB, common.OptionMap = previousDB, previousMap
				require.NoError(t, sqlDB.Close())
				require.NoError(t, jsplugin.DefaultRegistry.ResetSettings(nil))
				jsplugin.DefaultRegistry.Unregister(key)
			})
			versionSQL := "SELECT version()"
			if dialect.kind == "sqlite" {
				versionSQL = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, DB.Raw(versionSQL).Scan(&version).Error)
			t.Logf("%s database version: %s", dialect.kind, version)

			_, err = jsplugin.DefaultRegistry.RegisterFactory(source, jsplugin.Options{})
			require.NoError(t, err)
			stored := `{"` + key + `":{"models":[{"name":"matrix-added","upstream":"up-1","description":"首尾帧 / 5–30s","enabled":true}]}}`
			require.NoError(t, UpdateOption(setting.TaskPluginSettingsKey, stored))

			var saved Option
			require.NoError(t, DB.Where(&Option{Key: setting.TaskPluginSettingsKey}).First(&saved).Error)
			assert.Equal(t, stored, saved.Value)

			// A restart re-reads every option and re-applies the stored value.
			// Running it twice proves the reload is idempotent.
			for range 2 {
				options, err := AllOption()
				require.NoError(t, err)
				require.Len(t, options, 1)
				require.NoError(t, updateOptionMap(options[0].Key, options[0].Value))
				plugin, ok := jsplugin.DefaultRegistry.Get(key)
				require.True(t, ok)
				assert.Equal(t, []string{"matrix-base", "matrix-added"}, plugin.Meta.Models)
				assert.Equal(t, "首尾帧 / 5–30s", plugin.Meta.ResolutionsForModel("matrix-added")[0].Description)
			}
		})
	}
}
