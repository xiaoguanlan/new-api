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
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getCurrencyDisplay, getCurrencyLabel } from '@/lib/currency'
import { formatQuota, parseQuotaFromDollars } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getAdminAffiliateRecords, operateAffiliateQuota } from '../api'
import type { AffiliateQuotaOperation, User } from '../types'

interface AffiliateQuotaDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  user: User
  onSuccess: () => void
}

export function AffiliateQuotaDialog(props: AffiliateQuotaDialogProps) {
  const { t } = useTranslation()
  const [action, setAction] = useState<AffiliateQuotaOperation>('freeze')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [loading, setLoading] = useState(false)
  const records = useQuery({
    queryKey: ['admin-affiliate-records', props.user.id],
    queryFn: async () =>
      requireServerSuccess(await getAdminAffiliateRecords(props.user.id)).data,
    enabled: props.open,
    staleTime: 0,
  })
  const quota = parseQuotaFromDollars(Number(amount))
  const currentAvailable = props.user.aff_quota ?? 0
  const currentFrozen = props.user.aff_frozen_quota ?? 0
  const totalRewards = props.user.aff_history_quota ?? 0
  const inviterName =
    props.user.inviter_display_name || props.user.inviter_username
  const { meta: currencyMeta } = getCurrencyDisplay()
  const currencyLabel = getCurrencyLabel()
  const tokensOnly = currencyMeta.kind === 'tokens'
  const limit = {
    freeze: currentAvailable,
    unfreeze: currentFrozen,
    add: Number.MAX_SAFE_INTEGER - Math.max(currentAvailable, totalRewards),
    deduct: currentAvailable,
  }[action]
  const valid =
    Number.isSafeInteger(quota) &&
    quota > 0 &&
    quota <= limit &&
    (!tokensOnly || Number.isInteger(Number(amount)))

  const operationLabel = (
    value: AffiliateQuotaOperation | string | undefined
  ) => {
    if (value === 'freeze') return t('Freeze')
    if (value === 'unfreeze') return t('Unfreeze')
    if (value === 'add') return t('Add rewards')
    if (value === 'deduct') return t('Deduct')
    if (value === 'transfer') return t('Transfer')
    return t('Reward')
  }

  const submit = async () => {
    if (!valid || loading || reason.length > 255) return
    setLoading(true)
    try {
      const result = await operateAffiliateQuota(props.user.id, {
        action,
        quota,
        reason,
      })
      if (!result.success) {
        handleServerError(result, t('Failed to operate affiliate quota'))
        return
      }
      toast.success(t('Affiliate quota updated successfully'))
      setAmount('')
      setReason('')
      props.onOpenChange(false)
      props.onSuccess()
    } catch (error) {
      handleServerError(error, t('Failed to operate affiliate quota'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Affiliate quota')}
      description={t('View balances and manage transferable affiliate quota.')}
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button variant='outline' onClick={() => props.onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={submit} disabled={loading || !valid}>
            {loading ? t('Processing...') : t('Confirm')}
          </Button>
        </>
      }
    >
      <div className='grid grid-cols-2 gap-2 text-sm'>
        <div>
          {t('Transferable rewards')}: {formatQuota(currentAvailable)}
        </div>
        <div>
          {t('Frozen rewards')}: {formatQuota(currentFrozen)}
        </div>
        <div>
          {t('Total rewards')}: {formatQuota(totalRewards)}
        </div>
        <div>
          {t('Inviter')}: {inviterName || props.user.inviter_id || '—'}
        </div>
      </div>
      <div className='space-y-2'>
        <Label>{t('Operation')}</Label>
        <div className='flex flex-wrap gap-2'>
          {(['freeze', 'unfreeze', 'add', 'deduct'] as const).map((value) => (
            <Button
              key={value}
              type='button'
              size='sm'
              variant={action === value ? 'default' : 'outline'}
              aria-pressed={action === value}
              onClick={() => setAction(value)}
            >
              {operationLabel(value)}
            </Button>
          ))}
        </div>
      </div>
      <div className='space-y-2'>
        <Label htmlFor='affiliate-amount'>
          {t('Amount')} ({currencyLabel})
        </Label>
        <Input
          id='affiliate-amount'
          type='number'
          min={0}
          step={tokensOnly ? 1 : 0.000001}
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
      </div>
      <div className='space-y-2'>
        <Label htmlFor='affiliate-reason'>{t('Reason')}</Label>
        <Input
          id='affiliate-reason'
          value={reason}
          maxLength={255}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <div className='space-y-2'>
        <Label>{t('Recent records')}</Label>
        <div className='max-h-40 space-y-1 overflow-auto text-xs'>
          {(records.data?.items ?? []).slice(0, 10).map((record) => (
            <div
              key={record.id}
              className='text-muted-foreground flex justify-between gap-2'
            >
              <span>{operationLabel(record.action)}</span>
              <span>
                {formatQuota(record.quota)}
                {record.reason ? ` · ${record.reason}` : ''}
              </span>
            </div>
          ))}
          {records.isError && <span role='alert'>{t('Failed to load')}</span>}
          {records.isSuccess && (records.data?.items?.length ?? 0) === 0 ? (
            <span className='text-muted-foreground'>
              {t('No reward records yet')}
            </span>
          ) : null}
        </div>
      </div>
    </Dialog>
  )
}
