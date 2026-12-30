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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import {
  CardStaggerContainer,
  CardStaggerItem,
} from '@/components/page-transition'
import { Skeleton } from '@/components/ui/skeleton'

import { RewardsDetailDialog } from './components/dialogs/rewards-detail-dialog'
import { TransferDialog } from './components/dialogs/transfer-dialog'
import { InvitedUsersCard } from './components/invited-users-card'
import { ReferralInviteCard } from './components/referral-invite-card'
import { ReferralTransferCard } from './components/referral-transfer-card'
import { useAffiliate } from './hooks/use-affiliate'
import { useReferralOverview } from './hooks/use-referral-overview'

export function Referral() {
  const { t } = useTranslation()
  const overview = useReferralOverview()
  const {
    affiliateCode,
    affiliateLink,
    loading: affiliateLoading,
    transferQuota,
    transferring,
  } = useAffiliate()
  const [transferDialogOpen, setTransferDialogOpen] = useState(false)
  const [rewardsDialogOpen, setRewardsDialogOpen] = useState(false)

  const self = overview.data?.self
  const commission = overview.data?.topupInfo?.recharge_commission ?? null
  const complianceConfirmed =
    overview.data?.topupInfo?.payment_compliance_confirmed !== false

  let content = null
  if (overview.isPending) {
    content = (
      <div role='status' aria-label={t('Loading...')} className='space-y-4'>
        <Skeleton className='h-56 w-full' />
        <Skeleton className='h-32 w-full' />
        <Skeleton className='h-40 w-full' />
      </div>
    )
  } else if (overview.isError || !self) {
    content = (
      <ErrorState
        title={t('Failed to load profile')}
        onRetry={() => void overview.refetch()}
      />
    )
  } else {
    content = (
      <div className='mx-auto flex w-full max-w-4xl flex-col gap-4 sm:gap-5'>
        <CardStaggerContainer className='flex flex-col gap-4 sm:gap-5'>
          <CardStaggerItem>
            <ReferralInviteCard
              affiliateCode={affiliateCode}
              affiliateLink={affiliateLink}
              loading={affiliateLoading}
              commission={commission}
              registrationRewards={
                overview.data?.topupInfo?.invite_registration_rewards ?? null
              }
            />
          </CardStaggerItem>
          <CardStaggerItem>
            <ReferralTransferCard
              availableQuota={self.aff_quota ?? 0}
              historyQuota={self.aff_history_quota ?? 0}
              frozenQuota={self.aff_frozen_quota ?? 0}
              invitedCount={self.aff_count ?? 0}
              complianceConfirmed={complianceConfirmed}
              onTransfer={() => setTransferDialogOpen(true)}
              onViewDetails={() => setRewardsDialogOpen(true)}
            />
          </CardStaggerItem>
          <CardStaggerItem>
            <InvitedUsersCard />
          </CardStaggerItem>
        </CardStaggerContainer>
      </div>
    )
  }

  const handleTransfer = async (amount: number) => {
    const success = await transferQuota(amount)
    if (success) {
      await overview.refetch()
    }
    return success
  }

  return (
    <>
      <SectionPageLayout>
        <SectionPageLayout.Title>
          {t('Referral Rewards')}
        </SectionPageLayout.Title>
        <SectionPageLayout.Content>{content}</SectionPageLayout.Content>
      </SectionPageLayout>

      <TransferDialog
        open={transferDialogOpen}
        onOpenChange={setTransferDialogOpen}
        onConfirm={handleTransfer}
        availableQuota={self?.aff_quota ?? 0}
        transferring={transferring}
      />

      <RewardsDetailDialog
        open={rewardsDialogOpen}
        onOpenChange={setRewardsDialogOpen}
      />
    </>
  )
}
