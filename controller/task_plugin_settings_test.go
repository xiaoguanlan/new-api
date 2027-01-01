package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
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

func TestMeaiccCatalogUsesActualDescriptionsAndFlagsResolutionConflict(t *testing.T) {
	rows, err := parseMeaiccModelDetails([]string{"cc-sd2.5-1080", "w3-p-c1", "vendor-768", "missing"}, []byte(`{"success":true,"data":[
    {"model_name":"cc-sd2.5-1080","description":"首尾帧 / 5-30s / 720p","model_price":0.3},
    {"model_name":"w3-p-c1","description":"10图 / 5视频 / 5音频 / 1080p / 5-30s"},
    {"model_name":"not-callable","description":"4k"}
  ]}`))
	require.NoError(t, err)
	require.Len(t, rows, 4)
	assert.Equal(t, "首尾帧 / 5-30s / 720p", rows[0].Description)
	assert.Equal(t, "5-30s", rows[0].Duration)
	assert.True(t, rows[0].ResolutionConflict)
	assert.Equal(t, []string{"1080p"}, rows[1].Resolutions)
	assert.Equal(t, "description", rows[1].ResolutionSource)
	assert.Equal(t, []string{"768p"}, rows[2].Resolutions)
	assert.Equal(t, "model_name", rows[2].ResolutionSource)
	assert.Empty(t, rows[3].Resolutions)
	encoded, err := common.Marshal(rows)
	require.NoError(t, err)
	assert.NotContains(t, string(encoded), "model_price")
	assert.NotContains(t, string(encoded), "not-callable")
}

func TestMeaiccCatalogReadsLiveModelsAndPreservesManualFallback(t *testing.T) {
	t.Setenv("MEAICC_CATALOG_DIR", t.TempDir())
	for _, pricingStatus := range []int{http.StatusOK, http.StatusForbidden} {
		t.Run(http.StatusText(pricingStatus), func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, "Bearer catalog-test-key", r.Header.Get("Authorization"))
				w.Header().Set("Content-Type", "application/json")
				switch r.URL.Path {
				case "/v1/models":
					_, err := w.Write([]byte(`{"data":[{"id":"cc-sd2.5-720"}]}`))
					assert.NoError(t, err)
				case "/api/pricing":
					w.WriteHeader(pricingStatus)
					_, err := w.Write([]byte(`{"success":true,"data":[{"model_name":"cc-sd2.5-720","description":"5-30s / 720p"}]}`))
					assert.NoError(t, err)
				default:
					t.Errorf("unexpected path %s", r.URL.Path)
				}
			}))
			defer server.Close()
			channel := &model.Channel{Type: 61, Key: "catalog-test-key", BaseURL: common.GetPointer(server.URL)}
			catalog, err := meaiccCatalog(t.Context(), channel, false)
			require.NoError(t, err)
			server.Close()
			saved, err := meaiccCatalog(t.Context(), channel, true)
			require.NoError(t, err)
			assert.Equal(t, catalog, saved)
			channel.Id++
			other, err := meaiccCatalog(t.Context(), channel, true)
			require.NoError(t, err)
			assert.Empty(t, other.Models)
			assert.Equal(t, []string{"cc-sd2.5-720"}, catalog.Models)
			if pricingStatus == http.StatusOK {
				require.Len(t, catalog.ModelDetails, 1)
				assert.Equal(t, "5-30s / 720p", catalog.ModelDetails[0].Description)
				assert.Empty(t, catalog.MetadataWarning)
			} else {
				assert.NotEmpty(t, catalog.MetadataWarning)
				assert.NotContains(t, catalog.MetadataWarning, "catalog-test-key")
			}
		})
	}
}

