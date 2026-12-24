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
import type { LogOtherData, MediaCacheItem } from '../types'

export interface LogMediaEntry {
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

function isAudioUrl(url: string): boolean {
  return /\.(mp3|wav|ogg|m4a)(\?|$)/i.test(url)
}

function mediaTypeFromItem(item: MediaCacheItem, url: string): string {
  const fromMime = mediaTypeFromMime(item.mime_type)
  if (fromMime) return fromMime
  if (item.type === 'video' || item.type === 'audio' || item.type === 'image') {
    return item.type
  }
  if (isVideoUrl(url)) return 'video'
  if (isAudioUrl(url)) return 'audio'
  return 'image'
}

export function hasLogMedia(other: LogOtherData | null): boolean {
  if (!other) return false
  if (other.media_items?.some((item) => Boolean(item?.url))) return true
  return (other.media_urls ?? []).some((url) => Boolean(url))
}

function mediaTypeFromUrl(url: string): string {
  if (isVideoUrl(url)) return 'video'
  if (isAudioUrl(url)) return 'audio'
  return 'image'
}

export function logMediaDownloadUrl(url: string): string {
  if (!url) return url
  const hashIndex = url.indexOf('#')
  const base = hashIndex >= 0 ? url.slice(0, hashIndex) : url
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : ''
  const separator = base.includes('?') ? '&' : '?'
  return `${base}${separator}download=1${hash}`
}

export function logMediaEntries(other: LogOtherData | null): LogMediaEntry[] {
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
      type: mediaTypeFromUrl(url),
      url,
    }))
}
