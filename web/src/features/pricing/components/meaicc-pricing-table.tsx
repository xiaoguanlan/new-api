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
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table'
import { Badge } from '@/components/ui/badge'
import { Combobox } from '@/components/ui/combobox'
import { useSystemConfigStore } from '@/stores/system-config-store'

import {
  formatTaskUsageUnitPrice,
  type DynamicPriceOptions,
} from '../lib/dynamic-price'
import { getMeaiccResolutionPrices } from '../lib/meaicc-pricing'
import {
  taskPriceLabel,
  taskTierConditions,
  taskUsageUnitLabel,
} from '../lib/task-price-display'
import type { PricingChannel, PricingModel } from '../types'
import { MeaiccReferenceMedia } from './meaicc-reference-media'

export function MeaiccPricingTable(props: {
  model?: PricingModel
  channel: PricingChannel
  options: DynamicPriceOptions
  compact?: boolean
}) {
  const { t, i18n } = useTranslation()
  const [referenceChoice, setReferenceChoice] = useState('0')
  // The shared currency formatter reads this store when called.
  useSystemConfigStore((state) => state.config.currency)
  const rows = useMemo(
    () => getMeaiccResolutionPrices(props.channel, props.model),
    [props.channel, props.model]
  )
  const referenceRow = rows[Number(referenceChoice)] ?? rows[0]
  return (
    <div className='min-w-0 space-y-2'>
      <StaticDataTable
        className='min-w-0 overflow-x-auto'
        containerProps={{
          role: 'region',
          'aria-label': t('Resolution pricing'),
          tabIndex: 0,
        }}
        tableProps={{
          'aria-label': t('Resolution pricing'),
          withContainer: false,
        }}
        tableClassName='min-w-80 text-xs [&_td]:align-top'
        data={rows}
        getRowKey={(row, index) => `${row.resolution.resolution}:${index}`}
        getRowClassName={(row) =>
          row.resolution.enabled
            ? undefined
            : 'bg-muted/30 text-muted-foreground'
        }
        emptyContent={t('Not provided')}
        columns={[
          {
            id: 'resolution',
            header: t('Resolution'),
            cell: (row) => (
              <div className='space-y-1'>
                <span className='font-semibold'>
                  {row.resolution.resolution || '—'}
                </span>
                {!row.resolution.enabled && (
                  <Badge variant='outline'>{t('Disabled')}</Badge>
                )}
              </div>
            ),
          },
          {
            id: 'duration',
            header: t('Supported duration'),
            cell: (row) =>
              row.resolution.duration?.replaceAll(
                /\bseconds?\b|(?<=\d)\s*s\b/gi,
                t('second')
              ) || '—',
          },
          {
            id: 'price',
            header: t('Generation pricing'),
            cellClassName: 'whitespace-normal',
            cell: (row) => {
              const tier = row.tier
              let notice = t('Conditional billing · view details')
              if (!props.channel.billing_expr) {
                notice = t('Price not configured')
              }
              const condition =
                tier &&
                taskTierConditions(
                  {
                    ...tier,
                    conditions: tier.conditions.filter(
                      (item) => item.field !== 'resolution'
                    ),
                  },
                  props.channel.billing_usage_schema,
                  i18n.language,
                  t
                )
              return (
                <div className='min-w-44 space-y-2'>
                  {condition && (
                    <p className='text-muted-foreground'>{condition}</p>
                  )}
                  {tier ? (
                    <div className='space-y-1 font-mono tabular-nums'>
                      <div>
                        <span className='text-muted-foreground font-sans'>
                          {t('Fixed fee')}:{' '}
                        </span>
                        <span className='font-semibold'>
                          {formatTaskUsageUnitPrice(
                            tier.constant,
                            props.options
                          )}
                        </span>{' '}
                        / {t('call')}
                      </div>
                      {Object.entries(tier.unitPrices)
                        .filter(([field, amount]) => {
                          if (amount === 0) return false
                          const kind = {
                            input_images: 'image',
                            input_video_seconds: 'video',
                            input_audio_seconds: 'audio',
                          }[field]
                          if (!kind) return true
                          const rule =
                            row.resolution.reference_media[
                              kind as 'image' | 'video' | 'audio'
                            ]
                          return rule?.enabled !== false && rule?.maxCount !== 0
                        })
                        .map(([field, amount]) => {
                          const definition =
                            props.channel.billing_usage_schema[field]
                          let unit = t('unit')
                          if (definition?.unit === 'second') unit = t('second')
                          if (definition?.unit === 'token') unit = '1M'
                          if (field === 'input_images') unit = t('image')
                          unit = taskUsageUnitLabel(
                            definition,
                            i18n.language,
                            unit
                          )
                          let fallback = field
                          if (field === 'seconds') {
                            fallback = t('Output video unit price')
                          }
                          if (field === 'input_images') {
                            fallback = t('Reference images')
                          }
                          if (field === 'input_video_seconds') {
                            fallback = t('Reference videos')
                          }
                          if (field === 'input_audio_seconds') {
                            fallback = t('Reference audio')
                          }
                          let label = fallback
                          if (
                            ![
                              'seconds',
                              'input_images',
                              'input_video_seconds',
                              'input_audio_seconds',
                            ].includes(field)
                          ) {
                            label = t(
                              taskPriceLabel(
                                definition?.description,
                                fallback,
                                i18n.language
                              )
                            )
                          }
                          return (
                            <div key={field}>
                              <span className='text-muted-foreground font-sans'>
                                {label}:{' '}
                              </span>
                              <span className='font-semibold'>
                                {formatTaskUsageUnitPrice(
                                  amount,
                                  props.options
                                )}
                              </span>{' '}
                              / {unit}
                            </div>
                          )
                        })}
                    </div>
                  ) : (
                    <p className='text-muted-foreground'>{notice}</p>
                  )}
                  {!props.compact && (
                    <MeaiccReferenceMedia
                      rules={row.resolution.reference_media}
                      tier={tier}
                      options={props.options}
                      compact={props.compact}
                    />
                  )}
                  {!props.compact && row.resolution.description && (
                    <p className='text-muted-foreground whitespace-pre-wrap'>
                      {row.resolution.description}
                    </p>
                  )}
                </div>
              )
            },
          },
        ]}
      />
      {props.compact && referenceRow && (
        <div className='bg-muted/20 space-y-2 rounded-lg border p-2.5'>
          {rows.length > 1 && (
            <Combobox
              aria-label={t('Reference media resolution')}
              value={rows[Number(referenceChoice)] ? referenceChoice : '0'}
              options={rows.map((row, index) => ({
                value: String(index),
                label: [
                  row.resolution.resolution,
                  row.tier &&
                    taskTierConditions(
                      {
                        ...row.tier,
                        conditions: row.tier.conditions.filter(
                          (condition) => condition.field !== 'resolution'
                        ),
                      },
                      props.channel.billing_usage_schema,
                      i18n.language,
                      t
                    ),
                  !row.resolution.enabled && t('Disabled'),
                ]
                  .filter(Boolean)
                  .join(' · '),
              }))}
              onValueChange={(value) => {
                if (value) setReferenceChoice(value)
              }}
            />
          )}
          <MeaiccReferenceMedia
            rules={referenceRow.resolution.reference_media}
            tier={referenceRow.tier}
            options={props.options}
            compact
          />
        </div>
      )}
      {rows.some(
        (row) =>
          row.tier &&
          row.tier.constant > 0 &&
          Object.values(row.tier.unitPrices).some((price) => price > 0)
      ) && (
        <p className='text-muted-foreground text-xs'>
          {t('Fixed fee + usage charges')}
        </p>
      )}
      {!props.compact &&
        props.channel.billing_expr &&
        (rows.length === 0 || rows.some((row) => !row.tier)) && (
          <div className='space-y-2'>
            <p className='text-muted-foreground text-xs'>
              {t('Raw expression')}
            </p>
            <code className='bg-muted/30 block max-h-40 overflow-auto rounded-lg border p-3 text-xs break-all whitespace-pre-wrap'>
              {props.channel.billing_expr}
            </code>
          </div>
        )}
    </div>
  )
}
