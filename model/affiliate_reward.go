package model

import (
	"fmt"
	"math"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

const (
	AffiliateRewardActionReward   = "reward"
	AffiliateRewardActionTransfer = "transfer"
	AffiliateRewardActionAdd      = "add"
	AffiliateRewardActionFreeze   = "freeze"
	AffiliateRewardActionUnfreeze = "unfreeze"
	AffiliateRewardActionDeduct   = "deduct"

	AffiliateRewardTypeInviteRegister     = "invite_register"
	AffiliateRewardTypeRechargeCommission = "recharge_commission"

	AffiliateRewardRoleInviter            = "inviter"
	AffiliateRewardRoleInvitee            = "invitee"
	AffiliateRewardRoleSecondLevelInviter = "inviter_l2"

	AffiliateRewardSourceRegister    = "register"
	AffiliateRewardSourceTopup       = "topup"
	AffiliateRewardSourceRedemption  = "redemption"
	AffiliateRewardSourceAdminAdjust = "admin_adjust"
)

// AffiliateRewardRecord stores one granted invitation reward or recharge
// commission. Both registration rewards and recharge commissions share this
// table so the wallet detail list has a single chronological source.
type AffiliateRewardRecord struct {
	Id                 int     `json:"id"`
	UserId             int     `json:"user_id" gorm:"index;index:idx_aff_reward_user_time,priority:1"`
	CounterpartyUserId int     `json:"counterparty_user_id"`
	Type               string  `json:"type" gorm:"type:varchar(32);index"`
	Role               string  `json:"role" gorm:"type:varchar(16)"`
	Source             string  `json:"source" gorm:"type:varchar(32);index"`
	SourceId           string  `json:"source_id" gorm:"type:varchar(191);index"`
	BaseMoney          float64 `json:"base_money"`
	BaseQuota          int64   `json:"base_quota"`
	Rate               float64 `json:"rate"`
	Quota              int64   `json:"quota"`
	Action             string  `json:"action" gorm:"type:varchar(16);index"`
	OperatorUserId     int     `json:"operator_user_id" gorm:"index"`
	Reason             string  `json:"reason" gorm:"type:varchar(255)"`
	AvailableBefore    int     `json:"available_before"`
	AvailableAfter     int     `json:"available_after"`
	FrozenBefore       int     `json:"frozen_before"`
	FrozenAfter        int     `json:"frozen_after"`
	CreatedAt          int64   `json:"created_at" gorm:"bigint;index;index:idx_aff_reward_user_time,priority:2"`
}

func (AffiliateRewardRecord) TableName() string {
	return "affiliate_reward_records"
}

// GetUserAffiliateRewardRecords returns one user's reward records newest first.
func GetUserAffiliateRewardRecords(userId int, startIdx int, num int) ([]*AffiliateRewardRecord, int64, error) {
	var records []*AffiliateRewardRecord
	var total int64
	if err := DB.Model(&AffiliateRewardRecord{}).Where("user_id = ?", userId).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if err := DB.Where("user_id = ?", userId).Order("id desc").Limit(num).Offset(startIdx).Find(&records).Error; err != nil {
		return nil, 0, err
	}
	return records, total, nil
}

// InvitedUser is the public summary of a user who registered through an
// inviter's referral code. It intentionally excludes email and other private
// account data because it is shown to the inviter.
type InvitedUser struct {
	Id                      int    `json:"id"`
	Username                string `json:"username"`
	DisplayName             string `json:"display_name"`
	CreatedAt               int64  `json:"created_at"`
	AffCommissionEnrolledAt int64  `json:"aff_commission_enrolled_at"`
	AffCommissionEnabled    *bool  `json:"aff_commission_enabled"`
}

// GetUserInvitedUsers returns users invited by inviterId newest first.
func GetUserInvitedUsers(inviterId int, startIdx int, num int) ([]*InvitedUser, int64, error) {
	var invited []*InvitedUser
	var total int64
	if err := DB.Model(&User{}).Where("inviter_id = ?", inviterId).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	err := DB.Model(&User{}).
		Select("id", "username", "display_name", "created_at", "aff_commission_enrolled_at", "aff_commission_enabled").
		Where("inviter_id = ?", inviterId).
		Order("id desc").
		Limit(num).
		Offset(startIdx).
		Scan(&invited).Error
	if err != nil {
		return nil, 0, err
	}
	return invited, total, nil
}

func insertAffiliateRewardRecord(tx *gorm.DB, record *AffiliateRewardRecord) {
	if record == nil || record.Quota <= 0 {
		return
	}
	if record.CreatedAt == 0 {
		record.CreatedAt = common.GetTimestamp()
	}
	if record.Action == "" {
		record.Action = AffiliateRewardActionReward
	}
	if err := tx.Create(record).Error; err != nil {
		common.SysError(common.LogText("failed to record affiliate reward: %s", err.Error()))
	}
}

// recordAffiliateQuotaOperationTx records a balance-changing operation in the
// same transaction as the user balance update.
func recordAffiliateQuotaOperationTx(tx *gorm.DB, userId, operatorUserId int, action string, quota int, reason string, availableBefore, availableAfter, frozenBefore, frozenAfter int) error {
	record := &AffiliateRewardRecord{
		UserId:          userId,
		Type:            "quota_operation",
		Role:            "owner",
		Source:          action,
		SourceId:        fmt.Sprintf("%s:%d:%d", action, userId, time.Now().UnixNano()),
		Quota:           int64(quota),
		Action:          action,
		OperatorUserId:  operatorUserId,
		Reason:          reason,
		AvailableBefore: availableBefore,
		AvailableAfter:  availableAfter,
		FrozenBefore:    frozenBefore,
		FrozenAfter:     frozenAfter,
	}
	if err := tx.Create(record).Error; err != nil {
		common.SysError(common.LogText("failed to record affiliate quota operation: %s", err.Error()))
		return err
	}
	return nil
}

// OperateAffiliateQuota changes the transferable affiliate balance. Frozen
// quota is deliberately excluded from deduction and transfer operations.
func OperateAffiliateQuota(userId, operatorUserId, operatorRole int, action string, quota int, reason string) (*User, error) {
	if userId <= 0 || quota <= 0 || quota > common.MaxWalletQuota {
		return nil, common.NewMessage("Invalid affiliate quota operation")
	}
	switch action {
	case AffiliateRewardActionAdd, AffiliateRewardActionFreeze, AffiliateRewardActionUnfreeze, AffiliateRewardActionDeduct:
	default:
		return nil, common.NewMessage("Invalid affiliate quota operation")
	}
	var updated User
	err := DB.Transaction(func(tx *gorm.DB) error {
		var user User
		if err := lockForUpdate(tx).First(&user, userId).Error; err != nil {
			return err
		}
		if operatorRole != common.RoleRootUser && operatorRole <= user.Role {
			return ErrUserQuotaPermission
		}
		availableBefore, frozenBefore := user.AffQuota, user.AffFrozenQuota
		updates := make(map[string]any, 3)
		switch action {
		case AffiliateRewardActionAdd:
			if user.AffQuota > common.MaxWalletQuota-quota || user.AffHistoryQuota > common.MaxWalletQuota-quota {
				return ErrWalletQuotaLimitExceeded
			}
			user.AffQuota += quota
			user.AffHistoryQuota += quota
			updates["aff_history"] = user.AffHistoryQuota
		case AffiliateRewardActionFreeze:
			if user.AffQuota < quota {
				return common.NewMessage("Transferable affiliate quota is insufficient")
			}
			user.AffQuota -= quota
			user.AffFrozenQuota += quota
		case AffiliateRewardActionUnfreeze:
			if user.AffFrozenQuota < quota {
				return common.NewMessage("Frozen affiliate quota is insufficient")
			}
			user.AffFrozenQuota -= quota
			user.AffQuota += quota
		case AffiliateRewardActionDeduct:
			if user.AffQuota < quota {
				return common.NewMessage("Transferable affiliate quota is insufficient")
			}
			user.AffQuota -= quota
		}
		if user.AffQuota < 0 || user.AffFrozenQuota < 0 || user.AffQuota > common.MaxWalletQuota || user.AffFrozenQuota > common.MaxWalletQuota {
			return ErrWalletQuotaLimitExceeded
		}
		updates["aff_quota"] = user.AffQuota
		updates["aff_frozen_quota"] = user.AffFrozenQuota
		if err := tx.Model(&User{}).Where("id = ?", user.Id).Updates(updates).Error; err != nil {
			return err
		}
		if err := recordAffiliateQuotaOperationTx(tx, user.Id, operatorUserId, action, quota, reason, availableBefore, user.AffQuota, frozenBefore, user.AffFrozenQuota); err != nil {
			return err
		}
		updated = user
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &updated, nil
}

func addUserAffiliateQuotaTx(tx *gorm.DB, userId int, quota int64) error {
	if quota <= 0 {
		return nil
	}
	if quota > common.MaxWalletQuota {
		quota = common.MaxWalletQuota
	}
	result := tx.Model(&User{}).
		Where("id = ? AND aff_quota <= ?", userId, common.MaxWalletQuota-quota).
		Updates(map[string]any{
			"aff_quota":   gorm.Expr("aff_quota + ?", quota),
			"aff_history": gorm.Expr("aff_history + ?", quota),
		})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

func userAffCommissionDisabled(user *User) bool {
	return user != nil && user.AffCommissionEnabled != nil && !*user.AffCommissionEnabled
}

// RecordInviteRewards inserts registration-reward detail rows after the existing
// invite quota credits have been applied.
func RecordInviteRewards(userId, inviterId int) {
	if userId <= 0 || inviterId <= 0 {
		return
	}
	if common.QuotaForInvitee > 0 {
		insertAffiliateRewardRecord(DB, &AffiliateRewardRecord{
			UserId:             userId,
			CounterpartyUserId: inviterId,
			Type:               AffiliateRewardTypeInviteRegister,
			Role:               AffiliateRewardRoleInvitee,
			Source:             AffiliateRewardSourceRegister,
			BaseQuota:          int64(common.QuotaForInvitee),
			Quota:              int64(common.QuotaForInvitee),
		})
	}
	if common.QuotaForInviter > 0 {
		insertAffiliateRewardRecord(DB, &AffiliateRewardRecord{
			UserId:             inviterId,
			CounterpartyUserId: userId,
			Type:               AffiliateRewardTypeInviteRegister,
			Role:               AffiliateRewardRoleInviter,
			Source:             AffiliateRewardSourceRegister,
			BaseQuota:          int64(common.QuotaForInviter),
			Quota:              int64(common.QuotaForInviter),
		})
	}
	if common.SecondLevelInviteRewardEnabled && common.QuotaForSecondLevelInviter > 0 {
		var inviter User
		if DB.Select("id", "inviter_id").First(&inviter, inviterId).Error == nil && inviter.InviterId > 0 {
			quota := int64(common.QuotaForSecondLevelInviter)
			if addUserAffiliateQuotaTx(DB, inviter.InviterId, quota) == nil {
				insertAffiliateRewardRecord(DB, &AffiliateRewardRecord{
					UserId: inviter.InviterId, CounterpartyUserId: userId,
					Type: AffiliateRewardTypeInviteRegister, Role: AffiliateRewardRoleSecondLevelInviter,
					Source: AffiliateRewardSourceRegister, BaseQuota: quota, Quota: quota,
				})
			}
		}
	}
}

// commissionQuotaFromBase converts a commission base into quota units: top-up
// commissions use the order's actual paid Money (via QuotaPerUnit); sources
// without a paid Money (redemption codes, admin quota adjustments) pass their
// credited quota directly.
func commissionQuotaFromBase(baseMoney float64, baseQuota int64) int64 {
	if baseMoney > 0 && common.QuotaPerUnit > 0 {
		quota := decimal.NewFromFloat(baseMoney).
			Mul(decimal.NewFromFloat(common.QuotaPerUnit)).
			Floor()
		if quota.IsPositive() {
			return quota.IntPart()
		}
		return 0
	}
	if baseQuota > 0 {
		return baseQuota
	}
	return 0
}

func commissionAmount(baseQuota int64, rate float64) int64 {
	if baseQuota <= 0 || rate <= 0 || math.IsNaN(rate) || math.IsInf(rate, 0) {
		return 0
	}
	amount := decimal.NewFromInt(baseQuota).
		Mul(decimal.NewFromFloat(rate)).
		Div(decimal.NewFromInt(100)).
		Floor()
	if !amount.IsPositive() {
		return 0
	}
	return amount.IntPart()
}

// ApplyRechargeCommissionTx grants recharge commissions inside the same
// transaction that credited the triggering top-up, redemption or admin
// adjustment. It never fails the caller for missing/disabled users; database
// write errors are returned so the enclosing transaction stays consistent.
func ApplyRechargeCommissionTx(tx *gorm.DB, inviteeId int, source string, sourceId string, baseMoney float64, baseQuota int64) error {
	if inviteeId <= 0 || tx == nil {
		return nil
	}
	quotaSetting := operation_setting.GetQuotaSetting()
	if !quotaSetting.RechargeCommissionEnabled {
		return nil
	}
	inviterRate, inviteeRate := operation_setting.RechargeCommissionRates()
	if inviterRate <= 0 && inviteeRate <= 0 && (!quotaSetting.RechargeCommissionSecondLevelEnabled || quotaSetting.RechargeCommissionSecondLevelRate <= 0) {
		return nil
	}

	var invitee User
	if err := tx.Select("id", "inviter_id", "aff_commission_enrolled_at", "aff_commission_enabled").
		First(&invitee, inviteeId).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil
		}
		return err
	}
	if invitee.AffCommissionEnrolledAt <= 0 || invitee.InviterId <= 0 {
		return nil
	}
	var inviter User
	if err := tx.Select("id", "inviter_id", "aff_commission_enabled").First(&inviter, invitee.InviterId).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil
		}
		return err
	}

	baseCommissionQuota := commissionQuotaFromBase(baseMoney, baseQuota)
	if baseCommissionQuota <= 0 {
		return nil
	}

	if !userAffCommissionDisabled(&inviter) {
		inviterQuota := commissionAmount(baseCommissionQuota, inviterRate)
		if inviterQuota > 0 {
			if err := addUserAffiliateQuotaTx(tx, inviter.Id, inviterQuota); err != nil {
				if err == gorm.ErrRecordNotFound {
					return nil
				}
				return err
			}
			insertAffiliateRewardRecord(tx, &AffiliateRewardRecord{
				UserId:             inviter.Id,
				CounterpartyUserId: invitee.Id,
				Type:               AffiliateRewardTypeRechargeCommission,
				Role:               AffiliateRewardRoleInviter,
				Source:             source,
				SourceId:           sourceId,
				BaseMoney:          baseMoney,
				BaseQuota:          baseCommissionQuota,
				Rate:               inviterRate,
				Quota:              inviterQuota,
			})
		}
	}
	if quotaSetting.RechargeCommissionSecondLevelEnabled && quotaSetting.RechargeCommissionSecondLevelRate > 0 && inviter.InviterId > 0 {
		var secondLevel User
		if err := tx.Select("id", "aff_commission_enabled").First(&secondLevel, inviter.InviterId).Error; err != nil {
			if err != gorm.ErrRecordNotFound {
				return err
			}
		} else if !userAffCommissionDisabled(&secondLevel) {
			quota := commissionAmount(baseCommissionQuota, quotaSetting.RechargeCommissionSecondLevelRate)
			if quota > 0 {
				if err := addUserAffiliateQuotaTx(tx, secondLevel.Id, quota); err != nil {
					if err != gorm.ErrRecordNotFound {
						return err
					}
				} else {
					insertAffiliateRewardRecord(tx, &AffiliateRewardRecord{UserId: secondLevel.Id, CounterpartyUserId: invitee.Id, Type: AffiliateRewardTypeRechargeCommission, Role: AffiliateRewardRoleSecondLevelInviter, Source: source, SourceId: sourceId, BaseMoney: baseMoney, BaseQuota: baseCommissionQuota, Rate: quotaSetting.RechargeCommissionSecondLevelRate, Quota: quota})
				}
			}
		}
	}
	inviteeQuota := commissionAmount(baseCommissionQuota, inviteeRate)
	if inviteeQuota > 0 && !userAffCommissionDisabled(&invitee) {
		if err := addUserAffiliateQuotaTx(tx, invitee.Id, inviteeQuota); err != nil {
			if err == gorm.ErrRecordNotFound {
				return nil
			}
			return err
		}
		insertAffiliateRewardRecord(tx, &AffiliateRewardRecord{
			UserId:             invitee.Id,
			CounterpartyUserId: inviter.Id,
			Type:               AffiliateRewardTypeRechargeCommission,
			Role:               AffiliateRewardRoleInvitee,
			Source:             source,
			SourceId:           sourceId,
			BaseMoney:          baseMoney,
			BaseQuota:          baseCommissionQuota,
			Rate:               inviteeRate,
			Quota:              inviteeQuota,
		})
	}
	return nil
}

// AffiliateCommissionAdminSourceId builds a stable unique source id for a
// manual admin quota adjustment, which has no natural order number.
func AffiliateCommissionAdminSourceId(userId int, now time.Time) string {
	return fmt.Sprintf("admin_adjust:%d:%d", userId, now.UnixNano())
}
