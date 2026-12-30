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
import { useQuery } from '@tanstack/react-query'

import { getTopupInfo } from '@/features/wallet/api'
import type { TopupInfo } from '@/features/wallet/types'
import { getSelf } from '@/lib/api'
import {
  createServerError,
  requireServerSuccess,
} from '@/lib/server-error-message'

export interface ReferralSelfData {
  id: number
  username: string
  display_name?: string
  quota: number
  aff_code?: string
  aff_count?: number
  aff_quota?: number
  aff_history_quota?: number
  aff_frozen_quota?: number
  aff_commission_enabled?: boolean | null
  aff_commission_enrolled_at?: number
}

export interface ReferralOverview {
  self: ReferralSelfData
  topupInfo: TopupInfo | null
}

export function useReferralOverview() {
  return useQuery({
    queryKey: ['referral', 'overview'],
    queryFn: async (): Promise<ReferralOverview> => {
      const [selfResponse, topupResponse] = await Promise.all([
        requireServerSuccess(await getSelf()),
        getTopupInfo().catch(() => null),
      ])
      if (!selfResponse.success || !selfResponse.data) {
        throw createServerError(selfResponse, 'Failed to load profile')
      }
      return {
        self: selfResponse.data as ReferralSelfData,
        topupInfo: topupResponse?.success ? (topupResponse.data ?? null) : null,
      }
    },
    staleTime: 15_000,
  })
}
