package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func resetCommissionSettingForTest(t *testing.T) {
	t.Helper()
	orig := *operation_setting.GetQuotaSetting()
	t.Cleanup(func() {
		operation_setting.WithQuotaSettingLock(func(s *operation_setting.QuotaSetting) {
			*s = orig
		})
	})
}

func setCommissionSettingForTest(enabled bool, inviter, invitee float64) {
	operation_setting.WithQuotaSettingLock(func(s *operation_setting.QuotaSetting) {
		s.RechargeCommissionEnabled = enabled
		s.RechargeCommissionInviterRate = inviter
		s.RechargeCommissionInviteeRate = invitee
	})
}

func TestApplyRechargeCommissionUsesPaidMoneyAndBothRates(t *testing.T) {
	truncateTables(t)
	resetCommissionSettingForTest(t)
	oldQPU := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = oldQPU })

	inviter := User{Username: "commission-inviter", Password: "x", AffCode: "c-inviter", Status: common.UserStatusEnabled, Role: common.RoleCommonUser}
	require.NoError(t, DB.Create(&inviter).Error)
	invitee := User{Username: "commission-invitee", Password: "x", AffCode: "c-invitee", Status: common.UserStatusEnabled, Role: common.RoleCommonUser, InviterId: inviter.Id, AffCommissionEnrolledAt: common.GetTimestamp()}
	require.NoError(t, DB.Create(&invitee).Error)

	setCommissionSettingForTest(true, 3, 1)
	// 10 USD paid -> 5,000,000 quota base; inviter 3%=150,000, invitee 1%=50,000.
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return ApplyRechargeCommissionTx(tx, invitee.Id, AffiliateRewardSourceTopup, "TRADE-1", 10, 5_000_000)
	}))

	var gotInviter, gotInvitee User
	require.NoError(t, DB.First(&gotInviter, inviter.Id).Error)
	require.NoError(t, DB.First(&gotInvitee, invitee.Id).Error)
	assert.Equal(t, 150000, gotInviter.AffQuota)
	assert.Equal(t, 150000, gotInviter.AffHistoryQuota)
	assert.Equal(t, 50000, gotInvitee.AffQuota)
	assert.Equal(t, 50000, gotInvitee.AffHistoryQuota)

	var records []AffiliateRewardRecord
	require.NoError(t, DB.Order("id asc").Find(&records).Error)
	require.Len(t, records, 2)
	assert.Equal(t, AffiliateRewardTypeRechargeCommission, records[0].Type)
	assert.Equal(t, 10.0, records[0].BaseMoney)
	assert.Equal(t, int64(5000000), records[0].BaseQuota)
	assert.EqualValues(t, 150000, records[0].Quota)
}

func TestApplyRechargeCommissionStopsWhenDisabled(t *testing.T) {
	truncateTables(t)
	resetCommissionSettingForTest(t)

	inviter := User{Username: "commission-off-inviter", Password: "x", AffCode: "c-off-inviter"}
	require.NoError(t, DB.Create(&inviter).Error)
	disabled := false
	invitee := User{Username: "commission-off-invitee", Password: "x", AffCode: "c-off-invitee", InviterId: inviter.Id, AffCommissionEnrolledAt: common.GetTimestamp(), AffCommissionEnabled: &disabled}
	require.NoError(t, DB.Create(&invitee).Error)

	setCommissionSettingForTest(true, 5, 5)
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return ApplyRechargeCommissionTx(tx, invitee.Id, AffiliateRewardSourceTopup, "TRADE-2", 10, 5_000_000)
	}))
	var got User
	require.NoError(t, DB.First(&got, inviter.Id).Error)
	assert.Equal(t, 250000, got.AffQuota)

	// The direct inviter's switch does not suppress the invitee's own reward.
	enabled := true
	require.NoError(t, DB.Model(&User{}).Where("id = ?", invitee.Id).Updates(map[string]any{"aff_commission_enabled": &enabled}).Error)
	require.NoError(t, DB.Model(&User{}).Where("id = ?", inviter.Id).Updates(map[string]any{"aff_commission_enabled": &disabled}).Error)
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return ApplyRechargeCommissionTx(tx, invitee.Id, AffiliateRewardSourceTopup, "TRADE-3", 10, 5_000_000)
	}))
	require.NoError(t, DB.First(&got, inviter.Id).Error)
	assert.Equal(t, 250000, got.AffQuota)
	var gotInvitee User
	require.NoError(t, DB.First(&gotInvitee, invitee.Id).Error)
	assert.Equal(t, 250000, gotInvitee.AffQuota)
}

