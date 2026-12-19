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
import { requireServerSuccess } from '@/lib/server-error-message'

import { getAffiliateInvitedUsers } from '../api'
import type { InvitedUser } from '../types'

export const INVITED_USERS_PAGE_SIZE = 10

export function useInvitedUsers(page: number) {
  const query = useQuery({
    queryKey: ['referral', 'invited', page],
    queryFn: async () => {
      const response = requireServerSuccess(
        await getAffiliateInvitedUsers(page, INVITED_USERS_PAGE_SIZE)
      )
      const items = (response.data?.items ?? []) as InvitedUser[]
      return { items, total: response.data?.total ?? 0 }
    },
    staleTime: 15_000,
  })
  const totalPages = Math.max(
    1,
    Math.ceil((query.data?.total ?? 0) / INVITED_USERS_PAGE_SIZE)
  )
  return { query, items: query.data?.items ?? [], totalPages }
}
