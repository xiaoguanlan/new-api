package controller

import (
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"

	relaycommon "github.com/QuantumNous/new-api/relay/common"
)

type meaiccParameter struct {
	Name        string `json:"name"`
	Type        string `json:"type"`
	Required    bool   `json:"required,omitempty"`
	Min         any    `json:"min,omitempty"`
	Max         any    `json:"max,omitempty"`
	Default     any    `json:"default,omitempty"`
	Enum        []any  `json:"enum,omitempty"`
	Description any    `json:"description,omitempty"`
	MinLength   *int   `json:"minLength,omitempty"`
	MaxLength   *int   `json:"maxLength,omitempty"`
}

type meaiccOption struct {
	Resolution  string `json:"resolution"`
	Duration    string `json:"duration,omitempty"`
	Description string `json:"description,omitempty"`
	Enabled     *bool  `json:"enabled,omitempty"`
	PluginKey   string `json:"plugin_key,omitempty"`
}

type meaiccPricingRow struct {
	Name        string            `json:"model_name"`
	Description string            `json:"description"`
	Options     []meaiccOption    `json:"model_resolutions,omitempty"`
	Parameters  []meaiccParameter `json:"request_parameters,omitempty"`
}

var durationText = regexp.MustCompile(`(?i)(?:^|[^0-9a-z.])((?:最大|最长|最多|不超过|max(?:imum)?|<=|≤|固定)?\s*[0-9]+(?:\s*(?:s|秒)?\s*[-–—~～至/、]\s*[0-9]+)*)\s*(?:seconds?\b|secs?\b|s\b|秒)`)
var durationNumbers = regexp.MustCompile(`[0-9]+`)

func meaiccSeconds(value any) int {
	n, err := strconv.Atoi(strings.TrimSuffix(strings.ToLower(strings.TrimSpace(fmt.Sprint(value))), "s"))
	if err != nil || n < 1 || n > relaycommon.MaxTaskDurationSeconds {
		return 0
	}
	return n
}

// Only unambiguous, unit-bearing durations are candidates. A list of
// discrete lengths must never become a continuous range.
func meaiccDurationText(text string) (string, bool) {
	matches := durationText.FindAllStringSubmatch(strings.ToLower(text), -1)
	if len(matches) != 1 {
		return "", len(matches) > 1
	}
	raw := strings.TrimSpace(matches[0][1])
	parts := durationNumbers.FindAllString(raw, -1)
	for _, p := range parts {
		if meaiccSeconds(p) == 0 {
			return "", true
		}
	}
	switch {
	case len(parts) == 1:
		if strings.HasPrefix(raw, parts[0]) || strings.HasPrefix(raw, "固定") {
			return parts[0] + "s", false
		}
		return "≤" + parts[0] + "s", false
	case strings.ContainsAny(raw, "/、") && !strings.ContainsAny(raw, "-–—~～至"):
		if len(raw) > 127 {
			return "", true
		}
		return strings.Join(parts, "/") + "s", false
	case len(parts) == 2 && meaiccSeconds(parts[0]) <= meaiccSeconds(parts[1]):
		return strings.Join(parts, "-") + "s", false
	default:
		return "", true
	}
}

func (entry *taskPluginUpstreamModel) applyParameters(row meaiccPricingRow) {
	entry.Parameters = row.Parameters
	var resolutions []string
	for _, p := range row.Parameters {
		switch p.Name {
		case "resolution":
			for _, v := range p.Enum {
				if s, ok := v.(string); ok {
					resolutions = append(resolutions, s)
				}
			}
		case "seconds", "duration":
			entry.DefaultSeconds = meaiccSeconds(p.Default)
			lo, hi := meaiccSeconds(p.Min), meaiccSeconds(p.Max)
			switch {
			case len(p.Enum) > 0:
				var choices []string
				for _, v := range p.Enum {
					seconds := meaiccSeconds(v)
					if seconds == 0 {
						entry.DurationConflict = true
						break
					}
					choices = append(choices, strconv.Itoa(seconds))
				}
				if !entry.DurationConflict {
					entry.Duration = strings.Join(choices, "/") + "s"
				}
			case (p.Min != nil && lo == 0) || (p.Max != nil && hi == 0):
				entry.DurationConflict = true
			case hi > 0 && lo == hi:
				entry.Duration = fmt.Sprintf("%ds", hi)
			case lo > 0 && hi >= lo:
				entry.Duration = fmt.Sprintf("%d-%ds", lo, hi)
			case lo == 0 && hi > 0:
				entry.Duration = fmt.Sprintf("≤%ds", hi)
			case lo > 0 && hi > 0:
				entry.DurationConflict = true
			}
		}
	}
	if entry.Duration == "" && !entry.DurationConflict {
		entry.Duration, entry.DurationConflict = meaiccDurationText(entry.Description)
	}
	if len(entry.Duration) > 128 {
		entry.Duration = ""
		entry.DurationConflict = true
	}
	var available []string
	for _, o := range row.Options {
		if o.Enabled != nil && !*o.Enabled {
			continue
		}
		var conflict bool
		if o.Duration != "" {
			o.Duration, conflict = meaiccDurationText(o.Duration)
			if o.Duration == "" {
				conflict = true
			}
		} else {
			o.Duration, conflict = meaiccDurationText(o.Description)
		}
		if conflict {
			entry.DurationConflict = true
		}
		if o.Resolution != "" && !slices.Contains(available, o.Resolution) {
			available = append(available, o.Resolution)
		}
		entry.Options = append(entry.Options, o)
	}
	if len(available) > 0 {
		resolutions = available
	} else if len(row.Options) > 0 {
		// An explicitly empty resolution represents a flexible standalone model.
		// Ignore the generic resolution enum advertised by some gateways.
		resolutions = nil
	}
	if len(resolutions) > 0 {
		if entry.ResolutionSource == "model_name" && !slices.Contains(resolutions, entry.Resolutions[0]) {
			entry.ResolutionConflict = true
		}
		entry.Resolutions = resolutions
		entry.ResolutionSource = "parameters"
	}
}
