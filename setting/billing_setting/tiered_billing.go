package billing_setting

import (
	"context"
	"fmt"
	"maps"
	"math"
	"sort"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/samber/lo"
)

const (
	BillingModeRatio            = "ratio"
	BillingModeTieredExpr       = "tiered_expr"
	BillingModeField            = "billing_mode"
	BillingExprField            = "billing_expr"
	PluginBillingExprOption     = "billing_setting.plugin_billing_expr"
	PluginUsageHiddenOption     = "billing_setting.plugin_usage_hidden"
	ChannelBillingExprOption    = "billing_setting.channel_billing_expr"
	ChannelReferenceMediaOption = "billing_setting.channel_reference_media"
	UsageHiddenStateHidden      = "hidden"
	UsageHiddenStateDeleted     = "deleted"
	maxTaskExprSmokeTests       = 64
)

// BillingSetting is managed by config.GlobalConfig.Register.
// DB keys: billing_setting.billing_mode, billing_setting.billing_expr,
// billing_setting.plugin_billing_expr, billing_setting.plugin_usage_hidden
//
// PluginUsageHidden disables usage values per plugin and model. Keys use the
// same "plugin::model" form as PluginBillingExpr; the value maps a usage field
// to the enum values that must be rejected ("hidden") or are hidden from the
// editor ("deleted"). Both states reject requests because a plugin may keep
// accepting a value the administrator took off the price table.
type BillingSetting struct {
	ChannelBillingExpr    map[string]string                       `json:"channel_billing_expr"`
	ChannelReferenceMedia map[string]map[string]any               `json:"channel_reference_media"`
	BillingMode           map[string]string                       `json:"billing_mode"`
	BillingExpr           map[string]string                       `json:"billing_expr"`
	PluginBillingExpr     map[string]string                       `json:"plugin_billing_expr"`
	PluginUsageHidden     map[string]map[string]map[string]string `json:"plugin_usage_hidden"`
}

var billingSetting = BillingSetting{
	ChannelBillingExpr:    make(map[string]string),
	ChannelReferenceMedia: make(map[string]map[string]any),
	BillingMode:           make(map[string]string),
	BillingExpr:           make(map[string]string),
	PluginBillingExpr:     make(map[string]string),
	PluginUsageHidden:     make(map[string]map[string]map[string]string),
}

func init() {
	config.GlobalConfig.Register("billing_setting", &billingSetting)
}

// ---------------------------------------------------------------------------
// Read accessors (hot path, must be fast)
// ---------------------------------------------------------------------------

func GetBillingMode(model string) string {
	if mode, ok := billingSetting.BillingMode[model]; ok {
		return mode
	}
	if _, ok := builtinBillingExpr[model]; ok {
		// Existing administrator-configured legacy prices take precedence over
		// a newly introduced built-in expression unless a mode was explicit.
		if ratio_setting.HasConfiguredModelRatio(model) {
			return BillingModeRatio
		}
		if _, configured := ratio_setting.GetModelPrice(model, false); configured {
			return BillingModeRatio
		}
		return BillingModeTieredExpr
	}
	return BillingModeRatio
}

func GetBillingExpr(model string) (string, bool) {
	if expr, ok := billingSetting.BillingExpr[model]; ok {
		return expr, true
	}
	if GetBillingMode(model) == BillingModeTieredExpr {
		expr, ok := builtinBillingExpr[model]
		return expr, ok
	}
	return "", false
}

func GetBuiltinBillingExpr(model string) (string, bool) {
	expression, ok := builtinBillingExpr[model]
	return expression, ok
}

func PluginBillingExprKey(pluginKey, model string) string {
	return pluginKey + "::" + model
}

func SplitPluginBillingExprKey(key string) (plugin, model string, ok bool) {
	plugin, model, ok = strings.Cut(key, "::")
	if !ok || !jsplugin.ValidPluginKey(plugin) || strings.TrimSpace(model) == "" {
		return "", "", false
	}
	return plugin, model, true
}

