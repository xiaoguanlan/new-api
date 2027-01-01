package jsplugin

import (
	"context"
	"fmt"
	"maps"
	"reflect"
	"slices"
	"strings"
)

// ForChannel returns an immutable configuration snapshot. Discovery metadata
// is a union; execution must always select this channel's own snapshot.
func (p *LoadedPlugin) ForChannel(id int) *LoadedPlugin {
	if p == nil {
		return nil
	}
	if scoped, ok := p.ChannelPlugins[id]; ok {
		return scoped
	}
	if p.GlobalPlugin != nil {
		return p.GlobalPlugin
	}
	return p
}

func (p *LoadedPlugin) SettingsVariants() []*LoadedPlugin {
	variants := []*LoadedPlugin{p.ForChannel(0)}
	ids := make([]int, 0, len(p.ChannelPlugins))
	for id := range p.ChannelPlugins {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	for _, id := range ids {
		variants = append(variants, p.ChannelPlugins[id])
	}
	return variants
}

// ValidateChannelSettingsChange preflights the same inherited settings and
// routing union that publication will use. It never changes the live registry.
func (r *Registry) ValidateChannelSettingsChange(key string, id int, values map[string]any, reset bool) (*LoadedPlugin, error) {
	r.mu.RLock()
	factory, override := clonePluginMap(r.factory), clonePluginMap(r.override)
	settings := cloneSettingsMap(r.settings)
	channels := make(map[int]map[string]map[string]any, len(r.channelSettings)+1)
	for channelID, entries := range r.channelSettings {
		channels[channelID] = make(map[string]map[string]any, len(entries))
		maps.Copy(channels[channelID], entries)
	}
	disabled := maps.Clone(r.disabledFactory)
	r.mu.RUnlock()
	base := override[key]
	if base == nil {
		base = factory[key]
	}
	if base == nil {
		return nil, fmt.Errorf("task plugin %q is not registered", key)
	}
	if !reset {
		if err := ValidateSettings(base.Meta.Settings, values); err != nil {
			return nil, err
		}
	}
	if channels[id] == nil {
		channels[id] = map[string]map[string]any{}
	}
	if reset {
		delete(channels[id], key)
	} else {
		channels[id][key] = values
	}
	derivedFactory, derivedOverride, failures := derivePluginsWithSettings(factory, override, settings)
	deriveChannelPlugins(factory, derivedFactory, channels, failures)
	deriveChannelPlugins(override, derivedOverride, channels, failures)
	if message := failures[fmt.Sprintf("%s/channel/%d", key, id)]; message != "" {
		return nil, fmt.Errorf("%s", message)
	}
	if _, err := buildRoutingGeneration(filterDisabledFactory(derivedFactory, disabled), derivedOverride, 0); err != nil {
		return nil, err
	}
	derived := derivedOverride[key]
	if derived == nil {
		derived = derivedFactory[key]
	}
	return derived.ForChannel(id), nil
}

// ResetChannelSettings is called from channel synchronization, including when
// the memory cache is disabled. Empty objects must survive cloning.
func (r *Registry) ResetChannelSettings(values map[int]map[string]map[string]any) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if reflect.DeepEqual(r.channelSettings, values) {
		return nil
	}
	next := make(map[int]map[string]map[string]any, len(values))
	for id, plugins := range values {
		next[id] = make(map[string]map[string]any, len(plugins))
		for key, settings := range plugins {
			copy := cloneSettings(settings)
			if copy == nil {
				copy = map[string]any{}
			}
			next[id][key] = copy
		}
	}
	previous := r.channelSettings
	r.channelSettings = next
	generation, routingErrors, err := r.prepareGeneration(filterDisabledFactory(r.factory, r.disabledFactory), r.override, true, pluginMapKeys(r.override))
	if err != nil {
		r.channelSettings = previous
		return err
	}
	r.publishGeneration(generation, routingErrors, r.resolveActiveOverrides(generation, r.override))
	return nil
}

