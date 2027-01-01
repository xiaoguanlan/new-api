package plugins_test

import (
	"fmt"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	builtinplugins "github.com/QuantumNous/new-api/plugins"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newMeaiccPlugin(t *testing.T) *jsplugin.LoadedPlugin {
	t.Helper()
	source, err := builtinplugins.Source("meaicc")
	require.NoError(t, err)
	plugin, err := jsplugin.NewRegistry().RegisterFactory(source, jsplugin.Options{Key: "meaicc"})
	require.NoError(t, err)
	return plugin
}

func TestMeaiccChannelSettingsValidateInheritanceAndSwitching(t *testing.T) {
	source, err := builtinplugins.Source("meaicc")
	require.NoError(t, err)
	registry := jsplugin.NewRegistry()
	plugin, err := registry.RegisterFactory(source, jsplugin.Options{})
	require.NoError(t, err)
	assert.False(t, plugin.Meta.NoConstantCharge)
	require.NoError(t, registry.ResetSettings(map[string]map[string]any{"meaicc": {"reference_media": map[string]any{"video": map[string]any{"minSeconds": float64(10), "maxSeconds": float64(15), "totalSeconds": float64(20)}}}}))
	_, err = registry.ValidateChannelSettingsChange("meaicc", 1, map[string]any{"reference_media": map[string]any{"video": map[string]any{"maxSeconds": float64(5)}}}, false)
	require.ErrorContains(t, err, "Invalid reference duration")
	channels := map[int]map[string]map[string]any{
		1: {"meaicc": {"models": []any{map[string]any{"name": "first", "upstream": "vendor-first", "resolution": "720p"}}}},
		2: {"meaicc": {"models": []any{map[string]any{"name": "second", "upstream": "vendor-second", "resolution": "1080p"}}}},
	}
	require.NoError(t, registry.ResetChannelSettings(channels))
	plugin, ok := registry.Get("meaicc")
	require.True(t, ok)
	assert.Equal(t, []string{"first"}, plugin.ForChannel(1).Meta.Models)
	assert.Equal(t, []string{"second"}, plugin.ForChannel(1).ForChannel(2).Meta.Models)
	assert.Empty(t, plugin.ForChannel(2).ForChannel(0).Meta.Models)
}

func TestMeaiccReferenceRulesValidateMeasuredClipsAndOverrides(t *testing.T) {
	plugin := newMeaiccPlugin(t)
	for _, tc := range []struct {
		name      string
		videos    []float64
		audio     float64
		rules     map[string]any
		wantError string
	}{
		{name: "lower boundary", videos: []float64{2}},
		{name: "upper boundary", videos: []float64{15}},
		{name: "sum boundary and separate audio", videos: []float64{6, 9}, audio: 15},
		{name: "short clip rejected", videos: []float64{1.999}, wantError: "duration must be between"},
		{name: "long clip rejected", videos: []float64{15.001}, wantError: "duration must be between"},
		{name: "aggregate rejected", videos: []float64{8, 8}, wantError: "total duration"},
		{name: "model override permits longer input", videos: []float64{20}, rules: map[string]any{"video": map[string]any{"maxSeconds": 25, "totalSeconds": 30}}},
		{name: "model disables video", videos: []float64{5}, rules: map[string]any{"video": map[string]any{"enabled": false}}, wantError: "disabled"},
		{name: "model count limit", videos: []float64{5, 5}, rules: map[string]any{"video": map[string]any{"maxCount": 1}}, wantError: "Too many"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			settings := map[string]any{"models": []any{map[string]any{"name": "custom", "upstream": "vendor-720", "resolution": "720p", "reference_media": tc.rules}}}
			urls := make([]any, 0, len(tc.videos))
			measurements := make([]any, 0, len(tc.videos)+1)
			for i, seconds := range tc.videos {
				urls = append(urls, fmt.Sprintf("https://cdn.example/%d.mp4", i))
				measurements = append(measurements, map[string]any{"kind": "video", "duration": seconds, "size": 100})
			}
			body := map[string]any{"prompt": "cat", "videos": urls, "seconds": 5}
			if tc.audio > 0 {
				body["audio_url"] = "https://cdn.example/a.mp3"
				measurements = append(measurements, map[string]any{"kind": "audio", "duration": tc.audio, "size": 100})
			}
			value, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{"model": "custom", "settings": settings, "requestBody": body, "referenceMedia": measurements})
			if tc.wantError != "" {
				require.ErrorContains(t, err, tc.wantError)
				return
			}
			require.NoError(t, err)
			facts := value.(map[string]any)
			total := 0.0
			for _, seconds := range tc.videos {
				total += seconds
			}
			assert.InDelta(t, total, facts["input_video_seconds"], 1e-9)
			assert.InDelta(t, tc.audio, facts["input_audio_seconds"], 1e-9)
		})
	}
	_, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{"model": "seedance-2.5", "settings": meaiccCatalogueSettings(), "requestBody": map[string]any{"prompt": "cat", "video_url": "https://cdn.example/clip.mp4"}})
	require.ErrorContains(t, err, "server verification")
	_, err = plugin.Engine.Call(t.Context(), "applySettings", map[string]any{"reference_media": map[string]any{"video": map[string]any{"minSeconds": 16, "maxSeconds": 15}}})
	require.ErrorContains(t, err, "Invalid reference duration")
}

