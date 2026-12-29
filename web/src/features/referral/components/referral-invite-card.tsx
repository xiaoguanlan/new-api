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
import { Share2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import type {
  InviteRegistrationRewardInfo,
  RechargeCommissionInfo,
} from '@/features/wallet/types'
import { formatQuota, formatTimestampToDate } from '@/lib/format'

interface ReferralInviteCardProps {
  affiliateCode: string
  affiliateLink: string
  loading?: boolean
  commission?: RechargeCommissionInfo | null
  registrationRewards?: InviteRegistrationRewardInfo | null
}

export function ReferralInviteCard(props: ReferralInviteCardProps) {
  const { t } = useTranslation()
  const commission = props.commission
  const commissionActive = commission?.enabled === true
  const inviterRate = commissionActive ? (commission?.inviter_rate ?? 0) : 0
  const inviteeRate = commissionActive ? (commission?.invitee_rate ?? 0) : 0
  const secondLevelRate =
    commissionActive && commission?.second_level_enabled
      ? (commission?.second_level_rate ?? 0)
      : 0
  const inviterRegistrationQuota = props.registrationRewards?.inviter_quota ?? 0
  const inviteeRegistrationQuota = props.registrationRewards?.invitee_quota ?? 0
  const secondLevelRegistrationQuota =
    props.registrationRewards?.second_level_inviter_quota ?? 0
  const windowStart = commission?.start_time
    ? formatTimestampToDate(commission.start_time, 'seconds')
    : ''
  const windowEnd = commission?.end_time
    ? formatTimestampToDate(commission.end_time, 'seconds')
    : ''
  let eventPeriodText = ''
  if (windowStart && windowEnd) {
    eventPeriodText = t('Event period: {{start}} to {{end}}', {
      start: windowStart,
      end: windowEnd,
    })
  } else if (windowStart) {
    eventPeriodText = t('Event period starts at {{start}}', {
      start: windowStart,
    })
  } else if (windowEnd) {
    eventPeriodText = t('Event period ends at {{end}}', { end: windowEnd })
  } else if (commissionActive) {
    eventPeriodText = t('Event period: No limit')
  }
  const showEventPeriod = Boolean(
    commissionActive && (inviterRate > 0 || inviteeRate > 0) && eventPeriodText
  )

  return (
    <TitledCard
      title={t('Referral Rewards')}
      description={t(
        'Invite new users to register and transfer reward quota to your account balance'
      )}
      icon={<Share2 className='size-4' />}
      iconTone='chart-3'
      disableHoverEffect
    >
      {props.loading ? (
        <div className='space-y-4'>
          <div className='grid gap-0 overflow-hidden rounded-lg border sm:grid-cols-2'>
            <div className='space-y-1.5 border-b p-3 sm:border-r sm:border-b-0'>
              <Skeleton className='h-4 w-20' />
              <Skeleton className='h-8 w-full' />
            </div>
            <div className='space-y-1.5 p-3'>
              <Skeleton className='h-4 w-20' />
              <Skeleton className='h-8 w-full' />
            </div>
          </div>
          <Skeleton className='h-24 w-full' />
        </div>
      ) : (
        <div className='space-y-4'>
          <div className='grid gap-0 overflow-hidden rounded-lg border sm:grid-cols-2'>
            <div className='space-y-1.5 border-b p-3 sm:border-r sm:border-b-0'>
              <Label htmlFor='referral-code'>{t('My Invite Code')}</Label>
              <div className='flex gap-2'>
                <Input
                  id='referral-code'
                  readOnly
                  value={props.affiliateCode}
                  className='font-mono'
                  onFocus={(event) => event.currentTarget.select()}
                />
                <CopyButton
                  value={props.affiliateCode}
                  variant='outline'
                  size='default'
                  className='h-8 shrink-0'
                  tooltip={t('Copy invite code')}
                >
                  {t('Copy invite code')}
                </CopyButton>
              </div>
            </div>

            <div className='space-y-1.5 p-3'>
              <Label htmlFor='referral-link'>{t('Invite Link')}</Label>
              <div className='flex gap-2'>
                <Input
                  id='referral-link'
                  readOnly
                  value={props.affiliateLink}
                  className='font-mono text-xs'
                  onFocus={(event) => event.currentTarget.select()}
                />
                <CopyButton
                  value={props.affiliateLink}
                  variant='outline'
                  size='default'
                  className='h-8 shrink-0'
                  tooltip={t('Copy Link')}
                >
                  {t('Copy Link')}
                </CopyButton>
              </div>
            </div>
          </div>

          <div className='border-destructive/25 bg-destructive/5 space-y-2 rounded-lg border p-3 text-xs'>
            <div className='text-destructive font-medium'>
              {t('Instructions')}
            </div>
            <ol className='text-destructive/90 list-decimal space-y-1 pl-4'>
              <li>
                {t(
                  'Share your invite code or link to invite new users to register.'
                )}
              </li>
              {inviterRegistrationQuota > 0 ? (
                <li>
                  {t(
                    'When an invited user registers, you can receive {{quota}} as a registration reward.',
                    { quota: formatQuota(inviterRegistrationQuota) }
                  )}
                </li>
              ) : null}
              {inviteeRegistrationQuota > 0 ? (
                <li>
                  {t(
                    'When an invited user registers, they can receive {{quota}} as a registration reward.',
                    { quota: formatQuota(inviteeRegistrationQuota) }
                  )}
                </li>
              ) : null}
              {secondLevelRegistrationQuota > 0 ? (
                <li>
                  {t(
                    'Your inviter may receive {{quota}} when a user you invite registers.',
                    { quota: formatQuota(secondLevelRegistrationQuota) }
                  )}
                </li>
              ) : null}
              {inviterRate > 0 || inviteeRate > 0 ? (
                <li>
                  {inviterRate > 0 ? (
                    <>
                      {t(
                        'Level 1 reward {{rate}}%: When a friend you invited directly tops up, you receive {{rate}}% of the amount they paid as reward quota.',
                        { rate: inviterRate }
                      )}{' '}
                    </>
                  ) : null}
                  {inviteeRate > 0
                    ? t(
                        'The invited friend also receives {{rate}}% of the amount they paid as reward quota.',
                        { rate: inviteeRate }
                      )
                    : null}
                </li>
              ) : null}
              {secondLevelRate > 0 ? (
                <li>
                  {t(
                    'Level 2 reward {{rate}}%: When a user invited by your friend tops up, you receive {{rate}}% of the amount they paid as reward quota.',
                    { rate: secondLevelRate }
                  )}
                </li>
              ) : null}
              <li>
                {t(
                  'Reward quota can be transferred to your account balance at any time.'
                )}
              </li>
              {showEventPeriod ? <li>{eventPeriodText}</li> : null}
              {commissionActive && commission?.user_switch_off ? (
                <li>{t('Your commission switch is turned off')}</li>
              ) : null}
            </ol>
          </div>
        </div>
      )}
    </TitledCard>
  )
}
