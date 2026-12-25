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
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterAll, describe, expect, test, vi } from 'vitest'

import type { UsageLog } from '../../data/schema'
import type { LogOtherData } from '../../types'
import { useCommonLogsColumns } from '../columns/common-logs-columns'

vi.mock('@lobehub/icons', () => ({}))
vi.hoisted(() => {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
  })
})
afterAll(() => vi.unstubAllGlobals())

function makeLog(other: LogOtherData): UsageLog {
  return {
    id: 1,
    user_id: 1,
    created_at: 1,
    type: 2,
    content: '',
    username: 'user',
    token_name: 'token',
    model_name: 'wan2.5-i2v-preview',
    quota: 0,
    prompt_tokens: 0,
    completion_tokens: 0,
    use_time: 0,
    is_stream: false,
    channel: 1,
    channel_name: '',
    token_id: 1,
    group: 'default',
    ip: '',
    other: JSON.stringify(other),
    request_id: 'req-1',
    upstream_request_id: '',
  }
}

function MediaColumnPreview(props: { other: LogOtherData }) {
  const table = useReactTable({
    data: [makeLog(props.other)],
    columns: useCommonLogsColumns(false, false),
    getCoreRowModel: getCoreRowModel(),
  })
  const cell = table
    .getRowModel()
    .rows[0].getAllCells()
    .find((item) => item.column.id === 'media')
  if (!cell) throw new Error('The log must have a media column')
  return flexRender(cell.column.columnDef.cell, cell.getContext())
}

describe('log media column', () => {
  test('opens the media viewer in a dialog instead of a new tab', () => {
    const { container } = render(
      <MediaColumnPreview
        other={{
          media_items: [
            {
              id: 1,
              type: 'video',
              mime_type: 'video/mp4',
              url: '/api/media/hash.mp4?access=token',
            },
          ],
        }}
      />
    )

    expect(container.querySelector('a[target="_blank"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'View' }))

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Video Preview')).toBeVisible()
    expect(dialog.querySelector('video')).toHaveAttribute(
      'src',
      '/api/media/hash.mp4?access=token'
    )
    expect(
      within(dialog).getByRole('button', { name: 'Download' })
    ).toHaveAttribute('href', '/api/media/hash.mp4?access=token&download=1')
  })
})
