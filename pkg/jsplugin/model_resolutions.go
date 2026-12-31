package jsplugin

import (
	"fmt"
	"maps"
	"slices"
	"strings"
	"unicode/utf8"
)

// ModelResolution describes a public resolution, including retired options.
// It never grants routing access; plugins enforce availability in their hooks.
type ModelResolution struct {
	Resolution  string `json:"resolution"`
	Duration    string `json:"duration,omitempty"`
	Description string `json:"description,omitempty"`
	Enabled     bool   `json:"enabled"`
}

func decodeModelResolutions(value any) (map[string][]ModelResolution, error) {
	object, ok := value.(map[string]any)
	if !ok || len(object) > 256 {
		return nil, fmt.Errorf("modelResolutions must be an object with at most 256 models")
	}
	result := make(map[string][]ModelResolution, len(object))
	seen := make(map[string]bool, len(object))
	for model, raw := range object {
		name := strings.TrimSpace(model)
		folded := strings.ToLower(name)
		if name == "" || utf8.RuneCountInString(name) > 128 || seen[folded] {
			return nil, fmt.Errorf("modelResolutions has an invalid or duplicate model name")
		}
		seen[folded] = true
		items, ok := raw.([]any)
		if !ok || len(items) > 64 {
			return nil, fmt.Errorf("modelResolutions %q must contain at most 64 resolutions", name)
		}
		resolutions := make([]ModelResolution, 0, len(items))
		values := make(map[string]bool, len(items))
		for _, item := range items {
			entry, ok := item.(map[string]any)
			if !ok {
				return nil, fmt.Errorf("modelResolutions %q entry must be an object", name)
			}
			for key := range entry {
				if key != "resolution" && key != "description" && key != "enabled" && key != "duration" {
					return nil, fmt.Errorf("modelResolutions has unknown property %q", key)
				}
			}
			_, hasResolution := entry["resolution"]
			resolution, err := stringMetaField(entry, "resolution")
			resolution = strings.TrimSpace(resolution)
			if err != nil || !hasResolution || utf8.RuneCountInString(resolution) > 16 || values[strings.ToLower(resolution)] {
				return nil, fmt.Errorf("modelResolutions %q has an invalid or duplicate resolution", name)
			}
			description, err := stringMetaField(entry, "description")
			if err != nil || utf8.RuneCountInString(description) > 1024 {
				return nil, fmt.Errorf("modelResolutions %q description must be at most 1024 characters", name)
			}
			duration, err := stringMetaField(entry, "duration")
			if err != nil || utf8.RuneCountInString(duration) > 128 {
				return nil, fmt.Errorf("modelResolutions %q duration must be at most 128 characters", name)
			}
			enabled, ok := entry["enabled"].(bool)
			if !ok {
				return nil, fmt.Errorf("modelResolutions %q enabled must be a boolean", name)
			}
			values[strings.ToLower(resolution)] = true
			resolutions = append(resolutions, ModelResolution{Resolution: resolution, Duration: duration, Description: description, Enabled: enabled})
		}
		result[name] = resolutions
	}
	return result, nil
}

func cloneModelResolutions(source map[string][]ModelResolution) map[string][]ModelResolution {
	result := maps.Clone(source)
	for name, resolutions := range result {
		result[name] = slices.Clone(resolutions)
	}
	return result
}

// ResolutionsForModel returns display metadata without exposing upstream IDs.
func (m Meta) ResolutionsForModel(model string) []ModelResolution {
	for name, resolutions := range m.ModelResolutions {
		if strings.EqualFold(name, model) {
			return slices.Clone(resolutions)
		}
	}
	return nil
}
