package model

import (
	"context"
	"fmt"
	"reflect"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"gorm.io/gorm"
)

// PricingChannel contains only public capability and price data. Credentials
// and transport settings never enter the pricing response or admin draft.
type PricingChannel struct {
	ReferenceMediaSchema *jsplugin.SettingsField              `json:"reference_media_schema,omitempty"`
	ChannelID            int                                  `json:"channel_id"`
	ChannelName          string                               `json:"channel_name"`
	EnableGroups         []string                             `json:"enable_groups"`
	BillingExpr          string                               `json:"billing_expr"`
	BillingMode          string                               `json:"billing_mode"`
	BillingUsageSchema   map[string]jsplugin.UsageFieldSchema `json:"billing_usage_schema"`
	RequestParameters    []jsplugin.RequestParameter          `json:"request_parameters,omitempty"`
	Resolutions          []PricingChannelResolution           `json:"resolutions"`
	Stale                bool                                 `json:"stale,omitempty"`
}

type PricingChannelResolution struct {
	jsplugin.ModelResolution
	ReferenceMedia map[string]any `json:"reference_media"`
}

// channelTaskModel resolves a model against this channel, not the discovery
// union, which can contain resolutions only another channel serves.
func channelTaskModel(channel *Channel, generation *jsplugin.RoutingGeneration, name string) (*jsplugin.LoadedPlugin, string, bool) {
	if (channel.Type != 60 && channel.Type != 61) || !channel.GetSetting().BindsTaskPlugin("meaicc") || !slices.Contains(channel.GetModels(), name) {
		return nil, "", false
	}
	plugin, ok := generation.Get("meaicc")
	if !ok {
		return nil, "", false
	}
	plugin = plugin.ForChannel(channel.Id)
	mapping := map[string]string{}
	if err := common.UnmarshalJsonStr(channel.GetModelMapping(), &mapping); err != nil && channel.GetModelMapping() != "" {
		return nil, "", false
	}
	mapped, cyclic := followChannelModelMapping(mapping, name)
	if cyclic {
		return nil, "", false
	}
	for _, model := range []string{mapped, name} {
		for _, declared := range plugin.Meta.Models {
			if strings.EqualFold(declared, model) {
				return plugin, declared, true
			}
		}
	}
	return nil, "", false
}

func validateChannelModelPricing(db *gorm.DB, name, option string, value, previous any, generation *jsplugin.RoutingGeneration) error {
	entries, ok := value.(map[string]any)
	if !ok || entries == nil {
		return fmt.Errorf("channel pricing must be a channel-and-plugin keyed object")
	}
	old, _ := previous.(map[string]any)
	for scope, entry := range entries {
		id, key, _, valid := billing_setting.SplitChannelPricingKey(scope + "::" + name)
		if !valid || key != "meaicc" {
			return fmt.Errorf("invalid meaicc channel pricing key %q", scope)
		}
		var channel Channel
		err := lockForUpdate(db).Select("id", "type", "setting", "models", "model_mapping").First(&channel, id).Error
		plugin, mapped, bound := channelTaskModel(&channel, generation, name)
		if err != nil || !bound {
			if reflect.DeepEqual(old[scope], entry) {
				continue
			}
			return fmt.Errorf("model %s: channel %d is not bound to meaicc or does not serve this model", name, id)
		}
		if option == billing_setting.ChannelBillingExprOption {
			expression, ok := entry.(string)
			if !ok || strings.TrimSpace(expression) == "" {
				return fmt.Errorf("channel %d: billing expression is required", id)
			}
			schema, _ := plugin.Meta.UsageForModels(mapped, name)
			if err := billing_setting.SmokeTestTaskExpr(expression, schema); err != nil {
				return fmt.Errorf("model %s: channel %d: %w", name, id, err)
			}
			continue
		}
		rules, ok := entry.(map[string]any)
		if !ok {
			return fmt.Errorf("channel %d: resolution reference rules must be an object", id)
		}
		if _, err := billing_setting.ApplyMeaiccReferenceMedia(plugin, name, mapped, rules); err != nil {
			return fmt.Errorf("model %s: channel %d: %w", name, id, err)
		}
	}
	return nil
}

