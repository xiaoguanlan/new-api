package controller

import (
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/setting"
	"github.com/gin-gonic/gin"
)

// taskPluginSettingsView is what the administration UI renders: the declared
// field shape, the stored values, and the failure that keeps stored values
// from being applied.
type taskPluginSettingsView struct {
	ChannelID     int                      `json:"channel_id,omitempty"`
	Inherited     bool                     `json:"inherited"`
	PluginKey     string                   `json:"plugin_key"`
	Schema        *jsplugin.SettingsSchema `json:"schema"`
	Settings      map[string]any           `json:"settings"`
	DerivedModels []string                 `json:"derived_models"`
	SettingsError string                   `json:"settings_error,omitempty"`
	HasApplyHook  bool                     `json:"has_apply_hook"`
}

func newTaskPluginSettingsView(plugin *jsplugin.LoadedPlugin) taskPluginSettingsView {
	key := plugin.Meta.Key
	view := taskPluginSettingsView{
		PluginKey:     key,
		Schema:        plugin.Meta.Settings,
		Settings:      jsplugin.DefaultRegistry.PluginSettings(key),
		SettingsError: jsplugin.DefaultRegistry.SettingsErrors()[key],
		HasApplyHook:  plugin.Meta.Settings != nil && plugin.Engine.HasExport("applySettings"),
	}
	if view.Settings == nil {
		view.Settings = plugin.Meta.SettingsDefaults()
	}
	view.DerivedModels = settingsDerivedModels(key, plugin.Meta.Models)
	return view
}

// settingsDerivedModels lists the published models that meta.models does not
// declare, so the UI can point at what still needs pricing. For a
// settings-driven plugin (no declared models) that is the whole model list.
func settingsDerivedModels(key string, models []string) []string {
	base, ok := jsplugin.DefaultRegistry.BasePlugin(key)
	if !ok {
		return nil
	}
	declared := make(map[string]struct{}, len(base.Meta.Models))
	for _, modelName := range base.Meta.Models {
		declared[strings.ToLower(modelName)] = struct{}{}
	}
	derived := make([]string, 0, len(models))
	for _, modelName := range models {
		if _, exists := declared[strings.ToLower(modelName)]; !exists {
			derived = append(derived, modelName)
		}
	}
	return derived
}

func GetTaskPluginSettings(c *gin.Context) {
	plugin, ok := jsplugin.DefaultRegistry.Get(c.Param("key"))
	if !ok {
		common.ApiErrorMsg(c, "task plugin not found")
		return
	}
	if plugin.Meta.Settings == nil {
		common.ApiErrorMsg(c, "this plugin does not accept settings")
		return
	}
	channel, err := taskPluginSettingsChannel(c)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	view := newTaskPluginSettingsView(plugin.ForChannel(0))
	if channel != nil {
		view.ChannelID = channel.Id
		values, independent := channel.GetSetting().TaskPluginSettings[plugin.Meta.Key]
		view.Inherited = !independent
		if independent {
			view.Settings = values
			if view.Settings == nil {
				view.Settings = map[string]any{}
			}
		}
		if derived, deriveErr := jsplugin.DefaultRegistry.ValidateChannelSettingsChange(plugin.Meta.Key, channel.Id, view.Settings, view.Inherited); deriveErr != nil {
			view.SettingsError = deriveErr.Error()
		} else {
			view.DerivedModels = settingsDerivedModels(plugin.Meta.Key, derived.Meta.Models)
		}
	}
	common.ApiSuccess(c, view)
}

func taskPluginSettingsChannel(c *gin.Context) (*model.Channel, error) {
	raw := c.Query("channel_id")
	if raw == "" {
		return nil, nil
	}
	id, err := strconv.Atoi(raw)
	if err != nil || id <= 0 {
		return nil, fmt.Errorf("invalid channel id")
	}
	channel, err := model.GetChannelById(id, false)
	if err != nil {
		return nil, err
	}
	if (channel.Type != 60 && channel.Type != 61) || !channel.GetSetting().BindsTaskPlugin(c.Param("key")) {
		return nil, fmt.Errorf("channel is not bound to this task plugin")
	}
	return channel, nil
}

type taskPluginSettingsRequest struct {
	Settings map[string]any `json:"settings"`
	// Reset clears the stored configuration instead of saving a new object.
	Reset bool `json:"reset"`
}

