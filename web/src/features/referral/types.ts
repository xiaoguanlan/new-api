/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
export interface ApiResponse<T = unknown> {
  success?: boolean
  message?: string
  message_key?: string
  message_params?: Record<string, unknown>
  data?: T
}

export type AffiliateCodeResponse = ApiResponse<string>
export type AffiliateTransferResponse = ApiResponse

export interface AffiliateTransferRequest {
  quota: number
}

export interface ReferralUser {
  id: number
  username: string
  display_name?: string
  quota?: number
  aff_quota?: number
  aff_history_quota?: number
  aff_count?: number
}

export interface AffiliateRewardRecord {
  id: number
  user_id: number
  counterparty_user_id: number
  type: 'invite_register' | 'recharge_commission' | 'quota_operation'
  role: 'inviter' | 'invitee' | 'inviter_l2' | 'owner'
  source: string
  source_id: string
  base_money: number
  base_quota: number
  rate: number
  quota: number
  action?: 'reward' | 'transfer' | 'freeze' | 'unfreeze' | 'add' | 'deduct'
  operator_user_id?: number
  reason?: string
  available_before?: number
  available_after?: number
  frozen_before?: number
  frozen_after?: number
  created_at: number
}

export interface AffiliateRewardsResponse {
  items: AffiliateRewardRecord[]
  total: number
}

export interface InvitedUser {
  id: number
  username: string
  display_name?: string
  created_at: number
  aff_commission_enrolled_at?: number
  aff_commission_enabled?: boolean | null
}

export interface InvitedUsersResponse {
  items: InvitedUser[]
  total: number
}
