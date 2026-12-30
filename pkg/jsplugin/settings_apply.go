package jsplugin

import (
	"context"
	"fmt"
	"strings"
)

// settingsDerivation is the optional contribution a plugin's applySettings
// export makes: extra client models and their display/billing metadata. The
// host merges it into the plugin's metadata once per settings change, so all
// existing consumers (routing, catalog, pricing) keep reading one Meta.
type settingsDerivation struct {
	ModelResolutions map[string][]ModelResolution
	Models           []string
	UsageProfiles    []UsageProfile
	RequestSchema    map[string][]RequestParameter
}

// metaHasSettingsDerivation reports whether a plugin with an empty declared
// model list still publishes models: it must declare settings and export the
// applySettings hook that derives them.
func metaHasSettingsDerivation(meta *Meta, engine *Engine) bool {
	return meta != nil && meta.Settings != nil && engine != nil && engine.HasExport("applySettings")
}

// settingsDriven reports whether a plugin publishes its models from settings.
// Such a plugin is derived even when no settings are stored, so its declared
// defaults reach routing, the catalog and the pricing editor.
func settingsDriven(plugin *LoadedPlugin) bool {
	return plugin != nil && metaHasSettingsDerivation(&plugin.Meta, plugin.Engine)
}

// ValidatePluginSettings checks a saved settings object against the plugin's
// declared schema and its own applySettings hook, without side effects. It is
// what the administration API uses before persisting a draft.
func ValidatePluginSettings(plugin *LoadedPlugin, settings map[string]any) error {
	_, err := DerivePluginSettings(plugin, settings)
	return err
}

// DerivePluginSettings returns the plugin metadata that results from applying
// settings. A plugin without settings, or without an applySettings export,
// contributes nothing and the base plugin is returned unchanged.
func DerivePluginSettings(plugin *LoadedPlugin, settings map[string]any) (*LoadedPlugin, error) {
	if plugin == nil {
		return nil, fmt.Errorf("plugin is required")
	}
	if plugin.Meta.Settings == nil {
		if len(settings) > 0 {
			return nil, fmt.Errorf("plugin %s does not accept settings", plugin.Meta.Key)
		}
		return plugin, nil
	}
	if settings == nil {
		settings = map[string]any{}
	}
	if err := ValidateSettings(plugin.Meta.Settings, settings); err != nil {
		return nil, fmt.Errorf("plugin %s settings: %w", plugin.Meta.Key, err)
	}
	if !plugin.Engine.HasExport("applySettings") {
		return plugin, nil
	}
	value, err := plugin.Engine.Call(context.Background(), "applySettings", settings)
	if err != nil {
		return nil, fmt.Errorf("plugin %s applySettings: %w", plugin.Meta.Key, err)
	}
	if value == nil {
		return plugin, nil
	}
	object, ok := value.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("plugin %s applySettings must return an object", plugin.Meta.Key)
	}
	derivation, err := decodeSettingsDerivation(object, plugin.Meta.Models)
	if err != nil {
		return nil, fmt.Errorf("plugin %s applySettings: %w", plugin.Meta.Key, err)
	}
	return mergeSettingsDerivation(plugin, derivation)
}

func decodeSettingsDerivation(object map[string]any, baseModels []string) (settingsDerivation, error) {
	derivation := settingsDerivation{}
	for key := range object {
		switch key {
		case "models", "usageProfiles", "requestSchema", "modelResolutions":
		default:
			return settingsDerivation{}, fmt.Errorf("has unknown field %q", key)
		}
	}
	if rawModels, exists := object["models"]; exists {
		models, err := strictStringSlice(object, "models")
		if err != nil {
			return settingsDerivation{}, err
		}
		seen := make(map[string]struct{}, len(baseModels)+len(models))
		for _, model := range baseModels {
			seen[strings.ToLower(model)] = struct{}{}
		}
		for _, model := range models {
			model = strings.TrimSpace(model)
			if model == "" {
				return settingsDerivation{}, fmt.Errorf("models must not contain an empty name")
			}
			folded := strings.ToLower(model)
			if _, duplicate := seen[folded]; duplicate {
				return settingsDerivation{}, fmt.Errorf("model %q is declared more than once", model)
			}
			seen[folded] = struct{}{}
			derivation.Models = append(derivation.Models, model)
		}
		_ = rawModels
	}
	allModels := append(append([]string{}, baseModels...), derivation.Models...)
	if rawProfiles, exists := object["usageProfiles"]; exists {
		profiles, err := decodeUsageProfiles(rawProfiles)
		if err != nil {
			return settingsDerivation{}, err
		}
		declared := make(map[string]struct{}, len(allModels))
		for _, model := range baseModels {
			declared[strings.ToLower(model)] = struct{}{}
		}
		for _, model := range derivation.Models {
			declared[strings.ToLower(model)] = struct{}{}
		}
		claimed := make(map[string]struct{}, len(allModels))
		for index, profile := range profiles {
			if len(profile.Models) == 0 {
				return settingsDerivation{}, fmt.Errorf("usageProfiles[%d] requires models", index)
			}
			for _, model := range profile.Models {
				folded := strings.ToLower(model)
				if _, exists := declared[folded]; !exists {
					return settingsDerivation{}, fmt.Errorf("usageProfiles[%d] model %q is not declared", index, model)
				}
				if _, duplicate := claimed[folded]; duplicate {
					return settingsDerivation{}, fmt.Errorf("usageProfiles[%d] model %q is profiled more than once", index, model)
				}
				claimed[folded] = struct{}{}
			}
		}
		derivation.UsageProfiles = profiles
	}
	if rawSchema, exists := object["requestSchema"]; exists {
		schema, err := decodeRequestSchema(rawSchema, allModels)
		if err != nil {
			return settingsDerivation{}, err
		}
		for model := range schema {
			if _, isBase := indexFolded(baseModels, model); isBase {
				return settingsDerivation{}, fmt.Errorf("requestSchema may only describe models added by settings, not %q", model)
			}
		}
		derivation.RequestSchema = schema
	}
	if raw, exists := object["modelResolutions"]; exists {
		var err error
		derivation.ModelResolutions, err = decodeModelResolutions(raw)
		if err != nil {
			return settingsDerivation{}, err
		}
	}
	return derivation, nil
}