func TestMeaiccURLSnapshotsAndMultipartReferencesArePreserved(t *testing.T) {
	plugin := newMeaiccPlugin(t)
	ctx := map[string]any{"baseUrl": "https://api.meaicc.com", "apiKey": "secret", "model": "seedance-2.5", "settings": meaiccCatalogueSettings(), "requestBody": map[string]any{"prompt": "cat", "seconds": 5, "metadata": map[string]any{"input": map[string]any{"media": []any{map[string]any{"type": "reference_video", "url": "https://origin.example/clip.mp4"}}}}}, "referenceMedia": []any{map[string]any{"kind": "video", "size": 100, "duration": 10, "url": "https://gateway.example/frozen", "path": []any{"metadata", "input", "media", 0, "url"}}}}
	submit := callMeaicc(t, plugin, "buildSubmitRequest", ctx)
	body := submit["body"].(map[string]any)
	entry := body["metadata"].(map[string]any)["input"].(map[string]any)["media"].([]any)[0].(map[string]any)
	assert.Equal(t, "https://gateway.example/frozen", entry["url"])
	assert.NotContains(t, body, "referenceMedia")
	original := ctx["requestBody"].(map[string]any)["metadata"].(map[string]any)["input"].(map[string]any)["media"].([]any)[0].(map[string]any)
	assert.Equal(t, "https://origin.example/clip.mp4", original["url"])
	_, err := callMeaiccPath(t, plugin, []string{"protocols", "openai_video", "decodeRequest"}, map[string]any{"model": "seedance-2.5", "settings": meaiccCatalogueSettings(), "body": map[string]any{"kind": "multipart", "fields": map[string]any{"model": []any{"seedance-2.5"}, "prompt": []any{"cat"}}, "files": []any{map[string]any{"field": "videos", "ref": "request_file:videos", "filename": "clip.mp4", "mimeType": "video/mp4"}}}})
	require.NoError(t, err)
}

func callMeaicc(t *testing.T, plugin *jsplugin.LoadedPlugin, hook string, args ...any) map[string]any {
	t.Helper()
	value, err := plugin.Engine.Call(t.Context(), hook, args...)
	require.NoError(t, err, hook)
	encoded, err := common.Marshal(value)
	require.NoError(t, err)
	var decoded map[string]any
	require.NoError(t, common.Unmarshal(encoded, &decoded))
	return decoded
}

func callMeaiccPath(t *testing.T, plugin *jsplugin.LoadedPlugin, path []string, args ...any) (map[string]any, error) {
	t.Helper()
	value, err := plugin.Engine.CallPath(t.Context(), path[0], path[1:], args...)
	if err != nil {
		return nil, err
	}
	encoded, err := common.Marshal(value)
	require.NoError(t, err)
	var decoded map[string]any
	require.NoError(t, common.Unmarshal(encoded, &decoded))
	return decoded, nil
}

// meaiccCatalogueSettings is a full grouped-family configuration, standing in
// for what an administrator saves in the model configuration. The plugin
// itself publishes no model until settings configure one.
func meaiccCatalogueSettings() map[string]any {
	return map[string]any{
		"families": []any{
			map[string]any{
				"name":              "seedance-2.0",
				"defaultResolution": "720p",
				"minSeconds":        4,
				"maxSeconds":        15,
				"tiers": []any{
					map[string]any{"resolution": "480p", "upstream": "cc-sd2-480", "enabled": true},
					map[string]any{"resolution": "720p", "upstream": "cc-sd2-720", "enabled": true},
				},
			},
			map[string]any{
				"name":              "seedance-2.0-fast",
				"defaultResolution": "720p",
				"minSeconds":        4,
				"maxSeconds":        15,
				"tiers": []any{
					map[string]any{"resolution": "720p", "upstream": "cc-sd2-fast-720", "enabled": true},
				},
			},
			map[string]any{
				"name":              "seedance-2.0-mini",
				"defaultResolution": "720p",
				"minSeconds":        4,
				"maxSeconds":        15,
				"tiers": []any{
					map[string]any{"resolution": "480p", "upstream": "cc-sd2-mini-480", "enabled": true},
					map[string]any{"resolution": "720p", "upstream": "cc-sd2-mini-720", "enabled": true},
				},
			},
			map[string]any{
				"name":              "seedance-2.5",
				"defaultResolution": "720p",
				"minSeconds":        5,
				"maxSeconds":        30,
				"tiers": []any{
					map[string]any{"resolution": "480p", "upstream": "cc-sd2.5-480", "enabled": true},
					map[string]any{"resolution": "720p", "upstream": "cc-sd2.5-720", "enabled": true},
					map[string]any{"resolution": "1080p", "upstream": "cc-sd2.5-1080", "enabled": true},
					map[string]any{"resolution": "4k", "upstream": "cc-sd2.5-4k", "enabled": true},
				},
			},
			map[string]any{
				"name":              "seedance-2.5-flash",
				"defaultResolution": "720p",
				"minSeconds":        5,
				"maxSeconds":        30,
				"tiers": []any{
					map[string]any{"resolution": "480p", "upstream": "cc-sd2.5-flash-480", "enabled": true},
					map[string]any{"resolution": "720p", "upstream": "cc-sd2.5-flash-720", "enabled": true},
				},
			},
			map[string]any{
				"name":              "seedance-2.6",
				"defaultResolution": "720p",
				"minSeconds":        5,
				"maxSeconds":        30,
				"tiers": []any{
					map[string]any{"resolution": "720p", "upstream": "cc-sd2.6-720", "enabled": true},
					map[string]any{"resolution": "1080p", "upstream": "cc-sd2.6-1080", "enabled": true},
					map[string]any{"resolution": "4k", "upstream": "cc-sd2.6-4k", "enabled": true},
				},
			},
			map[string]any{
				"name":              "seedance-2.6-flash",
				"defaultResolution": "720p",
				"minSeconds":        4,
				"maxSeconds":        30,
				"tiers": []any{
					map[string]any{"resolution": "720p", "upstream": "cc-sd2.6-flash-720", "enabled": true},
				},
			},
			map[string]any{
				"name":              "happywan",
				"defaultResolution": "720p",
				"minSeconds":        4,
				"maxSeconds":        45,
				"tiers": []any{
					map[string]any{"resolution": "480p", "upstream": "happywan-480", "enabled": true},
					map[string]any{"resolution": "720p", "upstream": "happywan-720", "enabled": true},
					map[string]any{"resolution": "1080p", "upstream": "happywan-1080", "enabled": true},
				},
			},
			map[string]any{
				"name":              "kling-4.5",
				"defaultResolution": "1080p",
				"minSeconds":        4,
				"maxSeconds":        45,
				"tiers": []any{
					map[string]any{"resolution": "480p", "upstream": "cc-kling-4.5-480", "enabled": true},
					map[string]any{"resolution": "1080p", "upstream": "cc-kling-4.5-1080", "enabled": true},
				},
			},
			map[string]any{
				"name":              "wan-3",
				"defaultResolution": "720p",
				"minSeconds":        5,
				"maxSeconds":        30,
				"tiers": []any{
					map[string]any{"resolution": "720p", "upstream": "w3-c1", "enabled": true},
					map[string]any{"resolution": "1080p", "upstream": "w3-p-c1", "enabled": true},
				},
			},
		},
		"models": []any{},
	}
}

