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
import { ExternalLink } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'

import { logMediaEntries, type LogMediaEntry } from '../lib/log-media'
import type { LogOtherData } from '../types'

function LogMediaLink(props: { url: string }) {
  const { t } = useTranslation()
  return (
    <div className='bg-muted/40 flex min-w-0 items-center gap-1 rounded-md px-2 py-1'>
      <a
        href={props.url}
        target='_blank'
        rel='noopener noreferrer'
        className='text-primary min-w-0 flex-1 truncate font-mono text-[11px] hover:underline'
        title={props.url}
      >
        {props.url}
      </a>
      <CopyButton
        value={props.url}
        size='icon'
        tooltip={t('Copy Link')}
        aria-label={t('Copy Link')}
        className='size-6'
      />
      <Button
        variant='ghost'
        size='icon'
        className='size-6'
        nativeButton={false}
        aria-label={t('Open in new tab')}
        render={
          <a href={props.url} target='_blank' rel='noopener noreferrer' />
        }
      >
        <ExternalLink className='size-3.5' />
      </Button>
    </div>
  )
}

function LogMediaBody(props: { entry: LogMediaEntry }) {
  const { t } = useTranslation()
  if (props.entry.type === 'video') {
    return (
      <video
        src={props.entry.url}
        controls
        preload='metadata'
        playsInline
        className='max-h-80 w-full rounded-md bg-black'
      />
    )
  }
  if (props.entry.type === 'audio') {
    return (
      <audio src={props.entry.url} controls preload='none' className='w-full' />
    )
  }
  return (
    <img
      src={props.entry.url}
      alt={t('Generated media')}
      loading='lazy'
      className='max-h-80 w-full rounded-md object-contain'
    />
  )
}

export function LogMediaPreview(props: { other: LogOtherData | null }) {
  const entries = logMediaEntries(props.other)
  if (entries.length === 0) return null

  return (
    <div className='min-w-0 space-y-2'>
      {entries.map((entry) => (
        <div key={entry.key} className='min-w-0 space-y-1'>
          <LogMediaBody entry={entry} />
          <LogMediaLink url={entry.url} />
        </div>
      ))}
    </div>
  )
}