func GetPluginBillingExprCopy() map[string]string {
	return maps.Clone(billingSetting.PluginBillingExpr)
}

func GetPluginBillingExpr(pluginKey, model string) (string, bool) {
	expression, ok := billingSetting.PluginBillingExpr[PluginBillingExprKey(pluginKey, model)]
	return expression, ok
}

func ValidUsageHiddenState(state string) bool {
	return state == UsageHiddenStateHidden || state == UsageHiddenStateDeleted
}

// GetPluginUsageHiddenCopy returns a deep copy so callers can edit or replace
// the setting without holding a reference into the live configuration.
func GetPluginUsageHiddenCopy() map[string]map[string]map[string]string {
	if len(billingSetting.PluginUsageHidden) == 0 {
		return map[string]map[string]map[string]string{}
	}
	result := make(map[string]map[string]map[string]string, len(billingSetting.PluginUsageHidden))
	for key, fields := range billingSetting.PluginUsageHidden {
		fieldCopy := make(map[string]map[string]string, len(fields))
		for field, values := range fields {
			valuesCopy := make(map[string]string, len(values))
			maps.Copy(valuesCopy, values)
			fieldCopy[field] = valuesCopy
		}
		result[key] = fieldCopy
	}
	return result
}

// GetPluginUsageHidden returns the field → enum value → state map for one
// plugin and model. The returned map is read-only.
func GetPluginUsageHidden(pluginKey, model string) map[string]map[string]string {
	return billingSetting.PluginUsageHidden[PluginBillingExprKey(pluginKey, model)]
}

// UsageHiddenState reports how a concrete usage value is disabled for a
// plugin, or "" when the value may still be priced and requested.
func UsageHiddenState(pluginKey, model, field, value string) string {
	return GetPluginUsageHidden(pluginKey, model)[field][value]
}

// UsageHiddenModels reports whether any candidate model hides the value. Relay
// passes the upstream model before the client-facing model, while the pricing
// editor stores the client-facing name, so every candidate must be checked.
func UsageHiddenModels(pluginKey string, models []string, field, value string) string {
	for _, model := range models {
		if model == "" {
			continue
		}
		if state := UsageHiddenState(pluginKey, model, field, value); state != "" {
			return state
		}
	}
	return ""
}

// ResolveTaskBillingExpr selects the executing plugin's override before the
// model expression, retaining the model alias fallback and explicit modes.
func ResolveTaskBillingExpr(pluginKey, model, mappedModel string) (string, bool) {
	if pluginKey != "" {
		if expr, ok := GetPluginBillingExpr(pluginKey, model); ok {
			return expr, true
		}
		if mappedModel != "" && mappedModel != model {
			if expr, ok := GetPluginBillingExpr(pluginKey, mappedModel); ok {
				return expr, true
			}
		}
	}
	if GetBillingMode(model) == BillingModeTieredExpr {
		return GetBillingExpr(model)
	}
	if mappedModel != "" && mappedModel != model && GetBillingMode(mappedModel) == BillingModeTieredExpr {
		expression, ok := GetBillingExpr(mappedModel)
		return expression, ok && strings.TrimSpace(expression) != ""
	}
	return "", false
}

// Channel keys are separate from provider keys; model names may contain ::.
func ChannelPricingKey(channelID int, pluginKey, model string) string {
	return strconv.Itoa(channelID) + "::" + pluginKey + "::" + model
}

func SplitChannelPricingKey(key string) (int, string, string, bool) {
	id, rest, ok := strings.Cut(key, "::")
	channelID, err := strconv.Atoi(id)
	plugin, model, valid := SplitPluginBillingExprKey(rest)
	return channelID, plugin, model, ok && err == nil && channelID > 0 && strconv.Itoa(channelID) == id && valid
}

func ResolveChannelTaskBillingExpr(channelID int, pluginKey, model, mappedModel string) (string, bool) {
	if channelID > 0 && pluginKey == "meaicc" {
		for _, name := range []string{model, mappedModel} {
			if expression, ok := billingSetting.ChannelBillingExpr[ChannelPricingKey(channelID, pluginKey, name)]; ok {
				return expression, true
			}
		}
	}
	return ResolveTaskBillingExpr(pluginKey, model, mappedModel)
}

