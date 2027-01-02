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
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import en from '@/i18n/locales/en.json'
import fr from '@/i18n/locales/fr.json'
import ja from '@/i18n/locales/ja.json'
import ru from '@/i18n/locales/ru.json'
import viLocale from '@/i18n/locales/vi.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { MeaiccCatalogControls } from '../components/meaicc-catalog-controls'
import { MeaiccPriceCell } from '../components/meaicc-price-cell'
import { MeaiccReferenceMedia } from '../components/meaicc-reference-media'
import { ModelCard } from '../components/model-card'
import { ModelDetailsContent } from '../components/model-details'
import { filterByGroup } from '../lib/filters'
import {
  filterMeaiccModels,
  getMeaiccResolutionPrices,
} from '../lib/meaicc-pricing'
import type { PricingChannel, PricingModel } from '../types'

vi.mock('../components/model-details-performance', () => ({
  ModelDetailsPerformance: () => null,
}))
vi.mock('../components/model-details-api', () => ({
  ModelDetailsApi: () => null,
}))
const viewport = vi.hoisted(() => ({ mobile: false }))
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => viewport.mobile }))

function channel(id: number, group: string): PricingChannel {
  return {
    channel_id: id,
    channel_name: `Channel ${id}`,
    enable_groups: [group],
    billing_mode: 'tiered_expr',
    billing_expr:
      'tier("base", 2 + u("seconds") * 0.1 + u("input_video_seconds") * 0.02)',
    billing_usage_schema: {
      resolution: { enum: ['720p'] },
      seconds: { type: 'number', unit: 'second' },
      input_images: { type: 'number', unit: 'count' },
      input_video_seconds: { type: 'number', unit: 'second' },
      input_audio_seconds: { type: 'number', unit: 'second' },
    },
    resolutions: [
      {
        resolution: '720p',
        duration: '4–30s',
        enabled: true,
        reference_media: {
          image: { enabled: true, maxCount: 3, maxMB: 10 },
          video: {
            enabled: true,
            maxCount: 2,
            maxSeconds: 15,
            totalSeconds: 20,
          },
          audio: { enabled: false },
        },
      },
    ],
  }
}

function model(): PricingModel & { channel_pricing: PricingChannel[] } {
  return {
    id: 1,
    model_name: 'meaicc-video',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['default', 'premium', 'empty'],
    group_ratio: { default: 1, premium: 0.5, empty: 1 },
    has_channel_pricing: true,
    channel_pricing: [channel(1, 'default'), channel(2, 'premium')],
  }
}

beforeAll(() => {
  for (const [language, resource] of Object.entries({
    en,
    zhCN: zh,
    zhTW,
    fr,
    ru,
    ja,
    vi: viLocale,
  })) {
    i18next.addResourceBundle(
      language,
      'translation',
      resource.translation,
      true,
      true
    )
  }
})

beforeEach(() => {
  useSystemConfigStore.getState().setConfig({
    currency: { ...DEFAULT_CURRENCY_CONFIG, quotaDisplayType: 'USD' },
  })
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: {} } })
})

afterEach(async () => {
  viewport.mobile = false
  await i18next.changeLanguage('en')
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
})