func meaiccSubmit(t *testing.T, plugin *jsplugin.LoadedPlugin, model string, requestBody map[string]any) map[string]any {
	t.Helper()
	return callMeaicc(t, plugin, "buildSubmitRequest", map[string]any{
		"baseUrl":       "https://api.meaicc.com",
		"apiKey":        "sk-gateway",
		"model":         model,
		"upstreamModel": model,
		"action":        "text_to_video",
		"requestBody":   requestBody,
		"settings":      meaiccCatalogueSettings(),
	})
}

func meaiccUsage(t *testing.T, plugin *jsplugin.LoadedPlugin, model string, requestBody map[string]any) map[string]any {
	t.Helper()
	return callMeaicc(t, plugin, "extractUsage", map[string]any{
		"model":         model,
		"upstreamModel": model,
		"requestBody":   requestBody,
		"settings":      meaiccCatalogueSettings(),
	})
}

func TestMeaiccGroupedModelRewritesUpstreamByResolution(t *testing.T) {
	plugin := newMeaiccPlugin(t)

	for _, tc := range []struct {
		resolution string
		upstream   string
	}{
		{"480p", "cc-sd2.5-480"},
		{"720p", "cc-sd2.5-720"},
		{"1080p", "cc-sd2.5-1080"},
		{"4k", "cc-sd2.5-4k"},
	} {
		t.Run(tc.resolution, func(t *testing.T) {
			submit := meaiccSubmit(t, plugin, "seedance-2.5", map[string]any{
				"prompt":     "a cat walking on the beach",
				"seconds":    8,
				"resolution": tc.resolution,
			})
			assert.Equal(t, "https://api.meaicc.com/v1/videos", submit["url"])
			assert.Equal(t, "POST", submit["method"])
			assert.Equal(t, tc.upstream, submit["rewriteModel"])
			headers, _ := submit["headers"].(map[string]any)
			assert.Equal(t, "Bearer sk-gateway", headers["Authorization"])
			body, _ := submit["body"].(map[string]any)
			assert.Equal(t, tc.upstream, body["model"])
			_, leaked := body["resolution"]
			assert.False(t, leaked, "resolution selects the upstream model and is not forwarded")
			assert.Equal(t, float64(8), body["seconds"])

			usage := meaiccUsage(t, plugin, "seedance-2.5", map[string]any{
				"prompt":     "a cat walking on the beach",
				"seconds":    8,
				"resolution": tc.resolution,
			})
			assert.Equal(t, tc.resolution, usage["resolution"])
			assert.Equal(t, float64(8), usage["seconds"])
		})
	}
}

func TestMeaiccResolutionFallsBackToDefaultAndSize(t *testing.T) {
	plugin := newMeaiccPlugin(t)

	defaulted := meaiccSubmit(t, plugin, "seedance-2.5", map[string]any{
		"prompt":  "a cat",
		"seconds": 5,
	})
	assert.Equal(t, "cc-sd2.5-720", defaulted["rewriteModel"])
	usage := meaiccUsage(t, plugin, "seedance-2.5", map[string]any{"prompt": "a cat", "seconds": 5})
	assert.Equal(t, "720p", usage["resolution"])

	landscape := meaiccSubmit(t, plugin, "seedance-2.0", map[string]any{
		"prompt": "a cat",
		"size":   "854x480",
	})
	assert.Equal(t, "cc-sd2-480", landscape["rewriteModel"])

	portrait4k := meaiccSubmit(t, plugin, "seedance-2.5", map[string]any{
		"prompt": "a cat",
		"size":   "2160x3840",
	})
	assert.Equal(t, "cc-sd2.5-4k", portrait4k["rewriteModel"])
}

func TestMeaiccRejectsTierTheFamilyDoesNotOffer(t *testing.T) {
	plugin := newMeaiccPlugin(t)

	_, err := callMeaiccPath(t, plugin, []string{"protocols", "openai_video", "decodeRequest"}, map[string]any{
		"model": "seedance-2.0",
		"body": map[string]any{"kind": "json", "value": map[string]any{
			"model":      "seedance-2.0",
			"prompt":     "a cat",
			"resolution": "4k",
		}},
	})
	require.NoError(t, err)

	_, err = plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
		"baseUrl":       "https://api.meaicc.com",
		"apiKey":        "sk-gateway",
		"model":         "seedance-2.0",
		"upstreamModel": "seedance-2.0",
		"action":        "text_to_video",
		"requestBody": map[string]any{
			"prompt":     "a cat",
			"resolution": "4k",
		},
		"settings": meaiccCatalogueSettings(),
	})
	require.Error(t, err)
	assert.Contains(t, err.Error(), "seedance-2.0 does not offer resolution 4k")
	assert.Contains(t, err.Error(), "480p, 720p")
}

func TestMeaiccRejectsSecondsOutsideFamilyWindow(t *testing.T) {
	plugin := newMeaiccPlugin(t)

	_, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
		"baseUrl":       "https://api.meaicc.com",
		"apiKey":        "sk-gateway",
		"model":         "seedance-2.0",
		"upstreamModel": "seedance-2.0",
		"action":        "text_to_video",
		"requestBody": map[string]any{
			"prompt":  "a cat",
			"seconds": 30,
		},
		"settings": meaiccCatalogueSettings(),
	})
	require.Error(t, err)
	assert.Contains(t, err.Error(), "seconds must be between 4 and 15 for seedance-2.0")
}