func deriveChannelPlugins(base, derived map[string]*LoadedPlugin, channels map[int]map[string]map[string]any, failures map[string]string) {
	ids := make([]int, 0, len(channels))
	for id := range channels {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	for key, plugin := range derived {
		var combined *LoadedPlugin
		for _, id := range ids {
			settings, exists := channels[id][key]
			if !exists {
				continue
			}
			if combined == nil {
				combined = &LoadedPlugin{Meta: cloneMeta(plugin.Meta), Engine: plugin.Engine, Settings: plugin.Settings, GlobalPlugin: plugin, ChannelPlugins: map[int]*LoadedPlugin{}}
			}
			effective := settings
			if base[key].Engine.HasExport("inheritSettings") {
				value, err := base[key].Engine.Call(context.Background(), "inheritSettings", plugin.Settings, settings)
				if err != nil {
					failures[fmt.Sprintf("%s/channel/%d", key, id)] = err.Error()
					continue
				}
				var ok bool
				effective, ok = value.(map[string]any)
				if !ok {
					failures[fmt.Sprintf("%s/channel/%d", key, id)] = "inheritSettings must return an object"
					continue
				}
			}
			scoped, err := withSettings(base[key], effective)
			if err != nil {
				failures[fmt.Sprintf("%s/channel/%d", key, id)] = err.Error()
				// A broken independent configuration must never inherit global models.
				scoped = &LoadedPlugin{Meta: cloneMeta(base[key].Meta), Engine: plugin.Engine, Settings: map[string]any{}}
			}
			combined.ChannelPlugins[id] = scoped
			scoped.ChannelPlugins = combined.ChannelPlugins
			scoped.GlobalPlugin = plugin
			mergeChannelMetadata(&combined.Meta, scoped.Meta)
		}
		if combined != nil {
			derived[key] = combined
		}
	}
}

// Union enum values for pricing/discovery only. Each execution retains the
// complete model-specific schema and request contract of its own channel.
func mergeChannelMetadata(target *Meta, source Meta) {
	source = cloneMeta(source)
	for _, name := range source.Models {
		if !slices.ContainsFunc(target.Models, func(value string) bool { return strings.EqualFold(value, name) }) {
			target.Models = append(target.Models, name)
		}
		profile, _ := source.UsageForModel(name)
		found := false
		for i := range target.UsageProfiles {
			if !slices.ContainsFunc(target.UsageProfiles[i].Models, func(value string) bool { return strings.EqualFold(value, name) }) {
				continue
			}
			found = true
			for key, field := range profile {
				current, exists := target.UsageProfiles[i].Schema[key]
				if !exists {
					target.UsageProfiles[i].Schema[key] = field
					continue
				}
				for _, value := range field.Enum {
					if !slices.Contains(current.Enum, value) {
						current.Enum = append(current.Enum, value)
					}
				}
				if current.EnumLabels == nil {
					current.EnumLabels = map[string]LocalizedText{}
				}
				maps.Copy(current.EnumLabels, field.EnumLabels)
				target.UsageProfiles[i].Schema[key] = current
			}
			break
		}
		if !found {
			target.UsageProfiles = append(target.UsageProfiles, UsageProfile{Models: []string{name}, Schema: profile})
		}
	}
	if target.RequestSchema == nil {
		target.RequestSchema = map[string][]RequestParameter{}
	}
	for name, parameters := range source.RequestSchema {
		if _, exists := target.RequestSchema[name]; !exists {
			target.RequestSchema[name] = parameters
		}
	}
	if target.ModelResolutions == nil {
		target.ModelResolutions = map[string][]ModelResolution{}
	}
	for name, options := range source.ModelResolutions {
		for _, option := range options {
			index := slices.IndexFunc(target.ModelResolutions[name], func(value ModelResolution) bool { return strings.EqualFold(value.Resolution, option.Resolution) })
			if index < 0 {
				target.ModelResolutions[name] = append(target.ModelResolutions[name], option)
				continue
			}
			if option.Enabled {
				target.ModelResolutions[name][index].Enabled = true
			}
		}
	}
}
