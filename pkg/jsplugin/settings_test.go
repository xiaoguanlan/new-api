package jsplugin

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const settingsTestPlugin = `
export const meta = {
  apiVersion: 1,
  key: "settings-test",
  name: "Settings test",
  version: "1.0.0",
  author: {name: "test"},
  models: ["base-model"],
  fetchMode: "per_task",
  settings: {
    fields: {
      tier: {type: "enum", enum: ["std", "pro"], default: "std"},
      limit: {type: "number", minimum: 1, maximum: 10},
      note: {type: "string", maxLength: 8},
      extraModels: {
        type: "array",
        item: {type: "object", fields: {
          name: {type: "string", required: true},
          upstream: {type: "string", required: true},
        }},
      },
    },
  },
};

export function applySettings(settings) {
  const models = [];
  const profiles = [];
  for (const entry of settings.extraModels || []) {
    models.push(entry.name);
    profiles.push({models: [entry.name], schema: {seconds: {type: "number", unit: "second"}}, examples: []});
  }
  return {models: models, usageProfiles: profiles};
}

export function buildSubmitRequest(ctx) {
  return {url: ctx.baseUrl + "/submit", body: {model: ctx.upstreamModel, settings: ctx.settings}};
}
export function parseSubmitResponse(ctx, response) { return {taskId: "t1", taskData: response.body}; }
export function buildQueryRequest(ctx) { return {url: ctx.baseUrl + "/task/" + ctx.taskId}; }
export function parseTaskResult(ctx, body) { return {status: "SUCCESS"}; }
`

func newSettingsTestPlugin(t *testing.T) *LoadedPlugin {
	t.Helper()
	plugin, err := CompilePlugin(settingsTestPlugin, Options{Key: "settings-test"})
	require.NoError(t, err)
	return plugin
}

func TestSettingsSchemaRejectsInvalidStoredValues(t *testing.T) {
	plugin := newSettingsTestPlugin(t)

	require.NoError(t, ValidateSettings(plugin.Meta.Settings, map[string]any{
		"tier": "pro", "limit": 5, "note": "ok",
		"extraModels": []any{map[string]any{"name": "added", "upstream": "up-1"}},
	}))
	assert.Error(t, ValidateSettings(plugin.Meta.Settings, map[string]any{"tier": "ultra"}))
	assert.Error(t, ValidateSettings(plugin.Meta.Settings, map[string]any{"limit": 0}))
	assert.Error(t, ValidateSettings(plugin.Meta.Settings, map[string]any{"limit": 11}))
	assert.Error(t, ValidateSettings(plugin.Meta.Settings, map[string]any{"unknown": true}))
	assert.Error(t, ValidateSettings(plugin.Meta.Settings, map[string]any{"note": "123456789"}))
	assert.Error(t, ValidateSettings(plugin.Meta.Settings, map[string]any{
		"extraModels": []any{map[string]any{"name": "added"}},
	}), "a required array member is missing")
}

func TestApplySettingsAddsModelsAndProfiles(t *testing.T) {
	plugin := newSettingsTestPlugin(t)

	settings := map[string]any{
		"tier": "pro",
		"extraModels": []any{
			map[string]any{"name": "added-model", "upstream": "up-1"},
		},
	}
	derived, err := DerivePluginSettings(plugin, settings)
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{"base-model", "added-model"}, derived.Meta.Models)
	schema, _ := derived.Meta.UsageForModel("added-model")
	assert.Contains(t, schema, "seconds")

	_, err = DerivePluginSettings(plugin, map[string]any{
		"extraModels": []any{
			map[string]any{"name": "base-model", "upstream": "up-1"},
		},
	})
	assert.Error(t, err, "a settings model may not repeat a declared model")
}

func TestRegistrySettingsChangeValidationIsAtomic(t *testing.T) {
	registry := NewRegistry()
	_, err := registry.Register(settingsTestPlugin, Options{Key: "settings-test"})
	require.NoError(t, err)

	derived, err := registry.ValidateSettingsChange("settings-test", map[string]any{
		"extraModels": []any{map[string]any{"name": "added-model", "upstream": "up-1"}},
	})
	require.NoError(t, err)
	assert.Contains(t, derived.Meta.Models, "added-model")

	// Validation runs JavaScript but publishes nothing.
	_, ok := registry.Generation().GetByModel("added-model")
	assert.False(t, ok, "validation must not publish the derived model")

	require.NoError(t, registry.ResetSettings(map[string]map[string]any{
		"settings-test": {"extraModels": []any{map[string]any{"name": "added-model", "upstream": "up-1"}}},
	}))
	plugin, ok := registry.Generation().GetByModel("added-model")
	require.True(t, ok, "stored settings publish their derived models")
	assert.Contains(t, plugin.Meta.Models, "added-model")
	assert.Empty(t, registry.SettingsErrors())
}

func TestRegistryKeepsBaseMetadataWhenStoredSettingsFail(t *testing.T) {
	registry := NewRegistry()
	_, err := registry.Register(settingsTestPlugin, Options{Key: "settings-test"})
	require.NoError(t, err)

	err = registry.ResetSettings(map[string]map[string]any{
		"settings-test": {"extraModels": []any{map[string]any{"name": "base-model", "upstream": "up-1"}}},
	})
	require.Error(t, err, "a stored object that no longer validates is reported")
	assert.NotEmpty(t, registry.SettingsErrors())
	_, ok := registry.Generation().GetByModel("base-model")
	assert.True(t, ok, "the base plugin keeps serving traffic")
}