func TestMeaiccRawModelsPassThroughWithNamedResolution(t *testing.T) {
	plugin := newMeaiccPlugin(t)

	submit := meaiccSubmit(t, plugin, "cc-sd2-720", map[string]any{
		"prompt":  "a cat",
		"seconds": 10,
	})
	assert.Equal(t, "cc-sd2-720", submit["rewriteModel"])
	usage := meaiccUsage(t, plugin, "cc-sd2-720", map[string]any{"prompt": "a cat", "seconds": 10})
	assert.Equal(t, "720p", usage["resolution"])

	// Resolution that the raw name does not carry comes from the lookup table.
	tableUsage := meaiccUsage(t, plugin, "sd-2-c8", map[string]any{"prompt": "a cat", "seconds": 10})
	assert.Equal(t, "720p", tableUsage["resolution"])

	_, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
		"baseUrl":       "https://api.meaicc.com",
		"apiKey":        "sk-gateway",
		"model":         "cc-sd2-720",
		"upstreamModel": "cc-sd2-720",
		"action":        "text_to_video",
		"requestBody": map[string]any{
			"prompt":     "a cat",
			"resolution": "1080p",
		},
	})
	require.Error(t, err)
	assert.Contains(t, err.Error(), "cc-sd2-720 is fixed to 720p")
}

func TestMeaiccChannelMappingOverridesFamilyTier(t *testing.T) {
	plugin := newMeaiccPlugin(t)

	submit := callMeaicc(t, plugin, "buildSubmitRequest", map[string]any{
		"baseUrl":       "https://api.meaicc.com",
		"apiKey":        "sk-gateway",
		"model":         "seedance-2.5",
		"upstreamModel": "cc-sd2.5-1080",
		"action":        "text_to_video",
		"requestBody": map[string]any{
			"prompt":  "a cat",
			"seconds": 5,
		},
		"settings": meaiccCatalogueSettings(),
	})
	assert.Equal(t, "cc-sd2.5-1080", submit["rewriteModel"])
	usage := callMeaicc(t, plugin, "extractUsage", map[string]any{
		"model":         "seedance-2.5",
		"upstreamModel": "cc-sd2.5-1080",
		"requestBody":   map[string]any{"prompt": "a cat", "seconds": 5},
		"settings":      meaiccCatalogueSettings(),
	})
	assert.Equal(t, "1080p", usage["resolution"])
}

func TestMeaiccMultipartSubmitReplacesModelPart(t *testing.T) {
	plugin := newMeaiccPlugin(t)

	submit := callMeaicc(t, plugin, "buildSubmitRequest", map[string]any{
		"baseUrl":       "https://api.meaicc.com",
		"apiKey":        "sk-gateway",
		"model":         "seedance-2.5",
		"upstreamModel": "seedance-2.5",
		"action":        "image_to_video",
		"requestBody": map[string]any{
			"prompt":     "a cat",
			"seconds":    5,
			"resolution": "480p",
		},
		"files":          []any{map[string]any{"ref": "request_file:input_reference", "field": "input_reference", "filename": "first.png"}},
		"referenceMedia": []any{map[string]any{"kind": "image", "fileRef": "request_file:input_reference", "size": 100}},
		"settings":       meaiccCatalogueSettings(),
	})
	assert.Equal(t, "multipart", submit["bodyType"])
	assert.Equal(t, "cc-sd2.5-480", submit["rewriteModel"])
	parts, _ := submit["parts"].([]any)
	values := map[string]any{}
	for _, raw := range parts {
		part, _ := raw.(map[string]any)
		if name, ok := part["name"].(string); ok {
			if _, hasValue := part["value"]; hasValue {
				values[name] = part["value"]
			}
		}
	}
	assert.Equal(t, "cc-sd2.5-480", values["model"])
	_, leaked := values["resolution"]
	assert.False(t, leaked)
	assert.Equal(t, float64(5), values["seconds"])
}

func TestMeaiccCompletionUsageReadsUpstreamResolution(t *testing.T) {
	plugin := newMeaiccPlugin(t)

	facts := callMeaicc(t, plugin, "extractUsageOnComplete", map[string]any{}, map[string]any{"status": "SUCCESS"}, map[string]any{
		"model":   "cc-sd2.5-1080",
		"seconds": 12,
	})
	assert.Equal(t, float64(12), facts["seconds"])
	assert.Equal(t, "1080p", facts["resolution"])
}

func TestMeaiccInputMediaUsageIsSummedWithOutputUsage(t *testing.T) {
	plugin := newMeaiccPlugin(t)

	usage := callMeaicc(t, plugin, "extractUsage", map[string]any{
		"model": "seedance-2.5", "settings": meaiccCatalogueSettings(),
		"requestBody": map[string]any{
			"prompt": "a cat", "seconds": 8,
			"input_reference": "https://cdn.example/first.png", "images": []any{"https://cdn.example/second.png"},
			"video_url": "https://cdn.example/reference.mp4", "audio_url": "https://cdn.example/reference.mp3",
		},
		"referenceMedia": []any{
			map[string]any{"kind": "image", "size": 100}, map[string]any{"kind": "image", "size": 100},
			map[string]any{"kind": "video", "size": 100, "duration": 12.5},
			map[string]any{"kind": "audio", "size": 100, "duration": 4.25},
		},
	})
	assert.Equal(t, float64(2), usage["input_images"])
	assert.Equal(t, 12.5, usage["input_video_seconds"])
	assert.Equal(t, 4.25, usage["input_audio_seconds"])
	assert.Equal(t, float64(8), usage["seconds"])

	facts := callMeaicc(t, plugin, "extractUsageOnComplete", map[string]any{}, map[string]any{"status": "SUCCESS"}, map[string]any{
		"model":   "cc-sd2.5-720",
		"seconds": 8,
		"usage": map[string]any{
			"input_image_count":   2,
			"input_video_seconds": 12.5,
			"input_audio_seconds": 4.25,
		},
	})
	assert.Equal(t, float64(8), facts["seconds"])
	assert.Equal(t, float64(2), facts["input_images"])
	assert.Equal(t, 12.5, facts["input_video_seconds"])
	assert.Equal(t, 4.25, facts["input_audio_seconds"])

	// The three input facts and the output fact are independent terms; the
	// expression below is the exact total, not a second per-input multiplier.
	total := facts["input_images"].(float64)*0.01 +
		facts["input_video_seconds"].(float64)*0.02 +
		facts["input_audio_seconds"].(float64)*0.03 +
		facts["seconds"].(float64)*0.18
	assert.InDelta(t, 0.02+0.25+0.1275+1.44, total, 1e-9)
}