func TestApplyRechargeCommissionGrantsSecondLevelFromOriginalBase(t *testing.T) {
	truncateTables(t)
	resetCommissionSettingForTest(t)
	oldQPU := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = oldQPU })

	secondLevel := User{Username: "commission-second", Password: "x", AffCode: "commission-second"}
	inviter := User{Username: "commission-direct", Password: "x", AffCode: "commission-direct", InviterId: 0}
	require.NoError(t, DB.Create(&secondLevel).Error)
	inviter.InviterId = secondLevel.Id
	require.NoError(t, DB.Create(&inviter).Error)
	invitee := User{Username: "commission-third", Password: "x", AffCode: "commission-third", InviterId: inviter.Id, AffCommissionEnrolledAt: common.GetTimestamp()}
	require.NoError(t, DB.Create(&invitee).Error)
	setCommissionSettingForTest(true, 3, 1)
	operation_setting.WithQuotaSettingLock(func(s *operation_setting.QuotaSetting) {
		s.RechargeCommissionSecondLevelEnabled = true
		s.RechargeCommissionSecondLevelRate = 2
	})

	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return ApplyRechargeCommissionTx(tx, invitee.Id, AffiliateRewardSourceRedemption, "SECOND-LEVEL-1", 10, 0)
	}))
	var gotSecond, gotInviter, gotInvitee User
	require.NoError(t, DB.First(&gotSecond, secondLevel.Id).Error)
	require.NoError(t, DB.First(&gotInviter, inviter.Id).Error)
	require.NoError(t, DB.First(&gotInvitee, invitee.Id).Error)
	assert.Equal(t, 100000, gotSecond.AffQuota)
	assert.Equal(t, 150000, gotInviter.AffQuota)
	assert.Equal(t, 50000, gotInvitee.AffQuota)

	var secondRecord AffiliateRewardRecord
	require.NoError(t, DB.Where("user_id = ? AND role = ?", secondLevel.Id, AffiliateRewardRoleSecondLevelInviter).First(&secondRecord).Error)
	assert.Equal(t, int64(5000000), secondRecord.BaseQuota)
	assert.Equal(t, 2.0, secondRecord.Rate)
	assert.Equal(t, int64(100000), secondRecord.Quota)
}

func TestRecordInviteRewardsCreditsEnabledSecondLevel(t *testing.T) {
	truncateTables(t)
	oldEnabled := common.SecondLevelInviteRewardEnabled
	oldQuota := common.QuotaForSecondLevelInviter
	t.Cleanup(func() {
		common.SecondLevelInviteRewardEnabled = oldEnabled
		common.QuotaForSecondLevelInviter = oldQuota
	})

	secondLevel := User{Username: "registration-second", Password: "x", AffCode: "registration-second"}
	require.NoError(t, DB.Create(&secondLevel).Error)
	inviter := User{Username: "registration-direct", Password: "x", AffCode: "registration-direct", InviterId: secondLevel.Id}
	require.NoError(t, DB.Create(&inviter).Error)
	invitee := User{Username: "registration-invitee", Password: "x", AffCode: "registration-invitee", InviterId: inviter.Id}
	require.NoError(t, DB.Create(&invitee).Error)

	common.SecondLevelInviteRewardEnabled = true
	common.QuotaForSecondLevelInviter = 1234
	RecordInviteRewards(invitee.Id, inviter.Id)

	var got User
	require.NoError(t, DB.First(&got, secondLevel.Id).Error)
	assert.Equal(t, 1234, got.AffQuota)
	assert.Equal(t, 1234, got.AffHistoryQuota)
	var record AffiliateRewardRecord
	require.NoError(t, DB.Where("user_id = ? AND role = ?", secondLevel.Id, AffiliateRewardRoleSecondLevelInviter).First(&record).Error)
	assert.Equal(t, AffiliateRewardTypeInviteRegister, record.Type)
	assert.Equal(t, int64(1234), record.Quota)
}

