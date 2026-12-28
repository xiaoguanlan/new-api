package jsplugin

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

const (
	maxSettingsFields      = 64
	maxSettingsDepth       = 8
	maxSettingsArrayItems  = 256
	maxSettingsStringRunes = 1024
	maxSettingsJSONBytes   = 128 << 10

	settingsKeyPatternName = "^[A-Za-z][A-Za-z0-9_]*$"
)

// decodeSettingsSchema validates the declarative shape of meta.settings.
// Settings are administrator data, so the host never executes anything from
// here; it only checks that a value matches the declared shape.
func decodeSettingsSchema(value any) (*SettingsSchema, error) {
	object, ok := value.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("plugin meta settings must be an object")
	}
	for field := range object {
		if field != "fields" {
			return nil, fmt.Errorf("plugin meta settings has unknown field %q", field)
		}
	}
	rawFields, exists := object["fields"]
	if !exists {
		return nil, fmt.Errorf("plugin meta settings requires fields")
	}
	fields, err := decodeSettingsFields(rawFields, 1)
	if err != nil {
		return nil, err
	}
	return &SettingsSchema{Fields: fields}, nil
}

func decodeSettingsFields(value any, depth int) (map[string]SettingsField, error) {
	object, ok := value.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("plugin meta settings fields must be an object")
	}
	if len(object) == 0 {
		return nil, fmt.Errorf("plugin meta settings fields must not be empty")
	}
	if len(object) > maxSettingsFields {
		return nil, fmt.Errorf("plugin meta settings must not declare more than %d fields", maxSettingsFields)
	}
	fields := make(map[string]SettingsField, len(object))
	for name, raw := range object {
		name = strings.TrimSpace(name)
		if !validSettingsKey(name) {
			return nil, fmt.Errorf("plugin meta settings field %q must match %s", name, settingsKeyPatternName)
		}
		field, err := decodeSettingsField(name, raw, depth)
		if err != nil {
			return nil, err
		}
		fields[name] = field
	}
	return fields, nil
}

func decodeSettingsField(name string, value any, depth int) (SettingsField, error) {
	if depth > maxSettingsDepth {
		return SettingsField{}, fmt.Errorf("plugin meta settings field %q is nested too deeply", name)
	}
	object, ok := value.(map[string]any)
	if !ok {
		return SettingsField{}, fmt.Errorf("plugin meta settings field %q must be an object", name)
	}
	for key := range object {
		switch key {
		case "type", "description", "required", "enum", "minimum", "maximum", "maxLength", "item", "fields", "default":
		default:
			return SettingsField{}, fmt.Errorf("plugin meta settings field %q has unknown property %q", name, key)
		}
	}
	field := SettingsField{}
	fieldType, ok := object["type"].(string)
	if !ok {
		return SettingsField{}, fmt.Errorf("plugin meta settings field %q requires type", name)
	}
	switch fieldType {
	case SettingsTypeString, SettingsTypeNumber, SettingsTypeBoolean, SettingsTypeEnum, SettingsTypeObject, SettingsTypeArray:
		field.Type = fieldType
	default:
		return SettingsField{}, fmt.Errorf("plugin meta settings field %q has unsupported type %q", name, fieldType)
	}
	var err error
	if field.Description, err = localizedTextMetaField(object, "description", maxSettingsStringRunes); err != nil {
		return SettingsField{}, err
	}
	if err = validateLocalizedText(field.Description, "settings field "+name, maxSettingsStringRunes); err != nil {
		return SettingsField{}, err
	}
	if field.Required, err = boolMetaField(object, "required"); err != nil {
		return SettingsField{}, err
	}
	if raw, exists := object["enum"]; exists {
		if field.Type != SettingsTypeEnum {
			return SettingsField{}, fmt.Errorf("plugin meta settings field %q declares enum on a %s field", name, field.Type)
		}
		values, sliceErr := strictStringSlice(object, "enum")
		if sliceErr != nil {
			return SettingsField{}, sliceErr
		}
		if len(values) == 0 {
			return SettingsField{}, fmt.Errorf("plugin meta settings field %q requires a non-empty enum", name)
		}
		seen := make(map[string]struct{}, len(values))
		for _, item := range values {
			item = strings.TrimSpace(item)
			if item == "" {
				return SettingsField{}, fmt.Errorf("plugin meta settings field %q has an empty enum value", name)
			}
			if _, duplicate := seen[item]; duplicate {
				return SettingsField{}, fmt.Errorf("plugin meta settings field %q has a duplicate enum value %q", name, item)
			}
			seen[item] = struct{}{}
			field.Enum = append(field.Enum, item)
		}
		_ = raw
	} else if field.Type == SettingsTypeEnum {
		return SettingsField{}, fmt.Errorf("plugin meta settings field %q requires enum", name)
	}
	if field.Minimum, field.Maximum, err = decodeSettingsBounds(name, object, field.Type); err != nil {
		return SettingsField{}, err
	}
	if raw, exists := object["maxLength"]; exists {
		if field.Type != SettingsTypeString {
			return SettingsField{}, fmt.Errorf("plugin meta settings field %q declares maxLength on a %s field", name, field.Type)
		}
		number, numberErr := numberValue(raw)
		if numberErr != nil || number < 0 || number != math.Trunc(number) || number > maxSettingsStringRunes {
			return SettingsField{}, fmt.Errorf("plugin meta settings field %q maxLength must be an integer between 0 and %d", name, maxSettingsStringRunes)
		}
		length := int(number)
		field.MaxLength = &length
	}
	if raw, exists := object["item"]; exists {
		if field.Type != SettingsTypeArray {
			return SettingsField{}, fmt.Errorf("plugin meta settings field %q declares item on a %s field", name, field.Type)
		}
		item, itemErr := decodeSettingsField(name+"[]", raw, depth+1)
		if itemErr != nil {
			return SettingsField{}, itemErr
		}
		if item.Type != SettingsTypeObject {
			return SettingsField{}, fmt.Errorf("plugin meta settings field %q item must be an object", name)
		}
		if len(item.Fields) == 0 {
			return SettingsField{}, fmt.Errorf("plugin meta settings field %q item requires fields", name)
		}
		field.Item = &item
	} else if field.Type == SettingsTypeArray {
		return SettingsField{}, fmt.Errorf("plugin meta settings field %q requires item", name)
	}
	if raw, exists := object["fields"]; exists {
		if field.Type != SettingsTypeObject {
			return SettingsField{}, fmt.Errorf("plugin meta settings field %q declares fields on a %s field", name, field.Type)
		}
		fields, fieldsErr := decodeSettingsFields(raw, depth+1)
		if fieldsErr != nil {
			return SettingsField{}, fieldsErr
		}
		field.Fields = fields
	} else if field.Type == SettingsTypeObject {
		return SettingsField{}, fmt.Errorf("plugin meta settings field %q requires fields", name)
	}
	if raw, exists := object["default"]; exists {
		if err = validateSettingsValue(name, field, raw, 1); err != nil {
			return SettingsField{}, fmt.Errorf("plugin meta settings field %q default is invalid: %w", name, err)
		}
		field.Default = raw
	}
	return field, nil
}

