package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const taskPluginSettingsControllerSource = `
export const meta = {
  apiVersion: 1, key: "settings-controller", name: "Settings Controller", version: "1.0.0", author: {name: "Test"},
  models: ["settings-base"], fetchMode: "per_task",
  settings: {fields: {
    models: {type: "array", item: {type: "object", fields: {
      name: {type: "string", required: true},
      upstream: {type: "string", required: true},
      enabled: {type: "boolean"},
    }}},
    note: {type: "string", maxLength: 16},
  }},
};
export function applySettings(settings) {
  const models = [];
  for (const entry of settings.models || []) {
    if (entry.enabled !== false) models.push(entry.name);
  }
  return {models: models};
}
export function buildSubmitRequest() { return {}; }
export function parseSubmitResponse() { return {}; }
export function buildQueryRequest() { return {}; }
export function parseTaskResult() { return {}; }
`

func setupTaskPluginSettingsTest(t *testing.T) {
	t.Helper()
	setupTaskPluginControllerTest(t)
	originalMap := common.OptionMap
	common.OptionMap = map[string]string{}
	_, err := jsplugin.DefaultRegistry.Register(taskPluginSettingsControllerSource, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() {
		jsplugin.DefaultRegistry.Unregister("settings-controller")
		require.NoError(t, jsplugin.DefaultRegistry.ResetSettings(nil))
		common.OptionMap = originalMap
	})
}

func callTaskPluginSettings(t *testing.T, method, target, body string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(method, target, strings.NewReader(body))
	context.Request.Header.Set("Content-Type", "application/json")
	context.Params = gin.Params{{Key: "key", Value: "settings-controller"}}
	if method == http.MethodPut {
		PutTaskPluginSettings(context)
	} else {
		GetTaskPluginSettings(context)
	}
	var response map[string]any
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	return recorder, response
}

func TestTaskPluginSettingsReadAndWrite(t *testing.T) {
	setupTaskPluginSettingsTest(t)

	_, view := callTaskPluginSettings(t, http.MethodGet, "/", "")
	assert.Equal(t, true, view["success"])
	data, _ := view["data"].(map[string]any)
	assert.Equal(t, "settings-controller", data["plugin_key"])
	assert.Equal(t, true, data["has_apply_hook"])
	assert.NotNil(t, data["schema"])

	// A valid draft publishes the derived model and returns it as derived.
	recorder, saved := callTaskPluginSettings(t, http.MethodPut, "/",
		`{"settings":{"models":[{"name":"settings-added","upstream":"up-1"}],"note":"hi"}}`)
	require.Equal(t, http.StatusOK, recorder.Code)
	assert.Equal(t, true, saved["success"])
	savedData, _ := saved["data"].(map[string]any)
	assert.Equal(t, []any{"settings-added"}, savedData["derived_models"])
	assert.Contains(t, common.OptionMap[setting.TaskPluginSettingsKey], "settings-added")
	plugin, ok := jsplugin.DefaultRegistry.Get("settings-controller")
	require.True(t, ok)
	assert.Contains(t, plugin.Meta.Models, "settings-added")

	// A disabled entry must not be published, and the model it names must not
	// reach the routing generation.
	_, saved = callTaskPluginSettings(t, http.MethodPut, "/",
		`{"settings":{"models":[{"name":"settings-off","upstream":"up-1","enabled":false}]}}`)
	savedData, _ = saved["data"].(map[string]any)
	assert.Empty(t, savedData["derived_models"])
	plugin, ok = jsplugin.DefaultRegistry.Get("settings-controller")
	require.True(t, ok)
	assert.NotContains(t, plugin.Meta.Models, "settings-off")

	// An invalid draft is rejected before anything is written: the stored
	// object and the published metadata stay as the last valid save left them.
	storedBeforeInvalid := common.OptionMap[setting.TaskPluginSettingsKey]
	_, rejected := callTaskPluginSettings(t, http.MethodPut, "/",
		`{"settings":{"note":"this note is far too long for the declared field"}}`)
	assert.Equal(t, false, rejected["success"])
	assert.Equal(t, storedBeforeInvalid, common.OptionMap[setting.TaskPluginSettingsKey])
	plugin, ok = jsplugin.DefaultRegistry.Get("settings-controller")
	require.True(t, ok)
	assert.Equal(t, []string{"settings-base"}, plugin.Meta.Models)

	// Reset clears the stored object and returns to the declared metadata.
	_, reset := callTaskPluginSettings(t, http.MethodPut, "/", `{"reset":true}`)
	assert.Equal(t, true, reset["success"])
	assert.Equal(t, "{}", common.OptionMap[setting.TaskPluginSettingsKey])
	assert.Empty(t, jsplugin.DefaultRegistry.PluginSettings("settings-controller"))
	plugin, ok = jsplugin.DefaultRegistry.Get("settings-controller")
	require.True(t, ok)
	assert.Equal(t, []string{"settings-base"}, plugin.Meta.Models)
}

func TestTaskPluginSettingsRejectsPluginWithoutSchema(t *testing.T) {
	setupTaskPluginControllerTest(t)
	const key = "settings-none"
	_, err := jsplugin.DefaultRegistry.Register(strings.Replace(
		taskPluginControllerTestSource(key, "1.0.0"), "models: [\"doc-1\"]", "models: [\"doc-1\"]", 1),
		jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() { jsplugin.DefaultRegistry.Unregister(key) })

	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	context.Params = gin.Params{{Key: "key", Value: key}}
	GetTaskPluginSettings(context)
	var response map[string]any
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	assert.Equal(t, false, response["success"])
	assert.Contains(t, response["message"], "does not accept settings")
}

// The settings option must not leak its raw JSON into the general options
// listing, which every administrator page reads.
func TestTaskPluginSettingsOptionIsNotListed(t *testing.T) {
	originalMap := common.OptionMap
	common.OptionMap = map[string]string{
		setting.TaskPluginSettingsKey: `{"some-plugin":{"secret":"value"}}`,
	}
	t.Cleanup(func() { common.OptionMap = originalMap })

	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	GetOptions(context)

	var response struct {
		Success bool
		Data    []*model.Option
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success)
	for _, option := range response.Data {
		assert.NotEqual(t, setting.TaskPluginSettingsKey, option.Key)
	}
}
