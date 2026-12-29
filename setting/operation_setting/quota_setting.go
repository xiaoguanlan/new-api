package operation_setting

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/setting/config"
)

type QuotaSetting struct {
	EnableFreeModelPreConsume bool    `json:"enable_free_model_pre_consume"` // 是否对免费模型启用预消耗
	TrustQuotaUSD             float64 `json:"trust_quota_usd"`               // 钱包免预扣门槛，0 表示禁用
	PreConsumeMultiplier      float64 `json:"pre_consume_multiplier"`        // 预计输入费用的预扣倍率，仅影响预留
	// PostPaidTaskModels 列出「完成后才扣费」的异步任务模型（逗号分隔）。
	// 列出的模型提交时只校验余额、不冻结额度，任务完成后按实测用量一次性扣费。
	PostPaidTaskModels string `json:"post_paid_task_models"`

	// RechargeCommissionEnabled 是充值返佣的实时总开关，关闭后立即停止发放。
	RechargeCommissionEnabled            bool `json:"recharge_commission_enabled"`
	RechargeCommissionSecondLevelEnabled bool `json:"recharge_commission_second_level_enabled"`
	// RechargeCommissionStartTime / EndTime 是 Unix 秒；0 表示不限。
	// 二者只决定注册时是否获得返佣资格，不限制已获资格用户的后续返佣。
	RechargeCommissionStartTime int64 `json:"recharge_commission_start_time"`
	RechargeCommissionEndTime   int64 `json:"recharge_commission_end_time"`
	// 返佣比例，单位 %，0–100。
	RechargeCommissionInviterRate     float64 `json:"recharge_commission_inviter_rate"`
	RechargeCommissionInviteeRate     float64 `json:"recharge_commission_invitee_rate"`
	RechargeCommissionSecondLevelRate float64 `json:"recharge_commission_second_level_rate"`
}

// 默认配置
var quotaSetting = QuotaSetting{
	EnableFreeModelPreConsume:            true,
	TrustQuotaUSD:                        10,
	PreConsumeMultiplier:                 1,
	RechargeCommissionEnabled:            false,
	RechargeCommissionSecondLevelEnabled: false,
	RechargeCommissionStartTime:          0,
	RechargeCommissionEndTime:            0,
	RechargeCommissionInviterRate:        0,
	RechargeCommissionInviteeRate:        0,
	RechargeCommissionSecondLevelRate:    0,
}

func init() {
	// 注册到全局配置管理器
	config.GlobalConfig.Register("quota_setting", &quotaSetting)
}

var quotaSettingMu sync.RWMutex

func GetQuotaSetting() *QuotaSetting {
	quotaSettingMu.RLock()
	defer quotaSettingMu.RUnlock()
	copy := quotaSetting
	return &copy
}

// WithQuotaSettingLock serializes config writes with runtime reads.
func WithQuotaSettingLock(fn func(*QuotaSetting)) {
	quotaSettingMu.Lock()
	defer quotaSettingMu.Unlock()
	fn(&quotaSetting)
}

// IsPostPaidTaskModel 报告该任务模型是否按「完成后一次性扣费」处理。
// 模型名按逗号分隔精确匹配，未列出的模型继续走预扣 + 差额结算。
func IsPostPaidTaskModel(modelName string) bool {
	for name := range strings.SplitSeq(quotaSetting.PostPaidTaskModels, ",") {
		if trimmed := strings.TrimSpace(name); trimmed != "" && trimmed == modelName {
			return true
		}
	}
	return false
}

// ValidateQuotaOption validates reservation settings before they are persisted.
func ValidateQuotaOption(key, value string) error {
	if key != "quota_setting.trust_quota_usd" && key != "quota_setting.pre_consume_multiplier" {
		if err := validateRechargeCommissionOption(key, value); err != nil {
			return err
		}
		return nil
	}
	number, err := strconv.ParseFloat(value, 64)
	if err != nil || math.IsNaN(number) || math.IsInf(number, 0) || number < 0 {
		return fmt.Errorf("%s must be a finite non-negative number", key)
	}
	if key == "quota_setting.pre_consume_multiplier" && number == 0 {
		return fmt.Errorf("%s must be greater than zero", key)
	}
	return nil
}

func validateRechargeCommissionOption(key, value string) error {
	switch key {
	case "quota_setting.recharge_commission_enabled":
		if _, err := strconv.ParseBool(strings.TrimSpace(value)); err != nil {
			return fmt.Errorf("quota_setting.recharge_commission_enabled must be a boolean")
		}
	case "quota_setting.recharge_commission_second_level_enabled":
		if _, err := strconv.ParseBool(strings.TrimSpace(value)); err != nil {
			return fmt.Errorf("quota_setting.recharge_commission_second_level_enabled must be a boolean")
		}
	case "quota_setting.recharge_commission_start_time", "quota_setting.recharge_commission_end_time":
		number, err := strconv.ParseInt(strings.TrimSpace(value), 10, 64)
		if err != nil || number < 0 {
			return fmt.Errorf("%s must be a non-negative integer timestamp", key)
		}
		start, end := quotaSetting.RechargeCommissionStartTime, quotaSetting.RechargeCommissionEndTime
		if key == "quota_setting.recharge_commission_start_time" {
			start = number
		} else {
			end = number
		}
		if start > 0 && end > 0 && end <= start {
			return fmt.Errorf("quota_setting.recharge_commission_end_time must be greater than start time")
		}
	case "quota_setting.recharge_commission_inviter_rate", "quota_setting.recharge_commission_invitee_rate", "quota_setting.recharge_commission_second_level_rate":
		number, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		if err != nil || math.IsNaN(number) || math.IsInf(number, 0) || number < 0 || number > 100 {
			return fmt.Errorf("%s must be a finite number between 0 and 100", key)
		}
	}
	return nil
}

// RechargeCommissionEnrollmentEligible reports whether a user registering at
// now should receive recharge-commission eligibility. The window only gates
// registration; eligibility already granted is unaffected by later changes.
func RechargeCommissionEnrollmentEligible(now int64) bool {
	quotaSettingMu.RLock()
	defer quotaSettingMu.RUnlock()
	if !quotaSetting.RechargeCommissionEnabled {
		return false
	}
	if quotaSetting.RechargeCommissionStartTime > 0 && now < quotaSetting.RechargeCommissionStartTime {
		return false
	}
	if quotaSetting.RechargeCommissionEndTime > 0 && now > quotaSetting.RechargeCommissionEndTime {
		return false
	}
	return true
}

// RechargeCommissionRates returns the inviter and invitee percentage rates.
func RechargeCommissionRates() (inviter, invitee float64) {
	quotaSettingMu.RLock()
	defer quotaSettingMu.RUnlock()
	return quotaSetting.RechargeCommissionInviterRate, quotaSetting.RechargeCommissionInviteeRate
}

// InputPreConsumeMultiplier rejects invalid runtime settings as well as invalid saves.
func InputPreConsumeMultiplier() (float64, error) {
	multiplier := quotaSetting.PreConsumeMultiplier
	if multiplier <= 0 || math.IsNaN(multiplier) || math.IsInf(multiplier, 0) {
		return 0, fmt.Errorf("pre-consume multiplier must be a finite number greater than zero")
	}
	return multiplier, nil
}
