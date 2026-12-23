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

import type { LogOtherData, MediaCacheItem } from '../types'

interface LogMediaEntry {
  key: string
  type: string
  url: string
}

function mediaTypeFromMime(mimeType?: string): string {
  const value = (mimeType ?? '').toLowerCase()
  if (value.startsWith('video/')) return 'video'
  if (value.startsWith('audio/')) return 'audio'
  if (value.startsWith('image/')) return 'image'
  return ''
}

function isVideoUrl(url: string): boolean {
  return /\.(mp4|webm|mov)(\?|$)/i.test(url)
}

function mediaTypeFromItem(item: MediaCacheItem, url: string): string {
  const fromMime = mediaTypeFromMime(item.mime_type)
  if (fromMime) return fromMime
  if (item.type === 'video' || item.type === 'audio' || item.type === 'image') {
    return item.type
  }
  return isVideoUrl(url) ? 'video' : 'image'
}

function logMediaEntries(other: LogOtherData | null): LogMediaEntry[] {
  if (!other) return []
  if (other.media_items?.length) {
    return other.media_items
      .filter(
        (item): item is MediaCacheItem =>
          Boolean(item && item.url && typeof item.url === 'string')
      )
      .map((item, index) => ({
        key: `${item.id}:${index}`,
        type: mediaTypeFromItem(item, item.url),
        url: item.url,
      }))
  }
  return (other.media_urls ?? [])
    .filter((url) => Boolean(url))
    .map((url, index) => ({
      key: `${url}:${index}`,
      type: isVideoUrl(url) ? 'video' : 'image',
      url,
    }))
}

export function LogMediaPreview(props: { other: LogOtherData | null }) {
  const { t } = useTranslation()
  const entries = logMediaEntries(props.other)
  if (entries.length === 0) return null

  return (
    <div className='min-w-0 space-y-2'>
      {entries.map((entry) => {
        if (entry.type === 'video') {
          return (
            <video
              key={entry.key}
              src={entry.url}
              controls
              preload='metadata'
              className='max-h-80 w-full rounded-md bg-black'
            />
          )
        }
        if (entry.type === 'audio') {
          return (
            <audio
              key={entry.key}
              src={entry.url}
              controls
              preload='none'
              className='w-full'
            />
          )
        }
        return (
          <img
            key={entry.key}
            src={entry.url}
            alt={t('Generated media')}
            loading='lazy'
            className='max-h-80 w-full rounded-md object-contain'
          />
        )
      })}
    </div>
  )
}