func PutTaskPluginSettings(c *gin.Context) {
	key := c.Param("key")
	var request taskPluginSettingsRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	base, ok := jsplugin.DefaultRegistry.BasePlugin(key)
	if !ok {
		common.ApiErrorMsg(c, "task plugin not found")
		return
	}
	if base.Meta.Settings == nil {
		common.ApiErrorMsg(c, "this plugin does not accept settings")
		return
	}
	channel, channelErr := taskPluginSettingsChannel(c)
	if channelErr != nil {
		common.ApiError(c, channelErr)
		return
	}
	if channel != nil {
		if request.Settings == nil {
			request.Settings = map[string]any{}
		}
		if _, err := jsplugin.DefaultRegistry.ValidateChannelSettingsChange(key, channel.Id, request.Settings, request.Reset); err != nil {
			common.ApiError(c, err)
			return
		}
		config := channel.GetSetting()
		if config.TaskPluginSettings == nil {
			config.TaskPluginSettings = map[string]map[string]any{}
		}
		if request.Reset {
			delete(config.TaskPluginSettings, key)
		} else {
			if request.Settings == nil {
				request.Settings = map[string]any{}
			}
			config.TaskPluginSettings[key] = request.Settings
		}
		// Update only settings under a row lock so concurrent channel edits
		// cannot overwrite unrelated fields or another plugin's configuration.
		if err := model.UpdateChannelTaskPluginSettings(channel.Id, key, request.Settings, request.Reset); err != nil {
			common.ApiError(c, err)
			return
		}
		model.InitChannelCache()
		GetTaskPluginSettings(c)
		return
	}
	next := setting.GetTaskPluginSettings()
	if request.Reset {
		delete(next, key)
	} else {
		settings := request.Settings
		if settings == nil {
			settings = map[string]any{}
		}
		// Reject a draft that cannot be applied or that collides with another
		// plugin's models before anything is written.
		if _, err := jsplugin.DefaultRegistry.ValidateSettingsChange(key, settings); err != nil {
			common.ApiError(c, err)
			return
		}
		next[key] = settings
	}
	value, err := setting.SetTaskPluginSettingsOption(next)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err = model.UpdateOption(setting.TaskPluginSettingsKey, value); err != nil {
		common.ApiError(c, err)
		return
	}
	plugin, ok := jsplugin.DefaultRegistry.Get(key)
	if !ok {
		common.ApiErrorMsg(c, "task plugin not found")
		return
	}
	model.InvalidatePricingCache()
	logger.LogDebug(c, "task_plugin subsystem=settings event=saved plugin=%q configured=%t", key, !request.Reset)
	common.ApiSuccess(c, newTaskPluginSettingsView(plugin.ForChannel(0)))
}

type taskPluginUpstreamModelsRequest struct {
	ChannelID int  `json:"channel_id" binding:"required"`
	SavedOnly bool `json:"saved_only"`
}

// FetchTaskPluginUpstreamModels answers the models one bound channel's
// upstream currently advertises, so the administrator can add or remap them in
// the settings editor. It reuses the channel model fetch, which keeps
// credentials on the channel and respects the plugin's own endpoints.
func FetchTaskPluginUpstreamModels(c *gin.Context) {
	var request taskPluginUpstreamModelsRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	channel, err := model.GetChannelById(request.ChannelID, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if channel.Type != 60 && channel.Type != 61 {
		common.ApiErrorMsg(c, "channel is not a task plugin channel")
		return
	}
	if !slices.Contains(channel.GetSetting().TaskPluginBindings(), c.Param("key")) {
		common.ApiErrorMsg(c, "channel is not bound to this task plugin")
		return
	}
	if c.Param("key") == "meaicc" {
		catalog, err := meaiccCatalog(c.Request.Context(), channel, request.SavedOnly)
		if err != nil {
			common.ApiErrorT(c, "Failed to fetch models: {{error}}", map[string]any{"error": err.Error()})
			return
		}
		common.ApiSuccess(c, catalog)
		return
	}
	models, err := fetchChannelUpstreamModelIDs(channel)
	if err != nil {
		common.ApiErrorT(c, "Failed to fetch models: {{error}}", map[string]any{"error": err.Error()})
		return
	}
	common.ApiSuccess(c, gin.H{"models": models})
}
