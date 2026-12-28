package jsplugin

import (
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
