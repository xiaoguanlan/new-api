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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatQuota, formatTimestampToDate } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getAffiliateRewards } from '../../api'
import type { AffiliateRewardRecord } from '../../types'

interface RewardsDetailDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

function rewardTypeLabel(
  record: AffiliateRewardRecord,
  t: (key: string) => string
) {
  if (record.action === 'add') return t('Rewards added by admin')
  if (record.action === 'freeze') return t('Freeze')
  if (record.action === 'unfreeze') return t('Unfreeze')
  if (record.action === 'deduct') return t('Deduct')
  if (record.action === 'transfer') return t('Transfer')
  if (record.type === 'invite_register') {
    if (record.role === 'inviter_l2') {
      return t('Invite registration reward (second-level inviter)')
    }
    return record.role === 'inviter'
      ? t('Invite registration reward (inviter)')
      : t('Invite registration reward (invitee)')
  }
  if (record.role === 'inviter_l2') {
    return t('Recharge commission (second-level inviter)')
  }
  return record.role === 'inviter'
    ? t('Recharge commission (inviter)')
    : t('Recharge commission (invitee)')
}

function rewardAmountPrefix(record: AffiliateRewardRecord) {
  return record.action === 'deduct' ||
    record.action === 'transfer' ||
    record.action === 'freeze'
    ? '-'
    : '+'
}

export function RewardsDetailDialog(props: RewardsDetailDialogProps) {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const pageSize = 10
  const query = useQuery({
    queryKey: ['affiliate-rewards', page],
    queryFn: async () =>
      requireServerSuccess(await getAffiliateRewards(page, pageSize)),
    enabled: props.open,
    staleTime: 0,
  })
  const items = query.data?.data?.items ?? []
  const total = query.data?.data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Reward Details')}
      description={t('Invitation rewards and recharge commissions')}
      contentClassName='sm:max-w-3xl'
      contentHeight='auto'
    >
      <div className='space-y-3'>
        {(() => {
          if (query.isPending) {
            return (
              <div className='space-y-2'>
                <Skeleton className='h-10 w-full' />
                <Skeleton className='h-10 w-full' />
                <Skeleton className='h-10 w-full' />
              </div>
            )
          }
          if (query.isError) {
            return <p role='alert'>{t('Failed to load')}</p>
          }
          if (items.length === 0) {
            return (
              <p className='text-muted-foreground py-8 text-center text-sm'>
                {t('No reward records yet')}
              </p>
            )
          }
          return (
            <div className='divide-y rounded-md border'>
              {items.map((record) => (
                <div
                  key={record.id}
                  className='flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs'
                >
                  <div className='min-w-0 space-y-0.5'>
                    <div className='font-medium'>
                      {rewardTypeLabel(record, t)}
                    </div>
                    <div className='text-muted-foreground'>
                      {formatTimestampToDate(record.created_at, 'seconds')}
                      {record.rate > 0 ? ` · ${record.rate}%` : ''}
                      {record.base_money > 0 ? ` · ${record.base_money}` : ''}
                      {record.reason ? ` · ${record.reason}` : ''}
                    </div>
                  </div>
                  <div className='font-semibold tabular-nums'>
                    {rewardAmountPrefix(record)}
                    {formatQuota(record.quota)}
                  </div>
                </div>
              ))}
            </div>
          )
        })()}
        {totalPages > 1 && (
          <div className='flex items-center justify-between'>
            <Button
              variant='outline'
              size='sm'
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              {t('Previous')}
            </Button>
            <span className='text-muted-foreground text-xs'>
              {page} / {totalPages}
            </span>
            <Button
              variant='outline'
              size='sm'
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              {t('Next')}
            </Button>
          </div>
        )}
      </div>
    </Dialog>
  )
}
