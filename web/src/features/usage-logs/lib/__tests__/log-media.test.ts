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
import { describe, expect, test } from 'vitest'

import {
  hasLogMedia,
  logMediaDownloadUrl,
  logMediaEntries,
} from '../log-media'

describe('log media entries', () => {
  test('uses cached items with their media type over legacy url lists', () => {
    expect(
      hasLogMedia({
        media_items: [
          {
            id: 1,
            type: 'video',
            mime_type: 'video/mp4',
            url: '/api/media/1?access=token',
          },
        ],
        media_urls: ['/api/media/legacy?access=token'],
      })
    ).toBe(true)

    expect(
      logMediaEntries({
        media_items: [
          {
            id: 1,
            type: '',
            mime_type: 'video/mp4',
            url: '/api/media/1?access=token',
          },
        ],
      })
    ).toEqual([
      {
        key: '1:0',
        type: 'video',
        url: '/api/media/1?access=token',
      },
    ])
  })

  test('recognizes media type from media_urls by file extension', () => {
    expect(
      logMediaEntries({
        media_urls: [
          '/api/media/1.mp4?access=token',
          '/api/media/2.wav?access=token',
          '/api/media/3?access=token',
        ],
      }).map((entry) => entry.type)
    ).toEqual(['video', 'audio', 'image'])
  })

  test('reports no media for logs without cached entries', () => {
    expect(hasLogMedia(null)).toBe(false)
    expect(hasLogMedia({ is_task: true })).toBe(false)
    expect(hasLogMedia({ media_urls: [], media_items: [] })).toBe(false)
  })

  test('builds download URLs with the download flag', () => {
    expect(logMediaDownloadUrl('/api/media/1?access=token')).toBe(
      '/api/media/1?access=token&download=1'
    )
    expect(logMediaDownloadUrl('/api/media/1#preview')).toBe(
      '/api/media/1?download=1#preview'
    )
  })
})
