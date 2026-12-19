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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import i18next from 'i18next'
import { useCallback } from 'react'
import { toast } from 'sonner'

import { handleServerError } from '@/lib/handle-server-error'
import {
  getServerMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { getAffiliateCode, transferAffiliateQuota } from '../api'
import { generateAffiliateLink } from '../lib'

export function useAffiliate() {
  const queryClient = useQueryClient()
  const codeQuery = useQuery({
    queryKey: ['referral', 'affiliate-code'],
    queryFn: async () => {
      const response = requireServerSuccess(await getAffiliateCode())
      return typeof response.data === 'string' ? response.data : ''
    },
    staleTime: 60_000,
  })
  const affiliateCode = codeQuery.data ?? ''
  const affiliateLink = affiliateCode
    ? generateAffiliateLink(affiliateCode)
    : ''

  const { mutateAsync, isPending } = useMutation({
    mutationFn: async (quota: number) => {
      const response = await transferAffiliateQuota({ quota })
      requireServerSuccess(response)
      return response
    },
  })
  const transferQuota = useCallback(
    async (quota: number): Promise<boolean> => {
      try {
        const response = await mutateAsync(quota)
        toast.success(
          getServerMessage(response) || i18next.t('Transfer successful')
        )
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['referral', 'overview'] }),
          queryClient.invalidateQueries({
            queryKey: ['referral', 'affiliate-code'],
          }),
        ])
        return true
      } catch (error) {
        handleServerError(error, i18next.t('Transfer failed'))
        return false
      }
    },
    [mutateAsync, queryClient]
  )

  return {
    affiliateCode,
    affiliateLink,
    loading: codeQuery.isPending,
    transferring: isPending,
    transferQuota,
    refetch: codeQuery.refetch,
  }
}