func GetChannelReferenceMedia(channelID int, model, mappedModel string) map[string]any {
	for _, name := range []string{model, mappedModel} {
		if rules, ok := billingSetting.ChannelReferenceMedia[ChannelPricingKey(channelID, "meaicc", name)]; ok {
			return rules
		}
	}
	return nil
}

// ApplyMeaiccReferenceMedia overlays only this model's resolution rules onto a
// private settings copy. The same copy is used by submission and persisted for
// completion, so later configuration edits cannot change an in-flight task.
func ApplyMeaiccReferenceMedia(plugin *jsplugin.LoadedPlugin, model, mappedModel string, overrides map[string]any) (*jsplugin.LoadedPlugin, error) {
	if plugin == nil || plugin.Meta.Key != "meaicc" || len(overrides) == 0 {
		return plugin, nil
	}
	if len(overrides) > 64 { return nil, fmt.Errorf("at most 64 resolution reference overrides are allowed") }
	seen := map[string]bool{}
	for resolution := range overrides {
		folded := strings.ToLower(resolution)
		if seen[folded] { return nil, fmt.Errorf("duplicate resolution reference override") }
		seen[folded] = true
	}
	encoded, err := common.Marshal(plugin.Settings)
	if err != nil {
		return nil, err
	}
	var settings map[string]any
	if err = common.Unmarshal(encoded, &settings); err != nil {
		return nil, err
	}
	matched := map[string]bool{}
	for _, field := range []string{"families", "models"} {
		rows, _ := settings[field].([]any)
		for _, raw := range rows {
			row, _ := raw.(map[string]any)
			name, _ := row["name"].(string)
			if !strings.EqualFold(name, model) && !strings.EqualFold(name, mappedModel) {
				continue
			}
			tiers, _ := row["tiers"].([]any)
			if field == "models" {
				tiers = []any{row}
			}
			for _, value := range tiers {
				tier, _ := value.(map[string]any)
				resolution, _ := tier["resolution"].(string)
				if field == "models" && resolution == "" {
					options := plugin.Meta.ResolutionsForModel(name)
					if len(options) == 1 { resolution = options[0].Resolution }
				}
				for key, rules := range overrides {
					if !strings.EqualFold(key, resolution) {
						continue
					}
					own, ok := rules.(map[string]any)
					if !ok {
						return nil, fmt.Errorf("reference material rules must be an object")
					}
					previous, _ := tier["reference_media"].(map[string]any)
					merged := maps.Clone(previous)
					if merged == nil {
						merged = map[string]any{}
					}
					for kind, rawRule := range own {
						rule, ok := rawRule.(map[string]any)
						if !ok {
							return nil, fmt.Errorf("reference material limits must be an object")
						}
						base, _ := merged[kind].(map[string]any)
						combined := maps.Clone(base)
						if combined == nil {
							combined = map[string]any{}
						}
						maps.Copy(combined, rule)
						merged[kind] = combined
					}
					tier["reference_media"] = merged
					matched[key] = true
				}
			}
		}
	}
	for resolution := range overrides {
		if !matched[resolution] {
			return nil, fmt.Errorf("resolution %q is unavailable for this channel", resolution)
		}
	}
	if err = jsplugin.ValidateSettings(plugin.Meta.Settings, settings); err != nil {
		return nil, err
	}
	if _, err = plugin.Engine.Call(context.Background(), "applySettings", settings); err != nil {
		return nil, err
	}
	copy := *plugin
	copy.Settings = settings
	return &copy, nil
}

// TaskExprCompatible checks the schema contract even for usage references in
// branches that the current request would not evaluate.
func TaskExprCompatible(expression string, schema map[string]jsplugin.UsageFieldSchema) bool {
	if strings.TrimSpace(expression) == "" {
		return false
	}
	if _, err := billingexpr.CompileFromCache(expression); err != nil {
		return false
	}
	for key := range billingexpr.UsedUsageKeys(expression) {
		if _, exists := schema[key]; !exists {
			return false
		}
	}
	return !billingexpr.UsesFixedPricing(expression)
}

