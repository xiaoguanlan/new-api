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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { beforeEach, expect, it, vi } from 'vitest'

import { RewardsDetailDialog } from '@/features/referral/components/dialogs/rewards-detail-dialog'
import { InvitedUsersCard } from '@/features/referral/components/invited-users-card'
import { ReferralInviteCard } from '@/features/referral/components/referral-invite-card'
import { ReferralTransferCard } from '@/features/referral/components/referral-transfer-card'
import en from '@/i18n/locales/en.json'
import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'
import { formatTimestampToDate } from '@/lib/format'

const i18n = createInstance()

beforeEach(async () => {
  await i18n.use(initReactI18next).init({
    lng: 'zh',
    fallbackLng: false,
    nsSeparator: false,
    resources: { en, zh },
    interpolation: { escapeValue: false },
  })
})

it('shows the reward amounts and opens transfer and detail actions', async () => {
  const onTransfer = vi.fn()
  const onViewDetails = vi.fn()
  render(
    <I18nextProvider i18n={i18n}>
      <ReferralTransferCard
        availableQuota={1500000}
        historyQuota={3000000}
        frozenQuota={500000}
        invitedCount={2}
        complianceConfirmed
        onTransfer={onTransfer}
        onViewDetails={onViewDetails}
      />
    </I18nextProvider>
  )
  expect(screen.getByText('可转返利额度')).toBeVisible()
  expect(screen.getByText('冻结返利')).toBeVisible()
  expect(screen.getByText('冻结返利解冻后才能转入账户余额。')).toBeVisible()
  expect(screen.getByText('$3')).toBeVisible()
  expect(screen.getByText('$6')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: '转入余额' }))
  expect(onTransfer).toHaveBeenCalledTimes(1)
  await userEvent.click(screen.getByRole('button', { name: '返佣明细' }))
  expect(onViewDetails).toHaveBeenCalledTimes(1)
})

it('shows manual reward credits with the reason and a positive amount', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValueOnce({
    data: {
      success: true,
      data: {
        total: 1,
        items: [
          {
            id: 1,
            type: 'quota_operation',
            action: 'add',
            role: 'owner',
            quota: 2250000,
            reason: '活动补发',
            created_at: 1797609002,
          },
        ],
      },
    },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nextProvider i18n={i18n}>
        <RewardsDetailDialog open onOpenChange={vi.fn()} />
      </I18nextProvider>
    </QueryClientProvider>
  )
  expect(await screen.findByText('管理员增加返利')).toBeVisible()
  expect(screen.getByText('+$4.5')).toBeVisible()
  expect(screen.getByText(/活动补发/)).toBeVisible()
  get.mockRestore()
})

it('shows the empty transfer state when no reward is available', () => {
  render(
    <I18nextProvider i18n={i18n}>
      <ReferralTransferCard
        availableQuota={0}
        historyQuota={0}
        invitedCount={0}
        complianceConfirmed
        onTransfer={vi.fn()}
        onViewDetails={vi.fn()}
      />
    </I18nextProvider>
  )
  expect(screen.getByText('当前没有可转入额度')).toBeVisible()
  expect(screen.queryByRole('button', { name: '转入余额' })).toBeNull()
})

it('shows commission time window and hides zero-percent rates', () => {
  const start = 1797436800
  const end = 1797696000
  render(
    <I18nextProvider i18n={i18n}>
      <ReferralInviteCard
        affiliateCode='Fp9D'
        affiliateLink='http://localhost/sign-up?aff=Fp9D'
        commission={{
          enabled: true,
          inviter_rate: 3,
          invitee_rate: 0,
          start_time: start,
          end_time: end,
          eligible: true,
          user_switch_off: false,
        }}
      />
    </I18nextProvider>
  )
  expect(screen.getByDisplayValue('Fp9D')).toBeVisible()
  expect(
    screen.getByDisplayValue('http://localhost/sign-up?aff=Fp9D')
  ).toBeVisible()
  expect(
    screen.getByText(
      `活动时间：${formatTimestampToDate(start, 'seconds')} 至 ${formatTimestampToDate(end, 'seconds')}`
    )
  ).toBeVisible()
  expect(
    screen.getByText(
      /一级返利：您直接邀请的好友充值后，您可获得该笔实付金额的 3%/
    )
  ).toBeVisible()
  expect(screen.queryByText(/被邀方/)).toBeNull()
  expect(screen.queryByText(/0%/)).toBeNull()
})