func TestMeaiccInputMediaUsageIsBoundedAndKeepsReservationOnInvalidCompletion(t *testing.T) {
	plugin := newMeaiccPlugin(t)

	images := make([]any, 130)
	for i := range images {
		images[i] = "image.png"
	}
	_, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
		"model": "seedance-2.5", "settings": meaiccCatalogueSettings(),
		"requestBody": map[string]any{"prompt": "a cat", "images": images},
	})
	require.ErrorContains(t, err, "Too many reference image")

	facts := callMeaicc(t, plugin, "extractUsageOnComplete", map[string]any{}, map[string]any{"status": "SUCCESS"}, map[string]any{
		"model":   "cc-sd2.5-720",
		"seconds": 8,
		"usage": map[string]any{
			"input_image_count":   1.5,
			"input_video_seconds": 3601,
			"input_audio_seconds": 3601,
		},
	})
	assert.Equal(t, float64(8), facts["seconds"])
	assert.NotContains(t, facts, "input_images")
	assert.NotContains(t, facts, "input_video_seconds")
	assert.NotContains(t, facts, "input_audio_seconds")
}

func TestMeaiccInputMediaSwitchesRejectDisabledInput(t *testing.T) {
	plugin := newMeaiccPlugin(t)
	settings := map[string]any{
		"input_images_enabled": false,
		"input_videos_enabled": false,
		"input_audios_enabled": false,
		"models": []any{
			map[string]any{"name": "seedance-2.5", "upstream": "cc-sd2.5-720", "resolution": "720p", "enabled": true},
		},
		"families": []any{},
	}
	for _, tc := range []struct {
		name string
		body map[string]any
	}{
		{"image", map[string]any{"prompt": "a cat", "input_reference": "https://cdn.example/a.png"}},
		{"video", map[string]any{"prompt": "a cat", "video_url": "https://cdn.example/a.mp4"}},
		{"audio", map[string]any{"prompt": "a cat", "audio_url": "https://cdn.example/a.mp3"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
				"baseUrl":       "https://api.meaicc.com",
				"apiKey":        "sk-gateway",
				"model":         "seedance-2.5",
				"upstreamModel": "seedance-2.5",
				"action":        "image_to_video",
				"requestBody":   tc.body,
				"settings":      settings,
			})
			require.Error(t, err)
			assert.Contains(t, err.Error(), "disabled")
		})
	}
}

func TestMeaiccTaskLifecycleHooks(t *testing.T) {
	plugin := newMeaiccPlugin(t)

	query := callMeaicc(t, plugin, "buildQueryRequest", map[string]any{
		"baseUrl": "https://api.meaicc.com",
		"apiKey":  "sk-gateway",
		"taskId":  "task_1",
	})
	assert.Equal(t, "https://api.meaicc.com/v1/videos/task_1", query["url"])

	content := callMeaicc(t, plugin, "buildContentRequest", map[string]any{
		"baseUrl":        "https://api.meaicc.com",
		"apiKey":         "sk-gateway",
		"artifactKey":    "video",
		"upstreamTaskId": "task_1",
		"clientRequest":  map[string]any{"method": "GET"},
	})
	assert.Equal(t, "https://api.meaicc.com/v1/videos/task_1/content", content["url"])

	result := callMeaicc(t, plugin, "parseTaskResult", map[string]any{}, map[string]any{
		"status":   "completed",
		"progress": 100,
	})
	assert.Equal(t, "SUCCESS", result["status"])

	artifacts, err := plugin.Engine.Call(t.Context(), "listArtifacts", map[string]any{"status": "SUCCESS"})
	require.NoError(t, err)
	encoded, err := common.Marshal(artifacts)
	require.NoError(t, err)
	var items []map[string]any
	require.NoError(t, common.Unmarshal(encoded, &items))
	require.Len(t, items, 1)
	assert.Equal(t, "video", items[0]["key"])
}

func TestMeaiccFastAnd26FamiliesGroupByResolution(t *testing.T) {
	plugin := newMeaiccPlugin(t)

	for _, tc := range []struct {
		model      string
		resolution string
		upstream   string
	}{
		{"seedance-2.0-fast", "720p", "cc-sd2-fast-720"},
		{"seedance-2.6", "720p", "cc-sd2.6-720"},
		{"seedance-2.6", "1080p", "cc-sd2.6-1080"},
		{"seedance-2.6", "4k", "cc-sd2.6-4k"},
		{"seedance-2.6-flash", "720p", "cc-sd2.6-flash-720"},
	} {
		t.Run(tc.model+"/"+tc.resolution, func(t *testing.T) {
			submit := meaiccSubmit(t, plugin, tc.model, map[string]any{
				"prompt":     "a cat walking on the beach",
				"seconds":    6,
				"resolution": tc.resolution,
			})
			assert.Equal(t, tc.upstream, submit["rewriteModel"])
			usage := meaiccUsage(t, plugin, tc.model, map[string]any{
				"prompt":     "a cat walking on the beach",
				"seconds":    6,
				"resolution": tc.resolution,
			})
			assert.Equal(t, tc.resolution, usage["resolution"])
			assert.Equal(t, float64(6), usage["seconds"])
		})
	}

	// The fast family only ships 720p, so any other tier is a client error.
	_, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
		"baseUrl":       "https://api.meaicc.com",
		"apiKey":        "sk-gateway",
		"model":         "seedance-2.0-fast",
		"upstreamModel": "seedance-2.0-fast",
		"action":        "text_to_video",
		"requestBody": map[string]any{
			"prompt":     "a cat",
			"resolution": "1080p",
		},
		"settings": meaiccCatalogueSettings(),
	})
	require.Error(t, err)
	assert.Contains(t, err.Error(), "seedance-2.0-fast does not offer resolution 1080p")
}