func GetBuiltinBillingExprCopy() map[string]string {
	return lo.Assign(builtinBillingExpr)
}

func GetBillingModeCopy() map[string]string {
	modes := lo.Assign(billingSetting.BillingMode)
	for model := range builtinBillingExpr {
		if _, configured := modes[model]; !configured && GetBillingMode(model) == BillingModeTieredExpr {
			modes[model] = BillingModeTieredExpr
		}
	}
	return modes
}

func GetBillingExprCopy() map[string]string {
	expressions := lo.Assign(billingSetting.BillingExpr)
	for model := range builtinBillingExpr {
		if _, configured := expressions[model]; configured {
			continue
		}
		if expression, ok := GetBillingExpr(model); ok {
			expressions[model] = expression
		}
	}
	return expressions
}

func GetPricingSyncData(base map[string]any) map[string]any {
	extra := make(map[string]any, 2)
	if modes := GetBillingModeCopy(); len(modes) > 0 {
		extra[BillingModeField] = modes
	}
	if exprs := GetBillingExprCopy(); len(exprs) > 0 {
		extra[BillingExprField] = exprs
	}
	return lo.Assign(base, extra)
}

// ---------------------------------------------------------------------------
// Smoke test (called externally for validation before save)
// ---------------------------------------------------------------------------

func SmokeTestExpr(exprStr string) error {
	return smokeTestExpr(exprStr)
}

func smokeTestExpr(exprStr string) error {
	if _, err := billingexpr.CompileFromCache(exprStr); err != nil {
		return err
	}
	usageKeys := billingexpr.UsedUsageKeys(exprStr)
	if len(usageKeys) > 0 {
		sortedKeys := make([]string, 0, len(usageKeys))
		for key := range usageKeys {
			sortedKeys = append(sortedKeys, key)
		}
		sort.Strings(sortedKeys)
		return fmt.Errorf("expression references usage keys %v but the model has no task plugin usage schema", sortedKeys)
	}

	vectors := []billingexpr.TokenParams{
		{P: 0, C: 0, Len: 0},
		{P: 1000, C: 1000, Len: 1000},
		{P: 100000, C: 100000, Len: 100000},
		{P: 1000000, C: 1000000, Len: 1000000},
		{P: 300, C: 100, Len: 1000, CR: 100, Img: 400, ImgCR: 200},
		{P: 800, C: 50, Len: 1000, AI: 200, AO: 50},
		{Len: math.MaxInt32, ImgCR: math.MaxInt32},
	}

	for _, v := range vectors {
		for _, request := range billingExprSmokeRequests() {
			result, _, err := billingexpr.RunExprWithRequest(exprStr, v, request)
			if err != nil {
				return fmt.Errorf("vector {p=%g, c=%g}: run failed: %w", v.P, v.C, err)
			}
			if math.IsNaN(result) || math.IsInf(result, 0) || result < 0 {
				return fmt.Errorf("vector {p=%g, c=%g}: result must be finite and non-negative, got %f", v.P, v.C, result)
			}
		}
	}
	return nil
}

// SmokeTestTaskExpr validates a task usage expression against the usage facts
// declared by its plugin. Literal u() keys must be declared; dynamic calls are
// still exercised by the generated runtime vectors when possible.
func SmokeTestTaskExpr(exprStr string, schema map[string]jsplugin.UsageFieldSchema) error {
	if _, err := billingexpr.CompileFromCache(exprStr); err != nil {
		return err
	}
	if billingexpr.UsesFixedPricing(exprStr) {
		return fmt.Errorf("fixed pricing is not supported for task usage expressions")
	}
	for key := range billingexpr.UsedUsageKeys(exprStr) {
		if _, declared := schema[key]; !declared {
			return fmt.Errorf("usage key %q is not declared by the task plugin", key)
		}
	}

	for _, usage := range taskUsageSmokeVectors(schema) {
		for _, request := range billingExprSmokeRequests() {
			request.Usage = usage
			result, _, err := billingexpr.RunExprWithRequest(exprStr, billingexpr.TokenParams{}, request)
			if err != nil {
				return fmt.Errorf("usage vector %v: run failed: %w", usage, err)
			}
			if math.IsNaN(result) || math.IsInf(result, 0) || result < 0 {
				return fmt.Errorf("usage vector %v: result must be finite and non-negative, got %f", usage, result)
			}
		}
	}
	return nil
}