func decodeSettingsBounds(name string, object map[string]any, fieldType string) (*float64, *float64, error) {
	var minimum, maximum *float64
	for key, target := range map[string]**float64{"minimum": &minimum, "maximum": &maximum} {
		raw, exists := object[key]
		if !exists {
			continue
		}
		if fieldType != SettingsTypeNumber {
			return nil, nil, fmt.Errorf("plugin meta settings field %q declares %s on a %s field", name, key, fieldType)
		}
		number, err := numberValue(raw)
		if err != nil || math.IsNaN(number) || math.IsInf(number, 0) {
			return nil, nil, fmt.Errorf("plugin meta settings field %q %s must be a finite number", name, key)
		}
		value := number
		*target = &value
	}
	if minimum != nil && maximum != nil && *minimum > *maximum {
		return nil, nil, fmt.Errorf("plugin meta settings field %q minimum must not exceed maximum", name)
	}
	return minimum, maximum, nil
}

func validSettingsKey(name string) bool {
	if len(name) == 0 || len(name) > 64 {
		return false
	}
	for index, character := range name {
		letter := character == '_' ||
			(character >= 'a' && character <= 'z') ||
			(character >= 'A' && character <= 'Z') ||
			(character >= '0' && character <= '9' && index > 0)
		if !letter {
			return false
		}
	}
	return true
}

// ValidateSettings checks a saved settings object against the schema. Unknown
// members, wrong types, out-of-range values and oversized payloads are
// rejected, so a stored object always has the declared shape.
func ValidateSettings(schema *SettingsSchema, values map[string]any) error {
	if schema == nil {
		return fmt.Errorf("plugin does not accept settings")
	}
	if values == nil {
		values = map[string]any{}
	}
	encoded, err := common.Marshal(values)
	if err != nil {
		return fmt.Errorf("settings must be JSON: %w", err)
	}
	if len(encoded) > maxSettingsJSONBytes {
		return fmt.Errorf("settings must not exceed %d bytes", maxSettingsJSONBytes)
	}
	for key := range values {
		if _, declared := schema.Fields[key]; !declared {
			return fmt.Errorf("settings has unknown field %q", key)
		}
	}
	for name, field := range schema.Fields {
		value, exists := values[name]
		if !exists {
			if field.Required {
				return fmt.Errorf("settings field %q is required", name)
			}
			continue
		}
		if err = validateSettingsValue(name, field, value, 0); err != nil {
			return err
		}
	}
	return nil
}