func meaiccSettings() map[string]any {
	return map[string]any{
		"families": []any{
			map[string]any{
				"name": "seedance-2.5",
				"tiers": []any{
					map[string]any{"resolution": "720p", "upstream": "cc-sd2.5-720", "enabled": true},
					map[string]any{"resolution": "1080p", "upstream": "cc-sd2.5-1080", "enabled": false},
				},
			},
		},
		"models": []any{
			map[string]any{"name": "my-model", "upstream": "cc-sd2.6-720", "resolution": "720p", "enabled": true},
			map[string]any{"name": "off-model", "upstream": "cc-sd2.6-1080", "enabled": false},
		},
	}
}

// meaiccSettingsContext builds a submit context carrying the administrator
// configuration the host would inject.
func meaiccSettingsContext(model string, requestBody map[string]any) map[string]any {
	return map[string]any{
		"baseUrl":       "https://api.meaicc.com",
		"apiKey":        "sk-gateway",
		"model":         model,
		"upstreamModel": model,
		"action":        "text_to_video",
		"requestBody":   requestBody,
		"settings":      meaiccSettings(),
	}
}

func TestMeaiccSettingsDisableTiersAndAddModels(t *testing.T) {
	plugin := newMeaiccPlugin(t)

	// A disabled tier is rejected before billing even when the client asks for
	// it explicitly.
	_, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest",
		meaiccSettingsContext("seedance-2.5", map[string]any{"prompt": "a cat", "seconds": 8, "resolution": "1080p"}))
	require.Error(t, err)
	assert.Contains(t, err.Error(), "seedance-2.5 does not offer resolution 1080p")

	enabled := callMeaicc(t, plugin, "buildSubmitRequest",
		meaiccSettingsContext("seedance-2.5", map[string]any{"prompt": "a cat", "seconds": 8, "resolution": "720p"}))
	body, _ := enabled["body"].(map[string]any)
	assert.Equal(t, "cc-sd2.5-720", body["model"])

	// A configured model forwards to its own upstream name.
	added := callMeaicc(t, plugin, "buildSubmitRequest",
		meaiccSettingsContext("my-model", map[string]any{"prompt": "a cat", "seconds": 8}))
	addedBody, _ := added["body"].(map[string]any)
	assert.Equal(t, "cc-sd2.6-720", addedBody["model"])
	usage := callMeaicc(t, plugin, "extractUsage",
		meaiccSettingsContext("my-model", map[string]any{"prompt": "a cat", "seconds": 8}))
	assert.Equal(t, "720p", usage["resolution"])

	// A disabled model is neither routed nor listed.
	_, err = plugin.Engine.Call(t.Context(), "buildSubmitRequest",
		meaiccSettingsContext("off-model", map[string]any{"prompt": "a cat"}))
	require.Error(t, err)
}

func meaiccApply(t *testing.T, settings map[string]any) map[string]any {
	t.Helper()
	plugin := newMeaiccPlugin(t)
	value, err := plugin.Engine.Call(t.Context(), "applySettings", settings)
	require.NoError(t, err)
	encoded, err := common.Marshal(value)
	require.NoError(t, err)
	var decoded map[string]any
	require.NoError(t, common.Unmarshal(encoded, &decoded))
	return decoded
}

func meaiccDerivedModels(t *testing.T, settings map[string]any) []string {
	t.Helper()
	object := meaiccApply(t, settings)
	raw, _ := object["models"].([]any)
	models := make([]string, 0, len(raw))
	for _, item := range raw {
		name, _ := item.(string)
		models = append(models, name)
	}
	return models
}

func meaiccProfileTiers(t *testing.T, object map[string]any, model string) []string {
	t.Helper()
	profiles, _ := object["usageProfiles"].([]any)
	for _, raw := range profiles {
		profile, _ := raw.(map[string]any)
		names, _ := profile["models"].([]any)
		if len(names) != 1 || names[0] != model {
			continue
		}
		schema, _ := profile["schema"].(map[string]any)
		resolution, _ := schema["resolution"].(map[string]any)
		values, _ := resolution["enum"].([]any)
		tiers := make([]string, 0, len(values))
		for _, value := range values {
			tier, _ := value.(string)
			tiers = append(tiers, tier)
		}
		return tiers
	}
	return nil
}

func TestMeaiccDeclaresNoModelsOfItsOwn(t *testing.T) {
	plugin := newMeaiccPlugin(t)
	assert.Empty(t, plugin.Meta.Models, "every client model comes from the model configuration")
	assert.NotNil(t, plugin.Meta.Settings, "the configuration schema drives the published models")
	assert.Empty(t, plugin.Meta.UsageProfiles)
	assert.Empty(t, plugin.Meta.RequestSchema)
}

// An unconfigured plugin, or one whose configuration clears every row, must
// publish nothing: the overview and the model catalogue start empty and only
// list what the administrator configured.
func TestMeaiccDefaultSettingsPublishNoModels(t *testing.T) {
	object := meaiccApply(t, map[string]any{})
	assert.Empty(t, meaiccDerivedModels(t, map[string]any{}))
	assert.Empty(t, meaiccDerivedModels(t, nil))
	profiles, _ := object["usageProfiles"].([]any)
	assert.Empty(t, profiles)
	schema, _ := object["requestSchema"].(map[string]any)
	assert.Empty(t, schema)
}

