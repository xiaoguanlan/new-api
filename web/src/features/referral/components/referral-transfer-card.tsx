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
import { Wallet } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import { formatQuota } from '@/lib/format'

interface ReferralTransferCardProps {
  availableQuota: number
  historyQuota: number
  frozenQuota?: number
  invitedCount: number
  loading?: boolean
  complianceConfirmed: boolean
  onTransfer: () => void
  onViewDetails: () => void
}

export function ReferralTransferCard(props: ReferralTransferCardProps) {
  const { t } = useTranslation()
  const hasRewards = props.availableQuota > 0
  const frozenQuota = props.frozenQuota ?? 0

  return (
    <TitledCard
      title={t('Transfer Reward Quota')}
      description={t('Transfer reward quota to your account balance')}
      icon={<Wallet className='size-4' />}
      iconTone='success'
      disableHoverEffect
      action={
        <Button variant='outline' size='sm' onClick={props.onViewDetails}>
          {t('Reward Details')}
        </Button>
      }
    >
      {props.loading ? (
        <div className='space-y-3'>
          <Skeleton className='h-10 w-48' />
          <Skeleton className='h-8 w-32' />
        </div>
      ) : (
        <div className='space-y-4'>
          <div className='grid gap-3 sm:grid-cols-4'>
            <div>
              <div className='text-muted-foreground text-xs'>
                {t('Available Rewards')}
              </div>
              <div className='mt-1 font-mono text-xl font-semibold tabular-nums'>
                {formatQuota(props.availableQuota)}
              </div>
            </div>
            <div>
              <div className='text-muted-foreground text-xs'>
                {t('Frozen Rewards')}
              </div>
              <div className='mt-1 font-mono text-xl font-semibold tabular-nums'>
                {formatQuota(frozenQuota)}
              </div>
            </div>
            <div>
              <div className='text-muted-foreground text-xs'>
                {t('Total Earned')}
              </div>
              <div className='mt-1 font-mono text-xl font-semibold tabular-nums'>
                {formatQuota(props.historyQuota)}
              </div>
            </div>
            <div>
              <div className='text-muted-foreground text-xs'>
                {t('Invited Users')}
              </div>
              <div className='mt-1 font-mono text-xl font-semibold tabular-nums'>
                {props.invitedCount}
              </div>
            </div>
          </div>

          <div className='flex flex-wrap items-center gap-3 border-t pt-3'>
            {hasRewards ? (
              <Button
                onClick={props.onTransfer}
                disabled={!props.complianceConfirmed}
              >
                {t('Transfer to Balance')}
              </Button>
            ) : (
              <span className='text-muted-foreground text-sm'>
                {t('No transferable rewards')}
              </span>
            )}
            {frozenQuota > 0 ? (
              <span className='text-muted-foreground text-xs'>
                {t(
                  'Frozen rewards cannot be transferred until they are unfrozen.'
                )}
              </span>
            ) : null}
            {!props.complianceConfirmed ? (
              <span className='text-muted-foreground text-xs'>
                {t(
                  'Referral reward transfer is disabled until the administrator confirms compliance terms.'
                )}
              </span>
            ) : null}
          </div>
        </div>
      )}
    </TitledCard>
  )
}
