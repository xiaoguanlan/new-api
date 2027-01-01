package controller

import (
	"maps"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

func filterPricingByUsableGroups(pricing []model.Pricing, usableGroup map[string]string) []model.Pricing {
	if len(pricing) == 0 {
		return pricing
	}
	if len(usableGroup) == 0 {
		return []model.Pricing{}
	}

	filtered := make([]model.Pricing, 0, len(pricing))
	for _, item := range pricing {
		otherGroups := []string{}
		for _, group := range item.OtherChannelGroups {
			if group == "all" { for visible := range usableGroup { otherGroups = append(otherGroups, visible) }; break }
			if _, ok := usableGroup[group]; ok { otherGroups = append(otherGroups, group) }
		}
		item.OtherChannelGroups = otherGroups
		if len(item.ChannelPricing) > 0 {
			channels := make([]model.PricingChannel, 0, len(item.ChannelPricing))
			for _, channel := range item.ChannelPricing {
				groups := make([]string, 0, len(channel.EnableGroups))
				for _, group := range channel.EnableGroups {
					if group == "all" {
						for visible := range usableGroup {
							groups = append(groups, visible)
						}
						break
					}
					if _, ok := usableGroup[group]; ok {
						groups = append(groups, group)
					}
				}
				if len(groups) == 0 {
					continue
				}
				channel.EnableGroups = groups
				channels = append(channels, channel)
			}
			item.ChannelPricing = channels
		}
		if len(item.ModelResolutions) > 0 {
			visible := make([]model.PricingModelResolution, 0, len(item.ModelResolutions))
			for _, option := range item.ModelResolutions {
				for _, group := range option.EnableGroups {
					if _, ok := usableGroup[group]; ok || group == "all" {
						visible = append(visible, option)
						break
					}
				}
			}
			item.ModelResolutions = visible
		}
		if common.StringsContains(item.EnableGroup, "all") {
			filtered = append(filtered, item)
			continue
		}
		for _, group := range item.EnableGroup {
			if _, ok := usableGroup[group]; ok {
				filtered = append(filtered, item)
				break
			}
		}
	}
	return filtered
}

func GetPricing(c *gin.Context) {
	pricing := model.GetPricing()
	userId, exists := c.Get("id")
	usableGroup := map[string]string{}
	groupRatio := map[string]float64{}
	maps.Copy(groupRatio, ratio_setting.GetGroupRatioCopy())
	var group string
	if exists {
		user, err := model.GetUserCache(userId.(int))
		if err == nil {
			group = user.Group
			for g := range groupRatio {
				ratio, ok := ratio_setting.GetGroupGroupRatio(group, g)
				if ok {
					groupRatio[g] = ratio
				}
			}
		}
	}

	usableGroup = service.GetUserUsableGroups(group)
	pricing = filterPricingByUsableGroups(pricing, usableGroup)
	// check groupRatio contains usableGroup
	for group := range ratio_setting.GetGroupRatioCopy() {
		if _, ok := usableGroup[group]; !ok {
			delete(groupRatio, group)
		}
	}

	c.JSON(200, gin.H{
		"success":            true,
		"data":               pricing,
		"vendors":            model.GetVendors(),
		"group_ratio":        groupRatio,
		"usable_group":       usableGroup,
		"supported_endpoint": model.GetSupportedEndpointMap(),
		"auto_groups":        service.GetUserAutoGroup(group),
		"pricing_version":    "a42d372ccf0b5dd13ecf71203521f9d2",
	})
}

func ResetModelRatio(c *gin.Context) {
	defaultStr := ratio_setting.DefaultModelRatio2JSONString()
	err := model.UpdateOption("ModelRatio", defaultStr)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	err = ratio_setting.UpdateModelRatioByJSONString(defaultStr)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccessT(c, "Model ratios reset", nil)
}