func TestMeaiccCatalogueSettingsPublishEveryConfiguredFamily(t *testing.T) {
	object := meaiccApply(t, meaiccCatalogueSettings())
	models := meaiccDerivedModels(t, meaiccCatalogueSettings())
	assert.Len(t, models, 10, "one client model per configured family")
	assert.Contains(t, models, "seedance-2.5")
	assert.Contains(t, models, "seedance-2.0-fast")
	assert.Equal(t, []string{"480p", "720p", "1080p", "4k"}, meaiccProfileTiers(t, object, "seedance-2.5"))
	assert.Equal(t, []string{"720p"}, meaiccProfileTiers(t, object, "seedance-2.0-fast"))

	schema, _ := object["requestSchema"].(map[string]any)
	family, _ := schema["seedance-2.5"].([]any)
	require.Len(t, family, 7)
	parameters := map[string]map[string]any{}
	for _, raw := range family {
		parameter, _ := raw.(map[string]any)
		name, _ := parameter["name"].(string)
		parameters[name] = parameter
	}
	resolution := parameters["resolution"]
	assert.Equal(t, "720p", resolution["default"])
}

func TestMeaiccApplySettingsIsTheCompleteModelList(t *testing.T) {
	object := meaiccApply(t, meaiccSettings())
	assert.Equal(t, []string{"seedance-2.5", "my-model"}, meaiccDerivedModels(t, meaiccSettings()),
		"settings replace the catalogue, and a disabled tier or model publishes nothing")
	assert.Equal(t, []string{"720p"}, meaiccProfileTiers(t, object, "seedance-2.5"),
		"a disabled tier is not offered for pricing")
	assert.Empty(t, meaiccProfileTiers(t, object, "off-model"))
	assert.NotEmpty(t, object["requestSchema"])
}

// The configuration editor starts from the schema defaults, so a save that
// changes nothing must republish exactly what an unconfigured plugin serves.
// Both are empty: opening the editor and pressing Save must not invent models.
func TestMeaiccSchemaDefaultsReplayTheEmptyCatalogue(t *testing.T) {
	plugin := newMeaiccPlugin(t)
	require.NotNil(t, plugin.Meta.Settings, "the configuration schema carries no default models")
	defaults := plugin.Meta.SettingsDefaults()
	families, _ := defaults["families"].([]any)
	models, _ := defaults["models"].([]any)
	require.Empty(t, families)
	require.Empty(t, models)

	unconfigured := meaiccApply(t, nil)
	replayed := meaiccApply(t, defaults)
	assert.Empty(t, meaiccDerivedModels(t, nil))
	assert.Empty(t, meaiccDerivedModels(t, defaults))
	assert.Equal(t, unconfigured["usageProfiles"], replayed["usageProfiles"])
	assert.Equal(t, unconfigured["requestSchema"], replayed["requestSchema"])
}

func TestMeaiccFamilyWithEveryTierDisabledPublishesNothing(t *testing.T) {
	settings := map[string]any{
		"families": []any{
			map[string]any{
				"name": "seedance-2.5",
				"tiers": []any{
					map[string]any{"resolution": "720p", "upstream": "cc-sd2.5-720", "enabled": false},
				},
			},
		},
		"models": []any{},
	}
	object := meaiccApply(t, settings)
	assert.Empty(t, meaiccDerivedModels(t, settings))
	profiles, _ := object["usageProfiles"].([]any)
	assert.Empty(t, profiles)
	schema, _ := object["requestSchema"].(map[string]any)
	assert.Empty(t, schema)

	plugin := newMeaiccPlugin(t)
	_, err := plugin.Engine.Call(t.Context(), "buildSubmitRequest", map[string]any{
		"baseUrl":       "https://api.meaicc.com",
		"apiKey":        "sk-gateway",
		"model":         "seedance-2.5",
		"upstreamModel": "seedance-2.5",
		"action":        "text_to_video",
		"requestBody":   map[string]any{"prompt": "a cat", "seconds": 8},
		"settings":      settings,
	})
	require.Error(t, err)
	assert.Contains(t, err.Error(), "seedance-2.5 is disabled by the administrator")
}

func TestMeaiccConfiguredUpstreamResolvesCompletionFacts(t *testing.T) {
	plugin := newMeaiccPlugin(t)
	settings := map[string]any{
		"families": []any{},
		"models": []any{
			map[string]any{"name": "my-model", "upstream": "custom-upstream", "resolution": "1080p", "enabled": true},
		},
	}
	facts := callMeaicc(t, plugin, "extractUsageOnComplete",
		map[string]any{"settings": settings},
		map[string]any{"status": "SUCCESS"},
		map[string]any{"model": "custom-upstream", "seconds": 8})
	assert.Equal(t, float64(8), facts["seconds"])
	assert.Equal(t, "1080p", facts["resolution"])

	original := callMeaicc(t, plugin, "extractUsageOnComplete",
		map[string]any{}, map[string]any{"status": "SUCCESS"}, map[string]any{"model": "custom-upstream", "seconds": 8})
	_, resolvedWithoutSettings := original["resolution"]
	assert.False(t, resolvedWithoutSettings, "the resolution table comes from the stored configuration")
}

func TestMeaiccSupportedDurationMatchesSubmissionAndReservation(t *testing.T) {
	plugin := newMeaiccPlugin(t)
	settings := map[string]any{"models": []any{map[string]any{"name": "single", "upstream": "single-480", "duration": "5/10/15s", "defaultSeconds": 10}},
		"families": []any{map[string]any{"name": "family", "minSeconds": 5, "maxSeconds": 30, "tiers": []any{
			map[string]any{"resolution": "720p", "upstream": "video-720"},
			map[string]any{"resolution": "4k", "upstream": "video-4k", "duration": "8-15s"},
		}}}}
	derived, err := jsplugin.DerivePluginSettings(plugin, settings)
	require.NoError(t, err)
	rows := derived.Meta.ResolutionsForModel("family")
	require.Len(t, rows, 2)
	assert.Equal(t, "5-30s", rows[0].Duration)
	assert.Equal(t, "8-15s", rows[1].Duration)
	for _, tc := range []struct {
		name, resolution  string
		fallback, invalid float64
	}{
		{"single", "480p", 10, 7}, {"family", "4k", 8, 20}, {"family", "720p", 5, 31},
	} {
		req := map[string]any{"prompt": "a cat", "resolution": tc.resolution}
		ctx := map[string]any{"model": tc.name, "settings": settings, "requestBody": req}
		usage := callMeaicc(t, plugin, "extractUsage", ctx)
		submit := callMeaicc(t, plugin, "buildSubmitRequest", ctx)
		assert.Equal(t, tc.fallback, usage["seconds"])
		assert.Equal(t, tc.fallback, submit["body"].(map[string]any)["seconds"])
		req["duration"] = tc.invalid
		for _, hook := range []string{"extractUsage", "buildSubmitRequest"} {
			_, err = plugin.Engine.Call(t.Context(), hook, ctx)
			require.Error(t, err)
		}
	}
}