describe('Meaicc marketplace pricing', () => {
  it('keeps group selection visible and allows keyboard expansion of mobile filters', async () => {
    viewport.mobile = true
    const user = userEvent.setup()
    render(
      <MeaiccCatalogControls
        models={[model()]}
        groups={['default']}
        groupRatio={{ default: 1 }}
        group='default'
        onGroupChange={vi.fn()}
        facets={{ modality: 'all', resolution: 'all', reference: 'all' }}
        onFacetsChange={vi.fn()}
      />
    )
    expect(
      screen.getByRole('combobox', { name: 'Pricing group' })
    ).toBeVisible()
    expect(
      screen.queryByRole('combobox', { name: 'Output modality' })
    ).not.toBeInTheDocument()
    const trigger = screen.getByRole('button', { name: 'Filter' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    trigger.focus()
    await user.keyboard('{Enter}')
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(
      screen.getByRole('combobox', { name: 'Output modality' })
    ).toBeVisible()
  })
  it('shows the selected group channel with fixed, output and reference prices multiplied once', () => {
    render(
      <ModelCard model={model()} selectedGroup='premium' onClick={vi.fn()} />
    )
    const table = screen.getByRole('table', { name: 'Resolution pricing' })
    expect(screen.getByText('Channel 2')).toBeVisible()
    expect(screen.queryByText('Channel 1')).not.toBeInTheDocument()
    expect(within(table).getByText('720p')).toBeVisible()
    expect(within(table).getByText('$1')).toBeVisible()
    expect(within(table).getByText('$0.05')).toBeVisible()
    expect(within(table).getByText('$0.01')).toBeVisible()
    expect(screen.getByText(/^No additional charge/)).toBeVisible()
    expect(screen.getByText('Not supported')).toBeVisible()
  })

  it('inherits the list group in details instead of resetting to the first group', () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <ModelDetailsContent
          model={model()}
          selectedGroup='premium'
          groupRatio={{ default: 1, premium: 0.5 }}
          usableGroup={{
            default: { desc: 'Default', ratio: 1 },
            premium: { desc: 'Premium', ratio: 0.5 },
          }}
          endpointMap={{}}
          autoGroups={[]}
          priceRate={1}
          usdExchangeRate={1}
          tokenUnit='M'
        />
      </QueryClientProvider>
    )
    expect(screen.getByRole('combobox', { name: 'Group' })).toHaveValue(
      'Premium'
    )
    expect(screen.getByText('Channel 2', { exact: false })).toBeVisible()
    client.clear()
  })

  it('replaces the channel price and clears stale content when the group changes', () => {
    const data = model()
    const { rerender } = render(
      <ModelCard model={data} selectedGroup='default' onClick={vi.fn()} />
    )
    expect(screen.getByText('Channel 1')).toBeVisible()
    rerender(<ModelCard model={data} selectedGroup='empty' onClick={vi.fn()} />)
    expect(screen.queryByText('Channel 1')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('table', { name: 'Resolution pricing' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText('No available channels in this group')
    ).toBeVisible()
  })

  it('switches channels using the keyboard and opens details with the same group and channel', async () => {
    const user = userEvent.setup()
    const data = model()
    data.channel_pricing?.push({
      ...channel(3, 'default'),
      billing_expr: 'tier("base", 7)',
    })
    const onClick = vi.fn()
    render(<ModelCard model={data} selectedGroup='default' onClick={onClick} />)
    const picker = screen.getByRole('combobox', { name: 'Channel' })
    await user.click(picker)
    expect(picker).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard('{ArrowDown}{Enter}')
    expect(
      screen.getByRole('table', { name: 'Resolution pricing' })
    ).toHaveTextContent('$7')
    await user.click(screen.getByRole('button', { name: 'Details' }))
    expect(onClick).toHaveBeenCalledWith('meaicc-video', 'default', '3')
  })

  it('keeps table-view prices and the details context aligned with the chosen channel', async () => {
    const user = userEvent.setup()
    const onDetails = vi.fn()
    render(
      <MeaiccPriceCell
        model={model()}
        options={{ selectedGroup: 'premium' }}
        onDetails={onDetails}
      />
    )
    expect(screen.getByRole('table')).toHaveTextContent('$1 / call')
    await user.click(screen.getByRole('button', { name: 'Details' }))
    expect(onDetails).toHaveBeenCalledWith('meaicc-video', 'premium', '2')
  })

  it('shows overview guidance instead of mixing prices from different groups', () => {
    render(<ModelCard model={model()} selectedGroup='all' onClick={vi.fn()} />)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(
      screen.getByText('Select a group to view channel prices')
    ).toBeVisible()
  })

  it('distinguishes unconfigured pricing from free supported references', () => {
    const data = model()
    data.channel_pricing[0].billing_expr = ''
    render(<ModelCard model={data} selectedGroup='default' onClick={vi.fn()} />)
    const table = screen.getByRole('table')
    expect(screen.getAllByText(/Price not configured/)).toHaveLength(3)
    expect(screen.getByText('Not supported')).toBeVisible()
    expect(screen.queryByText('No additional charge')).not.toBeInTheDocument()
    expect(table).not.toHaveTextContent('$0')
  })

  it('preserves a zero group multiplier and applies recharge conversion to all fee types once', () => {
    const data = model()
    const { rerender } = render(
      <ModelCard
        model={data}
        selectedGroup='premium'
        onClick={vi.fn()}
        showRechargePrice
        priceRate={4}
        usdExchangeRate={8}
      />
    )
    expect(screen.getByRole('table')).toHaveTextContent('$0.5 / call')
    expect(screen.getByRole('table')).toHaveTextContent('$0.025 / second')
    expect(screen.getByRole('table')).toHaveTextContent('$0.005 / second')
    data.group_ratio = { premium: 0 }
    rerender(
      <ModelCard
        model={{ ...data }}
        selectedGroup='premium'
        onClick={vi.fn()}
      />
    )
    expect(screen.getByRole('table')).toHaveTextContent('$0 / call')
    expect(screen.getByRole('table')).not.toHaveTextContent('$1')
  })

  it('keeps resolution-specific prices, duration, material limits and disabled state together without mutating configuration', () => {
    const data = model()
    const first = data.channel_pricing[0]
    first.billing_usage_schema.resolution.enum = ['480p', '720p']
    first.billing_expr =
      'u("resolution") == "480p" ? tier("low", 1) : tier("high", 5)'
    first.resolutions.unshift({
      resolution: '480p',
      duration: '5s',
      enabled: false,
      reference_media: { video: { enabled: false } },
    })
    const original = structuredClone(data)
    render(<ModelCard model={data} selectedGroup='default' onClick={vi.fn()} />)
    const rows = within(screen.getByRole('table')).getAllByRole('row')
    expect(rows[1]).toHaveTextContent('480p')
    expect(rows[1]).toHaveTextContent('Disabled')
    expect(rows[1]).toHaveTextContent('$1 / call')
    expect(rows[2]).toHaveTextContent('720p')
    expect(rows[2]).toHaveTextContent('$5 / call')
    expect(data).toEqual(original)
    expect(
      screen.getByRole('region', { name: 'Resolution pricing' })
    ).toHaveAttribute('tabindex', '0')
    expect(
      screen.getByRole('region', { name: 'Resolution pricing' })
    ).toHaveClass('overflow-x-auto')
  })

  it('falls back to conditional billing when a request multiplier cannot be represented as unit prices', () => {
    const data = model()
    data.channel_pricing[0].billing_expr =
      'tier("base", u("seconds") * 0.1) * (param("fast") == "true" ? 2 : 1)'
    render(<ModelCard model={data} selectedGroup='default' onClick={vi.fn()} />)
    expect(screen.getByText('Conditional billing · view details')).toBeVisible()
    expect(screen.getByRole('table')).not.toHaveTextContent('$0.1')
    expect(screen.getByRole('table')).not.toHaveTextContent('Free')
  })

  it('inherits explicit legacy per-request pricing without creating a zero-priced configuration', () => {
    const data = model()
    data.quota_type = 1
    data.model_price = 6
    const first = data.channel_pricing[0]
    first.billing_mode = 'ratio'
    first.billing_expr = ''
    expect(getMeaiccResolutionPrices(first, data)[0].tier?.constant).toBe(6)
    delete data.model_price
    expect(getMeaiccResolutionPrices(first, data)[0].tier).toBeUndefined()
  })

  it('matches reference support within the same enabled resolution and selected group', () => {
    const data = model()
    data.channel_pricing[0].resolutions.push({
      resolution: '1080p',
      enabled: true,
      reference_media: { video: { enabled: false } },
    })
    const facets = {
      modality: 'video',
      resolution: '1080p',
      reference: 'video',
    }
    expect(filterMeaiccModels([data], 'default', facets)).toEqual([])
    expect(
      filterMeaiccModels([data], 'default', { ...facets, resolution: '720p' })
    ).toEqual([data])
    expect(
      filterMeaiccModels([data], 'empty', { ...facets, resolution: '720p' })
    ).toEqual([])
    expect(
      filterByGroup([{ ...data, enable_groups: ['all'] }], 'premium')
    ).toHaveLength(1)
  })

  it('updates the compact material summary when its resolution is changed', async () => {
    const user = userEvent.setup()
    const data = model()
    data.channel_pricing[0].resolutions.push({
      resolution: '1080p',
      enabled: true,
      reference_media: {
        image: { enabled: false },
        video: { enabled: false },
        audio: { enabled: false },
      },
    })
    render(<ModelCard model={data} selectedGroup='default' onClick={vi.fn()} />)
    expect(screen.getByText(/^No additional charge/)).toBeVisible()
    await user.click(
      screen.getByRole('combobox', { name: 'Reference media resolution' })
    )
    await user.click(await screen.findByRole('option', { name: '1080p' }))
    expect(screen.queryByText('No additional charge')).not.toBeInTheDocument()
    expect(screen.getAllByText('Not supported')).toHaveLength(3)
  })

  it('uses Chinese interface terms even when the upstream pricing descriptions contain only English', async () => {
    await act(async () => {
      await i18next.changeLanguage('zhCN')
    })
    const data = model()
    data.channel_pricing[0].billing_usage_schema.seconds.description =
      'Video generation unit price'
    render(<ModelCard model={data} selectedGroup='default' onClick={vi.fn()} />)
    const table = screen.getByRole('table', { name: '分辨率价格' })
    expect(table).toHaveTextContent('固定费用')
    expect(table).toHaveTextContent('/ 次')
    expect(table).toHaveTextContent('输出视频单价')
    expect(table).toHaveTextContent('4–30秒')
    expect(table).not.toHaveTextContent('Video generation unit price')
    expect(screen.getByText(/^不额外计费/)).toBeVisible()
    expect(screen.getByText('不支持')).toBeVisible()
  })

  it.each(['en', 'zhCN', 'zhTW', 'fr', 'ru', 'ja', 'vi', 'invalid-locale'])(
    'renders material limits and responds to language changes for %s',
    async (language) => {
      const { rerender } = render(
        <MeaiccReferenceMedia
          rules={{ image: { enabled: true, maxCount: 3, maxMB: 10 } }}
          tier={{ label: 'base', conditions: [], constant: 1, unitPrices: {} }}
          options={{ tokenUnit: 'M' }}
        />
      )
      await act(async () => {
        await i18next.changeLanguage(language)
      })
      rerender(
        <MeaiccReferenceMedia
          rules={{ image: { enabled: true, maxCount: 3, maxMB: 10 } }}
          tier={{ label: 'base', conditions: [], constant: 1, unitPrices: {} }}
          options={{ tokenUnit: 'M' }}
        />
      )
      expect(screen.getByText(/3/)).toBeVisible()
      expect(screen.getByText(/10/)).toBeVisible()
      expect(
        screen.getByText(`${i18next.t('Reference images')}:`)
      ).toBeVisible()
    }
  )
})
