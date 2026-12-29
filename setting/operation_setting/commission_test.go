package operation_setting

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRechargeCommissionEnrollmentWindow(t *testing.T) {
	orig := quotaSetting
	t.Cleanup(func() { quotaSetting = orig })

	quotaSetting.RechargeCommissionEnabled = false
	assert.False(t, RechargeCommissionEnrollmentEligible(100))

	quotaSetting.RechargeCommissionEnabled = true
	quotaSetting.RechargeCommissionStartTime = 100
	quotaSetting.RechargeCommissionEndTime = 200
	assert.False(t, RechargeCommissionEnrollmentEligible(99))
	assert.True(t, RechargeCommissionEnrollmentEligible(100))
	assert.True(t, RechargeCommissionEnrollmentEligible(200))
	assert.False(t, RechargeCommissionEnrollmentEligible(201))

	quotaSetting.RechargeCommissionStartTime = 0
	quotaSetting.RechargeCommissionEndTime = 0
	assert.True(t, RechargeCommissionEnrollmentEligible(1_000_000))
}

func TestValidateRechargeCommissionOptions(t *testing.T) {
	orig := quotaSetting
	t.Cleanup(func() { quotaSetting = orig })
	quotaSetting.RechargeCommissionStartTime = 100
	quotaSetting.RechargeCommissionEndTime = 200

	require.NoError(t, ValidateQuotaOption("quota_setting.recharge_commission_enabled", "true"))
	assert.Error(t, ValidateQuotaOption("quota_setting.recharge_commission_enabled", "maybe"))
	require.NoError(t, ValidateQuotaOption("quota_setting.recharge_commission_inviter_rate", "3"))
	require.NoError(t, ValidateQuotaOption("quota_setting.recharge_commission_second_level_enabled", "true"))
	require.NoError(t, ValidateQuotaOption("quota_setting.recharge_commission_second_level_rate", "2.5"))
	assert.Error(t, ValidateQuotaOption("quota_setting.recharge_commission_second_level_rate", "101"))
	assert.Error(t, ValidateQuotaOption("quota_setting.recharge_commission_inviter_rate", "101"))
	assert.Error(t, ValidateQuotaOption("quota_setting.recharge_commission_invitee_rate", "-1"))
	assert.Error(t, ValidateQuotaOption("quota_setting.recharge_commission_start_time", "201"))
	require.NoError(t, ValidateQuotaOption("quota_setting.recharge_commission_end_time", "300"))
}
