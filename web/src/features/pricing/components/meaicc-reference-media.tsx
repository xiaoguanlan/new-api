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
import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { ParsedTaskTier } from '../lib/billing-expr'
import {
  formatTaskUsageUnitPrice,
  type DynamicPriceOptions,
} from '../lib/dynamic-price'
import type { ReferenceMediaRules } from '../types'

export function MeaiccReferenceMedia(props: {
  rules: ReferenceMediaRules
  tier?: ParsedTaskTier
  options: DynamicPriceOptions
  compact?: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const fields = [
    {
      kind: 'image',
      field: 'input_images',
      label: t('Reference images'),
      unit: t('image'),
    },
    {
      kind: 'video',
      field: 'input_video_seconds',
      label: t('Reference videos'),
      unit: t('second'),
    },
    {
      kind: 'audio',
      field: 'input_audio_seconds',
      label: t('Reference audio'),
      unit: t('second'),
    },
  ] as const

  return (
    <dl className='text-muted-foreground space-y-1 text-xs'>
      {fields.map((entry) => {
        const rule = props.rules[entry.kind]
        const unsupported = rule?.enabled === false || rule?.maxCount === 0
        const supported = rule?.enabled === true || (rule?.maxCount ?? 0) > 0
        let price = t('Not provided')
        if (unsupported) price = t('Not supported')
        else if (supported) {
          price = t('Price not configured')
          if (props.tier) {
            const amount = props.tier.unitPrices[entry.field] ?? 0
            price =
              amount === 0
                ? t('No additional charge')
                : `${formatTaskUsageUnitPrice(amount, props.options)} / ${entry.unit}`
          }
        }
        const limits: string[] = []
        if (!unsupported && rule) {
          if (rule.maxCount != null) {
            limits.push(
              t('Up to {{max}} files', {
                max: formatNumber(rule.maxCount, locale),
              })
            )
          }
          if (!props.compact) {
            if (rule.maxMB != null) {
              limits.push(
                t('Up to {{size}} MB per file', {
                  size: formatNumber(rule.maxMB, locale),
                })
              )
            }
            if (rule.minSeconds != null) {
              limits.push(
                t('At least {{seconds}}s per file', {
                  seconds: formatNumber(rule.minSeconds, locale),
                })
              )
            }
            if (rule.maxSeconds != null) {
              limits.push(
                t('Up to {{seconds}}s per file', {
                  seconds: formatNumber(rule.maxSeconds, locale),
                })
              )
            }
            if (rule.totalSeconds != null) {
              limits.push(
                t('Up to {{seconds}}s total', {
                  seconds: formatNumber(rule.totalSeconds, locale),
                })
              )
            }
          }
        }
        return (
          <div
            key={entry.kind}
            className='flex flex-wrap items-baseline gap-x-1 break-words'
          >
            <dt>{entry.label}:</dt>
            <dd>
              {price}
              {limits.length > 0 && ` · ${limits.join(' · ')}`}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}