type usageSmokeDimension struct {
	name   string
	values []any
}

func taskUsageSmokeVectors(schema map[string]jsplugin.UsageFieldSchema) []map[string]any {
	names := make([]string, 0, len(schema))
	for name := range schema {
		names = append(names, name)
	}
	sort.Strings(names)

	dimensions := make([]usageSmokeDimension, 0, len(names))
	for _, name := range names {
		field := schema[name]
		if len(field.Enum) > 0 {
			values := make([]any, len(field.Enum))
			for index, value := range field.Enum {
				values[index] = value
			}
			dimensions = append(dimensions, usageSmokeDimension{name: name, values: values})
			continue
		}
		if field.Type == "boolean" {
			dimensions = append(dimensions, usageSmokeDimension{name: name, values: []any{false, true}})
			continue
		}
		limit := relaycommon.MaxTaskDurationSeconds
		if field.Unit == "count" {
			limit = dto.MaxImageN
		}
		if field.Unit == "token" || field.Unit == "credit" {
			limit = common.MaxQuota
		}
		dimensions = append(dimensions, usageSmokeDimension{
			name:   name,
			values: []any{float64(0), float64(1), float64(limit)},
		})
	}

	if usageSmokeCombinationCount(dimensions, maxTaskExprSmokeTests) > maxTaskExprSmokeTests {
		for index := range dimensions {
			field := schema[dimensions[index].name]
			if len(field.Enum) <= 2 {
				continue
			}
			dimensions[index].values = []any{field.Enum[0], field.Enum[len(field.Enum)-1]}
		}
	}

	vectors := make([]map[string]any, 0, maxTaskExprSmokeTests)
	var appendVectors func(int, map[string]any)
	appendVectors = func(index int, current map[string]any) {
		if len(vectors) >= maxTaskExprSmokeTests {
			return
		}
		if index == len(dimensions) {
			vector := make(map[string]any, len(current))
			maps.Copy(vector, current)
			vectors = append(vectors, vector)
			return
		}
		for _, value := range dimensions[index].values {
			current[dimensions[index].name] = value
			appendVectors(index+1, current)
		}
		delete(current, dimensions[index].name)
	}
	appendVectors(0, make(map[string]any, len(dimensions)))

	combinationCount := usageSmokeCombinationCount(dimensions, maxTaskExprSmokeTests)
	if combinationCount > maxTaskExprSmokeTests && len(vectors) > 0 {
		last := make(map[string]any, len(dimensions))
		for _, dimension := range dimensions {
			last[dimension.name] = dimension.values[len(dimension.values)-1]
		}
		vectors[len(vectors)-1] = last
	}
	return vectors
}

func usageSmokeCombinationCount(dimensions []usageSmokeDimension, stopAfter int) int {
	count := 1
	for _, dimension := range dimensions {
		if len(dimension.values) == 0 {
			return 0
		}
		if count > stopAfter/len(dimension.values) {
			return stopAfter + 1
		}
		count *= len(dimension.values)
	}
	return count
}

func billingExprSmokeRequests() []billingexpr.RequestInput {
	return []billingexpr.RequestInput{
		{},
		{
			Headers: map[string]string{
				"anthropic-beta": "fast-mode-2026-02-01",
			},
			Body: []byte(`{"service_tier":"fast","stream_options":{"include_usage":true},"messages":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21]}`),
		},
	}
}