func indexFolded(models []string, model string) (string, bool) {
	folded := strings.ToLower(model)
	for _, item := range models {
		if strings.ToLower(item) == folded {
			return item, true
		}
	}
	return "", false
}

func mergeSettingsDerivation(plugin *LoadedPlugin, derivation settingsDerivation) (*LoadedPlugin, error) {
	if len(derivation.Models) == 0 && len(derivation.UsageProfiles) == 0 && len(derivation.RequestSchema) == 0 && len(derivation.ModelResolutions) == 0 {
		return plugin, nil
	}
	meta := cloneMeta(plugin.Meta)
	if derivation.ModelResolutions != nil {
		meta.ModelResolutions = cloneModelResolutions(derivation.ModelResolutions)
	}
	meta.Models = append(meta.Models, derivation.Models...)
	// Derived profiles come first so a family whose tiers settings changed
	// replaces the declared profile for the same model instead of adding a
	// second, unreachable one behind it.
	meta.UsageProfiles = append(append([]UsageProfile(nil), derivation.UsageProfiles...), meta.UsageProfiles...)
	if len(derivation.RequestSchema) > 0 {
		if meta.RequestSchema == nil {
			meta.RequestSchema = make(map[string][]RequestParameter, len(derivation.RequestSchema))
		}
		for model, parameters := range derivation.RequestSchema {
			meta.RequestSchema[model] = parameters
		}
	}
	return &LoadedPlugin{Meta: meta, Engine: plugin.Engine, Settings: plugin.Settings}, nil
}

// withSettings returns a copy of plugin running the stored settings. A stored
// object for a plugin that no longer accepts settings, or one that no longer
// validates, is reported to the caller and the plugin keeps its base metadata
// so traffic continues with the declared models. A settings-driven plugin is
// always derived, because its declared metadata carries no models of its own.
func withSettings(plugin *LoadedPlugin, settings map[string]any) (*LoadedPlugin, error) {
	if plugin == nil {
		return nil, fmt.Errorf("plugin is required")
	}
	if len(settings) == 0 && !settingsDriven(plugin) {
		return plugin, nil
	}
	derived, err := DerivePluginSettings(plugin, settings)
	if err != nil {
		return nil, err
	}
	if derived == plugin {
		derived = cloneLoadedPlugin(plugin)
	}
	derived.Settings = cloneSettings(settings)
	return derived, nil
}

// cloneLoadedPlugin returns a copy of plugin that shares the compiled engine
// and metadata but owns its Settings field, so a caller may attach settings
// without mutating the cached base plugin.
func cloneLoadedPlugin(plugin *LoadedPlugin) *LoadedPlugin {
	if plugin == nil {
		return nil
	}
	copied := *plugin
	return &copied
}

// derivePluginsWithSettings applies stored settings to both registry layers.
// It returns the derived maps and the per-key failure reasons; a failed key
// keeps its base plugin.
func derivePluginsWithSettings(
	factory, override map[string]*LoadedPlugin,
	settings map[string]map[string]any,
) (map[string]*LoadedPlugin, map[string]*LoadedPlugin, map[string]string) {
	errorsByKey := map[string]string{}
	derive := func(source map[string]*LoadedPlugin) map[string]*LoadedPlugin {
		derived := make(map[string]*LoadedPlugin, len(source))
		for key, plugin := range source {
			values := settings[key]
			if len(values) == 0 && !settingsDriven(plugin) {
				derived[key] = plugin
				continue
			}
			next, err := withSettings(plugin, values)
			if err != nil {
				errorsByKey[key] = err.Error()
				derived[key] = plugin
				continue
			}
			derived[key] = next
		}
		return derived
	}
	return derive(factory), derive(override), errorsByKey
}

func cloneSettings(settings map[string]any) map[string]any {
	if len(settings) == 0 {
		return nil
	}
	clone := make(map[string]any, len(settings))
	for key, value := range settings {
		clone[key] = cloneSettingsValue(value)
	}
	return clone
}

func cloneSettingsValue(value any) any {
	switch typed := value.(type) {
	case map[string]any:
		clone := make(map[string]any, len(typed))
		for key, member := range typed {
			clone[key] = cloneSettingsValue(member)
		}
		return clone
	case []any:
		clone := make([]any, len(typed))
		for index, member := range typed {
			clone[index] = cloneSettingsValue(member)
		}
		return clone
	default:
		return value
	}
}