func validateSettingsValue(name string, field SettingsField, value any, depth int) error {
	if depth > maxSettingsDepth {
		return fmt.Errorf("settings field %q is nested too deeply", name)
	}
	if value == nil {
		return fmt.Errorf("settings field %q must not be null", name)
	}
	switch field.Type {
	case SettingsTypeString:
		text, ok := value.(string)
		if !ok {
			return fmt.Errorf("settings field %q must be a string", name)
		}
		limit := maxSettingsStringRunes
		if field.MaxLength != nil {
			limit = *field.MaxLength
		}
		if len([]rune(text)) > limit {
			return fmt.Errorf("settings field %q must not exceed %d characters", name, limit)
		}
	case SettingsTypeNumber:
		number, err := numberValue(value)
		if err != nil || math.IsNaN(number) || math.IsInf(number, 0) {
			return fmt.Errorf("settings field %q must be a finite number", name)
		}
		if field.Minimum != nil && number < *field.Minimum {
			return fmt.Errorf("settings field %q must be at least %v", name, *field.Minimum)
		}
		if field.Maximum != nil && number > *field.Maximum {
			return fmt.Errorf("settings field %q must be at most %v", name, *field.Maximum)
		}
	case SettingsTypeBoolean:
		if _, ok := value.(bool); !ok {
			return fmt.Errorf("settings field %q must be a boolean", name)
		}
	case SettingsTypeEnum:
		text, ok := value.(string)
		if !ok {
			return fmt.Errorf("settings field %q must be a string", name)
		}
		if !slices.Contains(field.Enum, text) {
			return fmt.Errorf("settings field %q must be one of %s", name, strings.Join(field.Enum, ", "))
		}
	case SettingsTypeObject:
		object, ok := value.(map[string]any)
		if !ok {
			return fmt.Errorf("settings field %q must be an object", name)
		}
		for key := range object {
			if _, declared := field.Fields[key]; !declared {
				return fmt.Errorf("settings field %q has unknown member %q", name, key)
			}
		}
		for key, member := range field.Fields {
			memberValue, exists := object[key]
			if !exists {
				if member.Required {
					return fmt.Errorf("settings field %q requires member %q", name, key)
				}
				continue
			}
			if err := validateSettingsValue(name+"."+key, member, memberValue, depth+1); err != nil {
				return err
			}
		}
	case SettingsTypeArray:
		items, ok := value.([]any)
		if !ok {
			return fmt.Errorf("settings field %q must be an array", name)
		}
		if len(items) > maxSettingsArrayItems {
			return fmt.Errorf("settings field %q must not contain more than %d items", name, maxSettingsArrayItems)
		}
		if field.Item == nil {
			return fmt.Errorf("settings field %q is missing its item declaration", name)
		}
		for index, item := range items {
			if err := validateSettingsValue(fmt.Sprintf("%s[%d]", name, index), *field.Item, item, depth+1); err != nil {
				return err
			}
		}
	default:
		return fmt.Errorf("settings field %q has unsupported type %q", name, field.Type)
	}
	return nil
}

// SettingsDefaults returns the declared defaults plus empty collections, which
// is the value the admin editor starts from for an unconfigured plugin.
func (m Meta) SettingsDefaults() map[string]any {
	return SettingsDefaults(m.Settings)
}

// SettingsDefaults returns the declared defaults plus empty collections, which
// is the value the admin editor starts from for an unconfigured plugin.
func SettingsDefaults(schema *SettingsSchema) map[string]any {
	defaults := make(map[string]any)
	if schema == nil {
		return defaults
	}
	for name, field := range schema.Fields {
		switch {
		case field.Default != nil:
			defaults[name] = field.Default
		case field.Type == SettingsTypeArray:
			defaults[name] = []any{}
		}
	}
	return defaults
}

// numberValue reads a JSON number from a hook value or decoded settings.
// Integral numbers may arrive as int64, other numbers as float64.
func numberValue(value any) (float64, error) {
	switch number := value.(type) {
	case float64:
		return number, nil
	case float32:
		return float64(number), nil
	case int:
		return float64(number), nil
	case int8:
		return float64(number), nil
	case int16:
		return float64(number), nil
	case int32:
		return float64(number), nil
	case int64:
		return float64(number), nil
	case uint:
		return float64(number), nil
	case uint8:
		return float64(number), nil
	case uint16:
		return float64(number), nil
	case uint32:
		return float64(number), nil
	case uint64:
		return float64(number), nil
	default:
		return 0, fmt.Errorf("not a number")
	}
}
