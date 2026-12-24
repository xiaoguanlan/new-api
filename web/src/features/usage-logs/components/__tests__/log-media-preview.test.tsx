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
import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { LogMediaPreview } from '../log-media-preview'

describe('log media preview', () => {
  test('renders cached task media items as links without a player', () => {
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
    expect(
      screen.getByRole('link', { name: '/api/media/1?access=token' })
    ).toHaveAttribute('href', '/api/media/1?access=token')
    expect(
      screen.getByRole('link', {
        name: 'https://gateway.example/api/media/2?access=token',
      })
    ).toHaveAttribute('href', 'https://gateway.example/api/media/2?access=token')
  })

  test('renders generated media URLs from media_urls as links', () => {
    const { container } = render(
      <LogMediaPreview
        other={{
          media_urls: [
            'https://gateway.example/api/media/3?access=token',
            'https://gateway.example/api/media/4?access=token',
          ],
        }}
      />
    )

    expect(screen.getAllByRole('link')).toHaveLength(2)
    expect(container.querySelectorAll('img')).toHaveLength(0)
    expect(container.querySelector('video')).toBeNull()
  })

  test('renders nothing when no cached media is attached', () => {
    const { container } = render(<LogMediaPreview other={{ is_task: true }} />)
    expect(container.firstChild).toBeNull()
  })

  test('shows the media link with copy and open controls', () => {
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

    const link = screen.getByRole('link', { name: '/api/media/1?access=token' })
    expect(link.getAttribute('href')).toBe('/api/media/1?access=token')
    expect(link).toHaveAttribute('target', '_blank')
    expect(screen.getByRole('button', { name: 'Copy Link' })).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Download' })
    ).toHaveAttribute('href', '/api/media/1?access=token&download=1')
    expect(screen.getByRole('button', { name: 'Download' })).toHaveAttribute(
      'download'
    )
    expect(
      screen.getByRole('button', { name: 'Open in new tab' })
    ).toHaveAttribute('href', '/api/media/1?access=token')
  })
})