const settingsDrivenTestPlugin = `
export const meta = {
  apiVersion: 1,
  key: "settings-driven",
  name: "Settings driven",
  version: "1.0.0",
  author: {name: "test"},
  models: [],
  fetchMode: "per_task",
  settings: {
    fields: {
      models: {
        type: "array",
        item: {type: "object", fields: {
          name: {type: "string", required: true},
          upstream: {type: "string", required: true},
          enabled: {type: "boolean", default: true},
        }},
        default: [{name: "default-model", upstream: "up-default", enabled: true}],
      },
    },
  },
};

const DEFAULT_MODELS = [{name: "default-model", upstream: "up-default", enabled: true}];

export function applySettings(settings) {
  const models = [];
  for (const entry of Array.isArray(settings.models) ? settings.models : DEFAULT_MODELS) {
    if (entry.enabled !== false) models.push(entry.name);
  }
  return {models: models};
}

export function buildSubmitRequest(ctx) { return {url: ctx.baseUrl + "/submit"}; }
export function parseSubmitResponse(ctx, response) { return {taskId: "t1", taskData: response.body}; }
export function buildQueryRequest(ctx) { return {url: ctx.baseUrl + "/task/" + ctx.taskId}; }
export function parseTaskResult(ctx, body) { return {status: "SUCCESS"}; }
`

func TestSettingsDrivenPluginDeclaresNoModelsOfItsOwn(t *testing.T) {
	plugin, err := CompilePlugin(settingsDrivenTestPlugin, Options{Key: "settings-driven"})
	require.NoError(t, err)
	assert.Empty(t, plugin.Meta.Models)

	withoutApply := strings.Replace(settingsDrivenTestPlugin, "export function applySettings(settings)", "function applySettings(settings)", 1)
	_, err = CompilePlugin(withoutApply, Options{Key: "settings-driven"})
	require.Error(t, err, "a plugin without applySettings still has to declare models")
	assert.Contains(t, err.Error(), "models must contain at least one model")

	noSettings := strings.Replace(settingsDrivenTestPlugin, "  models: [],", `  models: [],`, 1)
	noSettings = strings.Replace(noSettings, "  settings: {", "  settingsRemoved: {", 1)
	_, err = CompilePlugin(noSettings, Options{Key: "settings-driven"})
	require.Error(t, err, "an unknown meta field still fails")
}

func TestSettingsDrivenPluginPublishesDefaultsWithoutStoredSettings(t *testing.T) {
	registry := NewRegistry()
	_, err := registry.Register(settingsDrivenTestPlugin, Options{Key: "settings-driven"})
	require.NoError(t, err)

	plugin, ok := registry.Generation().GetByModel("default-model")
	require.True(t, ok, "schema defaults reach the routing generation")
	assert.Contains(t, plugin.Meta.Models, "default-model")

	require.NoError(t, registry.ResetSettings(map[string]map[string]any{
		"settings-driven": {"models": []any{map[string]any{"name": "configured-model", "upstream": "up-1"}}},
	}))
	_, ok = registry.Generation().GetByModel("configured-model")
	assert.True(t, ok, "stored settings replace the default catalogue")
	_, ok = registry.Generation().GetByModel("default-model")
	assert.False(t, ok, "the defaults are not kept next to a stored catalogue")

	require.NoError(t, registry.ResetSettings(nil))
	published, ok := registry.Generation().GetByModel("default-model")
	require.True(t, ok, "clearing settings falls back to the defaults")
	assert.Contains(t, published.Meta.Models, "default-model")
	_, ok = registry.Generation().GetByModel("configured-model")
	assert.False(t, ok)
}

func TestSettingsResolutionCatalogIsValidatedWithoutGrantingRoutes(t *testing.T) {
	for _, tc := range []struct {
		name, catalog string
		valid         bool
	}{
		{"retired", `{"retired":[{"resolution":"1080p","description":"Retired instructions","enabled":false}]}`, true},
		{"wrong status", `{"retired":[{"resolution":"1080p","enabled":"false"}]}`, false},
		{"duplicate option", `{"retired":[{"resolution":"4k","enabled":false},{"resolution":"4K","enabled":true}]}`, false},
		{"unknown property", `{"retired":[{"resolution":"720p","enabled":false,"upstream":"secret-mapping"}]}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			source := strings.Replace(settingsTestPlugin, "return {models: models, usageProfiles: profiles};", "return {models: models, usageProfiles: profiles, modelResolutions: "+tc.catalog+"};", 1)
			plugin, err := CompilePlugin(source, Options{})
			require.NoError(t, err)
			derived, err := DerivePluginSettings(plugin, nil)
			if !tc.valid {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
			assert.NotContains(t, derived.Meta.Models, "retired")
			options := derived.Meta.ResolutionsForModel("retired")
			require.Len(t, options, 1)
			options[0].Description = "changed by a reader"
			assert.Equal(t, "Retired instructions", derived.Meta.ResolutionsForModel("retired")[0].Description)
		})
	}
}