func TestOperateAffiliateQuotaFreezesUnfreezesAndDeductsTransferableBalance(t *testing.T) {
	truncateTables(t)
	user := User{Username: "affiliate-operation-user", Password: "x", AffCode: "affiliate-operation"}
	require.NoError(t, DB.Create(&user).Error)
	require.NoError(t, DB.Model(&User{}).Where("id = ?", user.Id).Updates(map[string]any{"aff_quota": 1000, "aff_history": 1000}).Error)

	updated, err := OperateAffiliateQuota(user.Id, user.Id+1, common.RoleRootUser, AffiliateRewardActionFreeze, 400, "review")
	require.NoError(t, err)
	assert.Equal(t, 600, updated.AffQuota)
	assert.Equal(t, 400, updated.AffFrozenQuota)
	updated, err = OperateAffiliateQuota(user.Id, user.Id+1, common.RoleRootUser, AffiliateRewardActionUnfreeze, 100, "review complete")
	require.NoError(t, err)
	assert.Equal(t, 700, updated.AffQuota)
	assert.Equal(t, 300, updated.AffFrozenQuota)
	updated, err = OperateAffiliateQuota(user.Id, user.Id+1, common.RoleRootUser, AffiliateRewardActionDeduct, 200, "invalid reward")
	require.NoError(t, err)
	assert.Equal(t, 500, updated.AffQuota)
	assert.Equal(t, 300, updated.AffFrozenQuota)

	var records []AffiliateRewardRecord
	require.NoError(t, DB.Where("user_id = ?", user.Id).Order("id asc").Find(&records).Error)
	require.Len(t, records, 3)
	assert.Equal(t, AffiliateRewardActionFreeze, records[0].Action)
	assert.Equal(t, AffiliateRewardActionUnfreeze, records[1].Action)
	assert.Equal(t, AffiliateRewardActionDeduct, records[2].Action)
}

func TestTransferAffiliateQuotaRecordsOperationAndLeavesFrozenQuota(t *testing.T) {
	truncateTables(t)
	oldQPU := common.QuotaPerUnit
	common.QuotaPerUnit = 1
	t.Cleanup(func() { common.QuotaPerUnit = oldQPU })
	user := User{Username: "affiliate-transfer-user", Password: "x", AffCode: "affiliate-transfer"}
	require.NoError(t, DB.Create(&user).Error)
	require.NoError(t, DB.Model(&User{}).Where("id = ?", user.Id).Updates(map[string]any{"aff_quota": 1000, "aff_frozen_quota": 200}).Error)

	require.NoError(t, user.TransferAffQuotaToQuota(500))
	var got User
	require.NoError(t, DB.First(&got, user.Id).Error)
	assert.Equal(t, 500, got.AffQuota)
	assert.Equal(t, 200, got.AffFrozenQuota)
	assert.Equal(t, 500, got.Quota)
	var record AffiliateRewardRecord
	require.NoError(t, DB.Where("user_id = ? AND action = ?", user.Id, AffiliateRewardActionTransfer).First(&record).Error)
	assert.Equal(t, int64(500), record.Quota)
	assert.Equal(t, 1000, record.AvailableBefore)
	assert.Equal(t, 500, record.AvailableAfter)
	assert.Equal(t, 200, record.FrozenBefore)
	assert.Equal(t, 200, record.FrozenAfter)
}

