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

import { Button } from '@/components/ui/button'

import { getMeaiccChannels } from '../lib/meaicc-pricing'
import type { PricingModel } from '../types'
import { MeaiccModelPricing } from './meaicc-model-pricing'
import type { ModelPriceCellOptions } from './model-price-cell'

export function MeaiccPriceCell(props: {
  model: PricingModel
  options: ModelPriceCellOptions
  onDetails?: (name: string, group?: string, channel?: string) => void
}) {
  const { t } = useTranslation()
  const [choice, setChoice] = useState('')
  const group = props.options.selectedGroup ?? 'all'
  const channels = getMeaiccChannels(props.model, group)
  const hasOther = props.model.other_channel_groups?.some(
    (value) => value === group || value === 'all'
  )
  const channel =
    channels.find((item) => String(item.channel_id) === choice) ??
    (hasOther && choice === '__other__' ? undefined : channels[0])
  return (
    <div
      className='w-80 max-w-full space-y-2'
      onClick={(event) => event.stopPropagation()}
    >
      <MeaiccModelPricing
        model={props.model}
        group={group}
        channelChoice={choice}
        onChannelChange={setChoice}
        options={{
          ...props.options,
          tokenUnit: props.options.tokenUnit ?? 'M',
          groupRatioMultiplier: props.model.group_ratio?.[group] ?? 1,
        }}
      />
      {props.onDetails && (
        <Button
          type='button'
          size='sm'
          variant='ghost'
          onClick={() =>
            props.onDetails?.(
              props.model.model_name,
              group,
              channel ? String(channel.channel_id) : '__other__'
            )
          }
        >
          {t('Details')}
        </Button>
      )}
    </div>
  )
}
