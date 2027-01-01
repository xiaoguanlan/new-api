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

import { StaticDataTable } from '@/components/data-table'
import { Badge } from '@/components/ui/badge'
import { formatNumber } from '@/lib/format'
import { toIntlLocale } from '@/i18n/languages'
import type { ReferenceMediaRules } from '../types'

import type { PricingModel } from '../types'

/** Public options stay visible when retired, independently of callable enums. */
export function ModelResolutionList(props: { model: PricingModel }) {
  const { t } = useTranslation()
  const rows = props.model.model_resolutions ?? []
  if (rows.length === 0) return null
  const multipleProviders = new Set(rows.map((row) => row.plugin_key)).size > 1
  return (
    <section aria-label={t('Model list')} className='space-y-3'>
      <h3 className='text-sm font-semibold'>{t('Model list')}</h3>
      <StaticDataTable
        data={rows}
        tableProps={{ 'aria-label': t('Model list') }}
        getRowKey={(row) => `${row.plugin_key}:${row.resolution}`}
        getRowClassName={(row) =>
          row.enabled ? undefined : 'text-muted-foreground bg-muted/20'
        }
        columns={[
          {
            id: 'model',
            header: t('Model'),
            cell: (row) => (
              <div className='space-y-1'>
                <span className='font-mono break-all'>
                  {props.model.model_name}
                </span>
                {multipleProviders && (
                  <div className='text-muted-foreground text-xs'>
                    {row.plugin_name}
                  </div>
                )}
              </div>
            ),
          },
          {
            id: 'resolution',
            header: t('Resolution'),
            cell: (row) => row.resolution || '—',
          },
          ...(rows.some((row) => row.duration || row.plugin_key === 'meaicc')
            ? [
                {
                  id: 'duration',
                  header: t('Supported duration'),
                  cell: (row: (typeof rows)[number]) => row.duration || '—',
                },
              ]
            : []),
          {
            id: 'description',
            header: t('Parameter instructions'),
            cell: (row) => (
              <p className='min-w-40 break-words whitespace-pre-wrap'>
                {row.description || t('Not provided')}
              </p>
            ),
          },
          {
            id: 'status',
            header: t('Status'),
            cell: (row) => (
              <Badge variant={row.enabled ? 'secondary' : 'outline'}>
                {row.enabled ? t('Enabled') : t('Disabled')}
              </Badge>
            ),
          },
          ...(rows.some((row) => row.reference_media) ? [{ id: 'reference_media', header: t('Reference material settings'), cell: (row: (typeof rows)[number]) => <ReferenceMediaSummary rules={row.reference_media ?? {}} /> }] : []),
        ]}
      />
    </section>
  )
}

function ReferenceMediaSummary(props: { rules: ReferenceMediaRules }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const kinds = { image: t('Reference images'), video: t('Reference videos'), audio: t('Reference audio') }
  const labels = { maxCount: t('Maximum material count'), maxMB: t('Maximum file size (MB)'), minSeconds: t('Minimum clip duration (seconds)'), maxSeconds: t('Maximum clip duration (seconds)'), totalSeconds: t('Maximum total duration (seconds)') }
  return <div className='min-w-52 space-y-2 text-xs'>{Object.entries(kinds).map(([kind, label]) => {
    const rule = props.rules[kind as keyof ReferenceMediaRules]
    if (!rule) return null
    return <div key={kind}><p className='font-medium'>{label}: {rule.enabled === false ? t('Disabled') : t('Enabled')}</p>{rule.enabled !== false && <dl>{Object.entries(labels).map(([key, text]) => { const value = rule[key as keyof typeof labels]; return value === undefined ? null : <div key={key} className='flex justify-between gap-3'><dt>{text}</dt><dd>{formatNumber(value, locale)}</dd></div> })}</dl>}</div>
  })}</div>
}