func TestTopUpCompletionGrantsRechargeCommissionForEpay(t *testing.T) {
	truncateTables(t)
	resetCommissionSettingForTest(t)
	oldQPU := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = oldQPU })

	inviter := User{Username: "epay-commission-inviter", Password: "x", AffCode: "epay-c-inviter", Status: common.UserStatusEnabled}
	require.NoError(t, DB.Create(&inviter).Error)
	invitee := User{Username: "epay-commission-invitee", Password: "x", AffCode: "epay-c-invitee", Status: common.UserStatusEnabled, InviterId: inviter.Id, AffCommissionEnrolledAt: common.GetTimestamp()}
	require.NoError(t, DB.Create(&invitee).Error)

	setCommissionSettingForTest(true, 3, 1)
	order := TopUp{
		UserId:          invitee.Id,
		Amount:          2,
		Money:           10.0,
		TradeNo:         "EPAY-COMMISSION-1",
		PaymentMethod:   "alipay",
		PaymentProvider: PaymentProviderEpay,
		CreateTime:      common.GetTimestamp(),
		Status:          common.TopUpStatusPending,
	}
	require.NoError(t, DB.Create(&order).Error)

	alreadyDone, err := RechargeEpay(order.TradeNo, "alipay", "127.0.0.1", "10.00")
	require.NoError(t, err)
	assert.False(t, alreadyDone)

	// 10 USD * 500000 = 5,000,000 credited; inviter 3% = 150,000, invitee 1% = 50,000.
	var gotInviter, gotInvitee User
	require.NoError(t, DB.First(&gotInviter, inviter.Id).Error)
	require.NoError(t, DB.First(&gotInvitee, invitee.Id).Error)
	assert.Equal(t, 150000, gotInviter.AffQuota)
	assert.Equal(t, 50000, gotInvitee.AffQuota)

	// Duplicate callback is idempotent: no second commission.
	alreadyDone, err = RechargeEpay(order.TradeNo, "alipay", "127.0.0.1", "10.00")
	require.NoError(t, err)
	assert.True(t, alreadyDone)
	require.NoError(t, DB.First(&gotInviter, inviter.Id).Error)
	assert.Equal(t, 150000, gotInviter.AffQuota)

	// Global switch off stops new commissions.
	setCommissionSettingForTest(false, 3, 1)
	order2 := TopUp{UserId: invitee.Id, Amount: 2, Money: 10.0, TradeNo: "EPAY-COMMISSION-2", PaymentMethod: "alipay", PaymentProvider: PaymentProviderEpay, CreateTime: common.GetTimestamp(), Status: common.TopUpStatusPending}
	require.NoError(t, DB.Create(&order2).Error)
	_, err = RechargeEpay(order2.TradeNo, "alipay", "127.0.0.1", "10.00")
	require.NoError(t, err)
	require.NoError(t, DB.First(&gotInviter, inviter.Id).Error)
	assert.Equal(t, 150000, gotInviter.AffQuota)
}

func TestRedeemAndAdminAdjustGrantRechargeCommission(t *testing.T) {
	truncateTables(t)
	resetCommissionSettingForTest(t)
	oldQPU := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = oldQPU })

	inviter := User{Username: "adj-commission-inviter", Password: "x", AffCode: "adj-c-inviter", Status: common.UserStatusEnabled}
	require.NoError(t, DB.Create(&inviter).Error)
	invitee := User{Username: "adj-commission-invitee", Password: "x", AffCode: "adj-c-invitee", Status: common.UserStatusEnabled, InviterId: inviter.Id, AffCommissionEnrolledAt: common.GetTimestamp()}
	require.NoError(t, DB.Create(&invitee).Error)

	setCommissionSettingForTest(true, 3, 1)

	// Redemption code credits 1,000,000 quota -> inviter 30,000, invitee 10,000.
	redemption := Redemption{Key: "commission-redemption-key-00000001", Name: "commission", Quota: 1_000_000, Status: common.RedemptionCodeStatusEnabled, CreatedTime: common.GetTimestamp()}
	require.NoError(t, redemption.Insert())
	_, err := Redeem(redemption.Key, invitee.Id)
	require.NoError(t, err)

	// Admin quota adjustment adds 500,000 -> inviter 15,000, invitee 5,000.
	_, err = AdjustUserQuota(invitee.Id, common.RoleRootUser, "add", 500_000)
	require.NoError(t, err)

	var gotInviter, gotInvitee User
	require.NoError(t, DB.First(&gotInviter, inviter.Id).Error)
	require.NoError(t, DB.First(&gotInvitee, invitee.Id).Error)
	assert.Equal(t, 30000+15000, gotInviter.AffQuota)
	assert.Equal(t, 10000+5000, gotInvitee.AffQuota)
}

