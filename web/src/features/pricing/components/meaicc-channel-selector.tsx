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

import { Combobox } from '@/components/ui/combobox'

import type { PricingChannel } from '../types'

/** Channel selection previews configuration; it does not pin API routing. */
export function MeaiccChannelSelector(props: {
  channels: PricingChannel[]
  value: string
  hasOther?: boolean
  onChange: (value: string) => void
}) {
  const { t } = useTranslation()
  if (props.channels.length === 1 && !props.hasOther) {
    return (
      <p className='self-center text-sm'>
        <span className='text-muted-foreground'>{t('Channel')}: </span>
        <span>{props.channels[0].channel_name}</span>
      </p>
    )
  }
  if (props.channels.length === 0 && !props.hasOther) return null
  return (
    <Combobox
      aria-label={t('Channel')}
      value={props.value}
      options={[
        ...props.channels.map((channel) => ({
          value: String(channel.channel_id),
          label: channel.channel_name,
        })),
        ...(props.hasOther
          ? [{ value: '__other__', label: t('Other providers') }]
          : []),
      ]}
      onValueChange={(value) => {
        if (value) props.onChange(value)
      }}
    />
  )
}