it('shows the invited friend’s configured reward beside the level-one reward', () => {
  render(
    <I18nextProvider i18n={i18n}>
      <ReferralInviteCard
        affiliateCode='Fp9D'
        affiliateLink='http://localhost/sign-up?aff=Fp9D'
        commission={{
          enabled: true,
          inviter_rate: 2,
          invitee_rate: 1,
          start_time: 0,
          end_time: 0,
          eligible: true,
          user_switch_off: false,
        }}
      />
    </I18nextProvider>
  )

  expect(screen.getByText(/一级返利：您直接邀请的好友充值后/)).toBeVisible()
  expect(screen.getByText(/好友可获得实付金额 1% 的返利额度/)).toBeVisible()
})

it('hides commission rate and time when the master switch is off', () => {
  render(
    <I18nextProvider i18n={i18n}>
      <ReferralInviteCard
        affiliateCode='Fp9D'
        affiliateLink='http://localhost/sign-up?aff=Fp9D'
        commission={{
          enabled: false,
          inviter_rate: 3,
          invitee_rate: 1,
          start_time: 1797436800,
          end_time: 1798128000,
          eligible: true,
          user_switch_off: false,
        }}
        registrationRewards={{ inviter_quota: 0, invitee_quota: 0 }}
      />
    </I18nextProvider>
  )
  expect(screen.queryByText(/活动时间/)).toBeNull()
  expect(screen.queryByText(/实付金额/)).toBeNull()
  expect(screen.queryByText(/注册奖励/)).toBeNull()
  expect(screen.getByText('返利额度可随时转入账户余额。')).toBeVisible()
})

it('shows the second-level reward with its configured rate when enabled', () => {
  render(
    <I18nextProvider i18n={i18n}>
      <ReferralInviteCard
        affiliateCode='Fp9D'
        affiliateLink='http://localhost/sign-up?aff=Fp9D'
        commission={{
          enabled: true,
          inviter_rate: 2,
          invitee_rate: 0,
          second_level_enabled: true,
          second_level_rate: 1,
          start_time: 0,
          end_time: 0,
          eligible: true,
          user_switch_off: false,
        }}
      />
    </I18nextProvider>
  )

  expect(screen.getByText(/一级返利：您直接邀请的好友充值后/)).toBeVisible()
  expect(
    screen.getByText(/二级返利：您直接邀请的好友再邀请的新用户充值后/)
  ).toBeVisible()
})

it('shows registration rewards only when configured above zero', () => {
  render(
    <I18nextProvider i18n={i18n}>
      <ReferralInviteCard
        affiliateCode='Fp9D'
        affiliateLink='http://localhost/sign-up?aff=Fp9D'
        commission={{
          enabled: true,
          inviter_rate: 0,
          invitee_rate: 0,
          start_time: 0,
          end_time: 0,
          eligible: false,
          user_switch_off: false,
        }}
        registrationRewards={{ inviter_quota: 200000, invitee_quota: 100000 }}
      />
    </I18nextProvider>
  )
  expect(screen.getByText(/您可获得 \$0\.4 的注册奖励/)).toBeVisible()
  expect(screen.getByText(/可获得 \$0\.2 的注册奖励/)).toBeVisible()
  expect(screen.queryByText(/活动时间/)).toBeNull()
  expect(screen.queryByText(/实付金额/)).toBeNull()
})

it('renders invited users or the empty state from the invited endpoint', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValueOnce({
    data: {
      success: true,
      data: {
        total: 0,
        items: [],
      },
    },
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const { unmount } = render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <InvitedUsersCard />
      </I18nextProvider>
    </QueryClientProvider>
  )
  expect(await screen.findByText('暂无邀请记录')).toBeVisible()
  expect(get).toHaveBeenCalledWith('/api/user/aff/invited?p=1&page_size=10')
  unmount()

  vi.spyOn(api, 'get').mockResolvedValueOnce({
    data: {
      success: true,
      data: {
        total: 1,
        items: [
          {
            id: 2,
            username: 'xiao',
            display_name: 'xiao',
            created_at: 1797609002,
          },
        ],
      },
    },
  })
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <I18nextProvider i18n={i18n}>
        <InvitedUsersCard />
      </I18nextProvider>
    </QueryClientProvider>
  )
  expect(await screen.findByText('xiao')).toBeVisible()
  await waitFor(() => expect(screen.queryByText('暂无邀请记录')).toBeNull())
})
