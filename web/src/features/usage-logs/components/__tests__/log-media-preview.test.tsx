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
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { LogMediaPreview } from '../log-media-preview'

describe('log media preview', () => {
  test('renders cached task media items as buttons without a player', () => {
    const { container } = render(
      <LogMediaPreview
        other={{
          media_items: [
            {
              id: 1,
              type: 'video',
              mime_type: 'video/mp4',
              url: '/api/media/1?access=token',
            },
            {
              id: 2,
              type: 'image',
              mime_type: 'image/png',
              url: 'https://gateway.example/api/media/2?access=token',
            },
          ],
        }}
      />
    )

    expect(container.querySelector('video')).toBeNull()
    expect(container.querySelector('audio')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('a[target="_blank"]')).toBeNull()
    expect(
      screen.getByRole('button', { name: '/api/media/1?access=token' })
    ).toBeVisible()
    expect(
      screen.getByRole('button', {
        name: 'https://gateway.example/api/media/2?access=token',
      })
    ).toBeVisible()
  })

  test('renders generated media URLs from media_urls as buttons', () => {
    render(
      <LogMediaPreview
        other={{
          media_urls: [
            'https://gateway.example/api/media/3?access=token',
            'https://gateway.example/api/media/4?access=token',
          ],
        }}
      />
    )

    expect(
      screen.getByRole('button', {
        name: 'https://gateway.example/api/media/3?access=token',
      })
    ).toBeVisible()
    expect(
      screen.getByRole('button', {
        name: 'https://gateway.example/api/media/4?access=token',
      })
    ).toBeVisible()
    expect(document.querySelector('img')).toBeNull()
    expect(document.querySelector('video')).toBeNull()
  })

  test('renders nothing when no cached media is attached', () => {
    const { container } = render(<LogMediaPreview other={{ is_task: true }} />)
    expect(container.firstChild).toBeNull()
  })

  test('shows the media URL with copy and download controls', () => {
    render(
      <LogMediaPreview
        other={{
          media_items: [
            {
              id: 1,
              type: 'video',
              mime_type: 'video/mp4',
              url: '/api/media/1?access=token',
            },
          ],
        }}
      />
    )

    expect(screen.getByRole('button', { name: 'Copy Link' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Download' })).toHaveAttribute(
      'href',
      '/api/media/1?access=token&download=1'
    )
    expect(screen.getByRole('button', { name: 'Download' })).toHaveAttribute(
      'download'
    )
    expect(screen.queryByRole('button', { name: 'Open in new tab' })).toBeNull()
  })

  test('opens images in a dialog with zoom and download controls', () => {
    render(
      <LogMediaPreview
        other={{
          media_items: [
            {
              id: 1,
              type: 'image',
              mime_type: 'image/png',
              url: '/api/media/1?access=token',
            },
          ],
        }}
      />
    )

    fireEvent.click(
      screen.getByRole('button', { name: '/api/media/1?access=token' })
    )
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Image Preview')).toBeVisible()
    const image = dialog.querySelector('img')
    expect(image).toHaveAttribute('src', '/api/media/1?access=token')
    expect(within(dialog).getByText('100%')).toBeVisible()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Zoom in' }))
    expect(within(dialog).getByText('125%')).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zoom out' }))
    expect(within(dialog).getByText('100%')).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zoom in' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset zoom' }))
    expect(within(dialog).getByText('100%')).toBeVisible()

    const download = within(dialog).getByRole('button', { name: 'Download' })
    expect(download).toHaveAttribute(
      'href',
      '/api/media/1?access=token&download=1'
    )
    expect(download).toHaveAttribute('download')
  })

  test.each([
    { type: 'video', url: '/api/media/video?access=token', tag: 'video' },
    { type: 'audio', url: '/api/media/audio?access=token', tag: 'audio' },
  ])(
    'opens $type media in a dialog with playback controls',
    ({ type, url, tag }) => {
      render(
        <LogMediaPreview
          other={{
            media_items: [
              {
                id: 1,
                type,
                mime_type: `${type}/mp4`,
                url,
              },
            ],
          }}
        />
      )

      fireEvent.click(screen.getByRole('button', { name: url }))
      const dialog = screen.getByRole('dialog')
      const player = dialog.querySelector(tag)
      expect(player).not.toBeNull()
      expect(player).toHaveAttribute('src', url)
      expect(player).toHaveAttribute('controls')
      expect(
        within(dialog).queryByRole('button', { name: 'Zoom in' })
      ).toBeNull()
    }
  )
})
