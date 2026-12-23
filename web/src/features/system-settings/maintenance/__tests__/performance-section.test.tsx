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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { PerformanceSection } from '../performance-section'

function renderSection() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <SettingsPageProvider actionsContainer={null}>
        <PerformanceSection
          defaultValues={{
            'performance_setting.disk_cache_enabled': false,
            'performance_setting.disk_cache_threshold_mb': 10,
            'performance_setting.disk_cache_max_size_mb': 1024,
            'performance_setting.disk_cache_path': '',
            'performance_setting.monitor_enabled': false,
            'performance_setting.monitor_cpu_threshold': 90,
            'performance_setting.monitor_memory_threshold': 90,
            'performance_setting.monitor_disk_threshold': 95,
          }}
        />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/performance/media_cache') {
      return {
        data: {
          success: true,
          data: {
            enabled: true,
            dir: '/data/media-cache',
            item_count: 0,
            total_bytes: 0,
            max_size_bytes: 10 * 1024 ** 3,
            retention_seconds: 24 * 3600,
          },
        },
      }
    }
    return { data: { success: true, data: {} } }
  })
})

test('the local media cache section renders below the performance form', async () => {
  renderSection()

  expect(await screen.findByText('Local media cache')).toBeVisible()
  expect(screen.getByText('Cache directory')).toBeVisible()
  expect(screen.getByText('Max cache size (GB)')).toBeVisible()
  expect(screen.getByText('Retention (hours)')).toBeVisible()
  await waitFor(() => {
    expect(api.get).toHaveBeenCalledWith('/api/performance/media_cache')
  })
})
