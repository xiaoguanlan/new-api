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

import type { DynamicPriceOptions } from '../lib/dynamic-price'
import { getMeaiccChannels, withMeaiccChannel } from '../lib/meaicc-pricing'
import type { PricingModel } from '../types'
import { MeaiccChannelSelector } from './meaicc-channel-selector'
import { MeaiccPricingTable } from './meaicc-pricing-table'
import { ModelPriceCell } from './model-price-cell'

export function MeaiccModelPricing(props: {
  model: PricingModel
  group: string
  channelChoice: string
  onChannelChange: (value: string) => void
  options: DynamicPriceOptions
}) {
  const { t } = useTranslation()
  if (props.group === 'all') {
    return (
      <p className='bg-muted/30 rounded-lg border p-3 text-sm'>
        {t('Select a group to view channel prices')}
      </p>
    )
  }
  const channels = getMeaiccChannels(props.model, props.group)
  const hasOther = props.model.other_channel_groups?.some(
    (group) => group === props.group || group === 'all'
  )
  const channel =
    channels.find((item) => String(item.channel_id) === props.channelChoice) ??
    (hasOther && props.channelChoice === '__other__' ? undefined : channels[0])
  let content = (
    <p className='text-muted-foreground text-sm'>
      {t('No available channels in this group')}
    </p>
  )
  if (hasOther) {
    content = (
      <p className='text-muted-foreground text-sm'>
        {t('View other provider pricing in details')}
      </p>
    )
  }
  if (channel && channel.resolutions.length === 0) {
    content = (
      <ModelPriceCell
        model={withMeaiccChannel(props.model, channel, props.group)}
        options={{ ...props.options, selectedGroup: props.group }}
      />
    )
  } else if (channel) {
    content = (
      <MeaiccPricingTable
        key={`${props.group}:${channel.channel_id}`}
        model={props.model}
        channel={channel}
        options={props.options}
        compact
      />
    )
  }
  return (
    <div className='min-w-0 space-y-3'>
      <p className='text-muted-foreground text-xs'>
        {t('Group')}: {props.group}
      </p>
      <MeaiccChannelSelector
        channels={channels}
        value={channel ? String(channel.channel_id) : '__other__'}
        hasOther={hasOther}
        onChange={props.onChannelChange}
      />
      {content}
      {channels.length > 1 && (
        <p className='text-muted-foreground text-xs'>
          {t(
            'Channel selection previews pricing only; API routing is unchanged.'
          )}
        </p>
      )}
    </div>
  )
}