func TestInsertRecordsCommissionEnrollmentOnlyInsideWindow(t *testing.T) {
	truncateTables(t)
	resetCommissionSettingForTest(t)
	operation_setting.WithQuotaSettingLock(func(s *operation_setting.QuotaSetting) {
		s.RechargeCommissionEnabled = true
		s.RechargeCommissionStartTime = 100
		s.RechargeCommissionEndTime = 200
	})

	inviter := User{Username: "enroll-inviter", Password: "x", AffCode: "enroll-inviter-code", Status: common.UserStatusEnabled}
	require.NoError(t, DB.Create(&inviter).Error)

	// Window expired: no eligibility.
	expired := User{Username: "enroll-expired", Password: "password123", AffCode: "enroll-expired-code", Status: common.UserStatusEnabled}
	require.NoError(t, expired.Insert(inviter.Id))
	var got User
	require.NoError(t, DB.First(&got, expired.Id).Error)
	assert.Zero(t, got.AffCommissionEnrolledAt)

	// Inside window: eligibility is snapshotted at registration.
	operation_setting.WithQuotaSettingLock(func(s *operation_setting.QuotaSetting) {
		s.RechargeCommissionStartTime = 0
		s.RechargeCommissionEndTime = 4102444800 // 2100-01-01
	})
	enrolled := User{Username: "enroll-active", Password: "password123", AffCode: "enroll-active-code", Status: common.UserStatusEnabled}
	require.NoError(t, enrolled.Insert(inviter.Id))
	var gotEnrolled User
	require.NoError(t, DB.Where("username = ?", enrolled.Username).First(&gotEnrolled).Error)
	assert.NotZero(t, gotEnrolled.AffCommissionEnrolledAt)

	// No inviter: not eligible.
	noInviter := User{Username: "enroll-no-inviter", Password: "password123", AffCode: "enroll-no-inviter-code", Status: common.UserStatusEnabled}
	require.NoError(t, noInviter.Insert(0))
	var gotNoInviter User
	require.NoError(t, DB.Where("username = ?", noInviter.Username).First(&gotNoInviter).Error)
	assert.Zero(t, gotNoInviter.AffCommissionEnrolledAt)
}

func TestGetUserInvitedUsersReturnsOnlyInviterRecordsNewestFirst(t *testing.T) {
	truncateTables(t)

	inviter := User{Username: "invited-list-inviter", Password: "x", AffCode: "inv-list-1", Status: common.UserStatusEnabled}
	other := User{Username: "invited-list-other", Password: "x", AffCode: "inv-list-2", Status: common.UserStatusEnabled}
	require.NoError(t, DB.Create(&inviter).Error)
	require.NoError(t, DB.Create(&other).Error)

	first := User{Username: "invited-first", DisplayName: "First Invitee", Password: "x", AffCode: "inv-first", Status: common.UserStatusEnabled, InviterId: inviter.Id, AffCommissionEnrolledAt: 111}
	second := User{Username: "invited-second", Password: "x", AffCode: "inv-second", Status: common.UserStatusEnabled, InviterId: inviter.Id, AffCommissionEnrolledAt: 222}
	unrelated := User{Username: "invited-unrelated", Password: "x", AffCode: "inv-unrelated", Status: common.UserStatusEnabled, InviterId: other.Id}
	require.NoError(t, DB.Create(&first).Error)
	require.NoError(t, DB.Create(&second).Error)
	require.NoError(t, DB.Create(&unrelated).Error)

	invited, total, err := GetUserInvitedUsers(inviter.Id, 0, 10)
	require.NoError(t, err)
	require.EqualValues(t, 2, total)
	require.Len(t, invited, 2)
	assert.Equal(t, second.Id, invited[0].Id)
	assert.Equal(t, "First Invitee", invited[1].DisplayName)
	assert.EqualValues(t, 111, invited[1].AffCommissionEnrolledAt)
}