func TestMeaiccPartialPullKeepsPreviousDetails(t *testing.T) {
	t.Setenv("MEAICC_CATALOG_DIR", t.TempDir())
	var pulls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body := `{"data":[{"id":"video-720"},{"id":"new"}]}`
		if r.URL.Path == "/api/pricing" {
			if pulls.Add(1) > 1 {
				w.WriteHeader(http.StatusForbidden)
				return
			}
			body = `{"data":[{"model_name":"video-720","description":"5-30s"}]}`
		}
		_, err := w.Write([]byte(body))
		assert.NoError(t, err)
	}))
	defer server.Close()
	channel := &model.Channel{Id: 1, Type: 61, Key: "test-key", BaseURL: common.GetPointer(server.URL)}
	_, err := meaiccCatalog(t.Context(), channel, false)
	require.NoError(t, err)
	partial, err := meaiccCatalog(t.Context(), channel, false)
	require.NoError(t, err)
	require.NotEmpty(t, partial.MetadataWarning)
	saved, err := meaiccCatalog(t.Context(), channel, true)
	require.NoError(t, err)
	require.NotEmpty(t, saved.ModelDetails)
	assert.Equal(t, "5-30s", saved.ModelDetails[0].Duration)
	channel.BaseURL = common.GetPointer("https://another.invalid")
	other, err := meaiccCatalog(t.Context(), channel, true)
	require.NoError(t, err)
	assert.Empty(t, other.Models)
}

func TestMeaiccCatalogDurationOptions(t *testing.T) {
	rows, err := parseMeaiccModelDetails([]string{"family", "fixed", "choices", "max", "ambiguous"}, []byte(`{"data":[
 {"model_name":"family","description":"5-30s","request_parameters":[{"name":"seconds","min":4,"max":15,"default":8}],"model_resolutions":[{"resolution":"720p","duration":"5-10s","enabled":true},{"resolution":"4k","enabled":false}]},
 {"model_name":"fixed","description":"固定10秒"},
 {"model_name":"choices","description":"5/10/15s"},
 {"model_name":"max","description":"最大30秒"},
 {"model_name":"ambiguous","description":"720p 5-30s / 4k 5-10s"}]}`))
	require.NoError(t, err)
	require.Len(t, rows, 5)
	assert.Equal(t, "4-15s", rows[0].Duration)
	assert.Equal(t, 8, rows[0].DefaultSeconds)
	assert.Equal(t, []string{"720p"}, rows[0].Resolutions)
	require.Len(t, rows[0].Options, 1)
	assert.Equal(t, "5-10s", rows[0].Options[0].Duration)
	assert.Equal(t, "10s", rows[1].Duration)
	assert.Equal(t, "5/10/15s", rows[2].Duration)
	assert.Equal(t, "≤30s", rows[3].Duration)
	assert.True(t, rows[4].DurationConflict)
}

func TestPluginResolutionDescriptionsFollowUsableGroups(t *testing.T) {
	cached := []model.Pricing{{ModelName: "shared-family", EnableGroup: []string{"default", "vip"}, ModelResolutions: []model.PricingModelResolution{
		{PluginKey: "public-provider", EnableGroups: []string{"default"}, ModelResolution: jsplugin.ModelResolution{Resolution: "720p", Description: "Visible retired option", Enabled: false}},
		{PluginKey: "vip-provider", EnableGroups: []string{"vip"}, ModelResolution: jsplugin.ModelResolution{Resolution: "1080p", Description: "Private provider instructions", Enabled: true}},
	}}}
	visible := filterPricingByUsableGroups(cached, map[string]string{"default": "Default"})
	require.Len(t, visible, 1)
	require.Len(t, visible[0].ModelResolutions, 1)
	assert.Equal(t, "Visible retired option", visible[0].ModelResolutions[0].Description)
	assert.False(t, visible[0].ModelResolutions[0].Enabled)
	assert.Len(t, cached[0].ModelResolutions, 2, "filtering one user must not mutate the shared pricing cache")
	cached[0].ChannelPricing = []model.PricingChannel{
		{ChannelID: 1, ChannelName: "public", EnableGroups: []string{"default", "vip"}},
		{ChannelID: 2, ChannelName: "private", EnableGroups: []string{"vip"}},
	}
	visible = filterPricingByUsableGroups(cached, map[string]string{"default": "Default"})
	require.Len(t, visible[0].ChannelPricing, 1)
	assert.Equal(t, "public", visible[0].ChannelPricing[0].ChannelName)
	assert.Equal(t, []string{"default"}, visible[0].ChannelPricing[0].EnableGroups)
	assert.Equal(t, []string{"default", "vip"}, cached[0].ChannelPricing[0].EnableGroups)
	assert.Len(t, cached[0].ChannelPricing, 2)
}
