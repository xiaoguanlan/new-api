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
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import type { PricingCurrency } from '@/features/model-pricing/currency'
import {
  combineBillingExpr,
  splitBillingExprAndRequestRules,
} from '@/features/pricing/lib/billing-expr'
import {
  createDefaultTaskVisualConfig,
  generateTaskExprFromConfig,
} from '@/features/pricing/lib/task-expr'
import type {
  PricingChannel,
  ReferenceMediaRules,
  ResolutionReferenceMedia,
} from '@/features/pricing/types'
import { SettingsScalarField } from '@/features/task-plugins/components/settings-scalar-field'

import { TaskUsagePricingEditor } from './task-usage-pricing-editor'

type Props = {
  channels: PricingChannel[]
  expressions: Record<string, string>
  media: Record<string, ResolutionReferenceMedia>
  onExpressionChange: (scope: string, value: string | undefined) => void
  onMediaChange: (scope: string, value: ResolutionReferenceMedia) => void
  inheritedExpression: string
  currency: PricingCurrency
  children: ReactNode
}

export function MeaiccChannelPricingEditor(props: Props) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState('')
  const [editingResolution, setEditingResolution] = useState<string | null>(
    null
  )
  const [reloadToken, setReloadToken] = useState(0)
  if (!props.channels.length) return props.children
  const channel = props.channels.find(
    (item) => String(item.channel_id) === selected
  )
  const scope = `${selected}::meaicc`
  const separate = Object.hasOwn(props.expressions, scope)
  const expression = props.expressions[scope] ?? props.inheritedExpression
  const schema = channel?.billing_usage_schema ?? {}
  const fallback = generateTaskExprFromConfig(
    createDefaultTaskVisualConfig(schema),
    schema
  )
  const split = splitBillingExprAndRequestRules(expression || fallback)
  const resolution = channel?.resolutions?.find(
    (item) => item.resolution === editingResolution
  )
  const media = props.media[scope] ?? {}

  return (
    <div className='space-y-3'>
      <Combobox
        aria-label={t('Channel')}
        options={[
          { value: '', label: t('Global default') },
          ...props.channels.map((item) => ({
            value: String(item.channel_id),
            label: `${item.channel_name}${item.stale ? ` (${t('Unavailable')})` : ''}`,
          })),
        ]}
        value={selected}
        onValueChange={(value) => {
          setSelected(value ?? '')
          setEditingResolution(null)
        }}
      />
      {!channel && props.children}
      {channel?.stale && (
        <Alert>
          <AlertDescription>
            {t('This channel is unavailable for this model.')}
          </AlertDescription>
          <Button
            type='button'
            variant='outline'
            onClick={() => {
              props.onExpressionChange(scope, undefined)
              props.onMediaChange(scope, {})
            }}
          >
            {t('Remove saved price')}
          </Button>
        </Alert>
      )}
      {channel && !channel.stale && (
        <>
          <div className='flex items-center justify-between gap-2'>
            <p className='text-muted-foreground text-xs'>
              {separate
                ? t('Channel pricing')
                : t(
                    'Using inherited pricing. Editing creates a channel override.'
                  )}
            </p>
            {separate && (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                onClick={() => {
                  props.onExpressionChange(scope, undefined)
                  setReloadToken((current) => current + 1)
                }}
              >
                {t('Use inherited pricing')}
              </Button>
            )}
          </div>
          <TaskUsagePricingEditor
            outputVideoBilling
            key={`${scope}:${reloadToken}`}
            currency={props.currency}
            billingExpr={split.billingExpr}
            requestRuleExpr={split.requestRuleExpr}
            usageSchema={schema}
            onBillingExprChange={(value) =>
              props.onExpressionChange(
                scope,
                combineBillingExpr(value, split.requestRuleExpr)
              )
            }
            onRequestRuleExprChange={(value) =>
              props.onExpressionChange(
                scope,
                combineBillingExpr(split.billingExpr, value)
              )
            }
            renderRowAction={(row) => (
              <Button
                type='button'
                variant='outline'
                size='sm'
                aria-label={`${t('Reference material settings')}: ${row.combination.resolution}`}
                onClick={() => setEditingResolution(row.combination.resolution)}
              >
                {t('Reference material settings')}
              </Button>
            )}
          />
          <Dialog
            open={editingResolution !== null}
            onOpenChange={(open) => {
              if (!open) setEditingResolution(null)
            }}
            title={`${t('Reference material settings')} · ${editingResolution ?? ''}`}
            description={t(
              'Leave fields empty to inherit. Changes apply when model pricing is saved.'
            )}
            footer={
              <>
                <Button
                  type='button'
                  variant='outline'
                  onClick={() => {
                    if (!editingResolution) return
                    const next = { ...media }
                    delete next[editingResolution]
                    props.onMediaChange(scope, next)
                  }}
                >
                  {t('Restore defaults')}
                </Button>
                <Button
                  type='button'
                  onClick={() => setEditingResolution(null)}
                >
                  {t('Done')}
                </Button>
              </>
            }
          >
            {editingResolution && channel.reference_media_schema && (
              <SettingsScalarField
                name='reference_media'
                field={channel.reference_media_schema}
                value={media[editingResolution]}
                inherited={resolution?.reference_media}
                onChange={(value) =>
                  props.onMediaChange(scope, {
                    ...media,
                    [editingResolution]: value as ReferenceMediaRules,
                  })
                }
              />
            )}
          </Dialog>
        </>
      )}
    </div>
  )
}