func loadPricingChannels(admin bool) ([]Channel, error) {
	var channels []Channel
	query := DB.Select([]string{"id", "name", "type", "status", "models", "model_mapping", "setting", "group"}).Where("type IN ?", []int{60, 61})
	if !admin {
		query = query.Where("status = ?", common.ChannelStatusEnabled)
	}
	if err := query.Order("id").Find(&channels).Error; err != nil {
		return nil, err
	}
	return channels, nil
}

func modelChannelPricing(name string, values map[string]map[string]any, admin bool, channels []Channel, abilities []AbilityWithChannel) ([]PricingChannel, error) {
	generation := jsplugin.DefaultRegistry.Generation()
	result := []PricingChannel{}
	seen := map[int]bool{}
	groups := map[int][]string{}
	if !admin {
        for _, ability := range abilities {
            if ability.Model == name { groups[ability.ChannelId] = append(groups[ability.ChannelId], ability.Group) }
        }
    }
	for i := range channels {
		channel := &channels[i]
		plugin, mapped, ok := channelTaskModel(channel, generation, name)
		if !ok {
			continue
		}
		if !admin && len(groups[channel.Id]) == 0 {
			continue
		}
		key := billing_setting.ChannelPricingKey(channel.Id, "meaicc", name)
		mappedKey := billing_setting.ChannelPricingKey(channel.Id, "meaicc", mapped)
		var rules map[string]any
		if values != nil {
			value, exists := values[billing_setting.ChannelReferenceMediaOption][key]
			if !exists {
				value = values[billing_setting.ChannelReferenceMediaOption][mappedKey]
			}
			rules, _ = value.(map[string]any)
		} else {
			rules = billing_setting.GetChannelReferenceMedia(channel.Id, name, mapped)
		}
		effective, err := billing_setting.ApplyMeaiccReferenceMedia(plugin, name, mapped, rules)
		if err != nil {
			if !admin {
				continue
			}
			effective = plugin
		}
		schema, _ := effective.Meta.UsageForModels(mapped, name)
		expression, hasExpression := billing_setting.ResolveChannelTaskBillingExpr(channel.Id, "meaicc", name, mapped)
		if values != nil {
			for _, candidate := range []string{key, mappedKey} {
				if value, ok := values[billing_setting.ChannelBillingExprOption][candidate].(string); ok {
					expression, hasExpression = value, true
					break
				}
			}
		}
		mode := billing_setting.BillingModeRatio
		if hasExpression {
			mode = billing_setting.BillingModeTieredExpr
		}
		entry := PricingChannel{ChannelID: channel.Id, ChannelName: channel.Name, EnableGroups: strings.Split(channel.Group, ","), BillingExpr: expression, BillingMode: mode, BillingUsageSchema: jsplugin.CloneUsageSchema(schema), RequestParameters: jsplugin.CloneRequestParameters(effective.Meta.RequestForModel(mapped)), Resolutions: []PricingChannelResolution{}}
		if admin && plugin.Meta.Settings != nil {
			schema := plugin.Meta.Settings.Fields["reference_media"]
			entry.ReferenceMediaSchema = &schema
		}
		if !admin {
			entry.EnableGroups = groups[channel.Id]
		}
		for _, resolution := range effective.Meta.ResolutionsForModel(mapped) {
			ruleSettings := effective.Settings
			if admin {
				ruleSettings = plugin.Settings
			}
			media, callErr := effective.Engine.Call(context.Background(), "referenceRules", ruleSettings, mapped, name, resolution.Resolution)
			if callErr != nil {
				continue
			}
			limits, _ := media.(map[string]any)
			entry.Resolutions = append(entry.Resolutions, PricingChannelResolution{ModelResolution: resolution, ReferenceMedia: limits})
		}
		result = append(result, entry)
		seen[channel.Id] = true
	}
	if admin {
		for _, option := range []string{billing_setting.ChannelBillingExprOption, billing_setting.ChannelReferenceMediaOption} {
			for key := range values[option] {
				id, plugin, model, ok := billing_setting.SplitChannelPricingKey(key)
				if !ok || plugin != "meaicc" || model != name || seen[id] {
					continue
				}
				result = append(result, PricingChannel{ChannelID: id, ChannelName: fmt.Sprintf("#%d", id), Stale: true})
				seen[id] = true
			}
		}
	}
	slices.SortFunc(result, func(a, b PricingChannel) int { if a.ChannelID < b.ChannelID { return -1 }; if a.ChannelID > b.ChannelID { return 1 }; return 0 })
	return result, nil
}