func TestMeaiccResolutionDescriptionsSurviveDisableAndDerivation(t *testing.T) {
	plugin := newMeaiccPlugin(t)
	settings := map[string]any{"families": []any{map[string]any{
		"name": "custom-family", "defaultResolution": "768p", "tiers": []any{
			map[string]any{"resolution": "768p", "upstream": "custom-768", "description": "支持首尾帧", "enabled": true},
			map[string]any{"resolution": "1080p", "upstream": "custom-1080", "description": "5–30 seconds", "enabled": false},
		},
	}}, "models": []any{map[string]any{"name": "retired", "upstream": "raw-retired", "resolution": "720p", "description": "Manual instructions", "enabled": false}}}
	derived, err := jsplugin.DerivePluginSettings(plugin, settings)
	require.NoError(t, err)
	assert.Equal(t, []string{"custom-family"}, derived.Meta.Models)
	assert.Equal(t, []jsplugin.ModelResolution{
		{Resolution: "768p", Description: "支持首尾帧", Enabled: true},
		{Resolution: "1080p", Description: "5–30 seconds", Enabled: false},
	}, derived.Meta.ResolutionsForModel("CUSTOM-FAMILY"))
	assert.Equal(t, []jsplugin.ModelResolution{{Resolution: "720p", Description: "Manual instructions", Enabled: false}}, derived.Meta.ResolutionsForModel("retired"))
	request := map[string]any{"prompt": "a cat", "seconds": 8, "resolution": "768p"}
	ctx := map[string]any{"model": "custom-family", "upstreamModel": "custom-family", "requestBody": request, "settings": settings}
	submit := callMeaicc(t, plugin, "buildSubmitRequest", ctx)
	assert.Equal(t, "custom-768", submit["rewriteModel"])
	usage := callMeaicc(t, plugin, "extractUsage", ctx)
	assert.Equal(t, "768p", usage["resolution"])
	for _, tc := range []struct {
		name, mapped string
		request      map[string]any
	}{
		{"explicit", "custom-family", map[string]any{"prompt": "a cat", "resolution": "1080p"}},
		{"size", "custom-family", map[string]any{"prompt": "a cat", "size": "1920x1080"}},
		{"channel mapping", "custom-1080", map[string]any{"prompt": "a cat"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{"model": "custom-family", "upstreamModel": tc.mapped, "requestBody": tc.request, "settings": settings})
			require.Error(t, err)
			assert.Contains(t, err.Error(), "does not offer resolution 1080p")
		})
	}
}

// A completion fact outside the profile's enum makes the host reject the whole
// batch, losing the delivered seconds and settling at the reservation. The hook
// must drop only the undeclared resolution.
func TestMeaiccCompletionDropsUndeclaredResolutionButKeepsSeconds(t *testing.T) {
	plugin := newMeaiccPlugin(t)
	settings := map[string]any{"families": []any{map[string]any{
		"name": "custom-family", "defaultResolution": "768p", "tiers": []any{
			map[string]any{"resolution": "768p", "upstream": "custom-768", "enabled": true},
			map[string]any{"resolution": "1080p", "upstream": "custom-1080", "enabled": true},
		},
	}}}
	task := map[string]any{"settings": settings, "properties": map[string]any{
		"origin_model_name": "custom-family", "upstream_model_name": "custom-768",
	}}
	for _, tc := range []struct {
		name, resolution, want string
	}{
		{"declared", "1080p", "1080p"},
		{"undeclared height", "1440p", ""},
		{"undeclared near tier", "2160p", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			facts := callMeaicc(t, plugin, "extractUsageOnComplete", task, map[string]any{}, map[string]any{
				"model": "unknown-upstream", "resolution": tc.resolution, "seconds": 30,
			})
			assert.Equal(t, float64(30), facts["seconds"], "the delivered seconds must survive")
			if tc.want == "" {
				assert.NotContains(t, facts, "resolution")
				return
			}
			assert.Equal(t, tc.want, facts["resolution"])
		})
	}
}

// A mapping to a name the family does not serve falls back to the default tier;
// a mapping to a disabled tier must still be refused so it is never repriced down.
func TestMeaiccChannelMappingFallsBackOnlyForUndeclaredUpstreams(t *testing.T) {
	plugin := newMeaiccPlugin(t)
	settings := map[string]any{"families": []any{map[string]any{
		"name": "custom-family", "defaultResolution": "768p", "tiers": []any{
			map[string]any{"resolution": "768p", "upstream": "custom-768", "enabled": true},
			map[string]any{"resolution": "1080p", "upstream": "custom-1080", "enabled": false},
		},
	}}}
	target := callMeaicc(t, plugin, "extractUsage", map[string]any{
		"model": "custom-family", "upstreamModel": "other-catalogue-1440",
		"requestBody": map[string]any{"prompt": "a cat"}, "settings": settings,
	})
	assert.Equal(t, "768p", target["resolution"], "an unrelated upstream name uses the family default")

	_, err := plugin.Engine.Call(t.Context(), "extractUsage", map[string]any{
		"model": "custom-family", "upstreamModel": "custom-1080",
		"requestBody": map[string]any{"prompt": "a cat"}, "settings": settings,
	})
	require.Error(t, err)
	assert.Contains(t, err.Error(), "does not offer resolution 1080p")
}
