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
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import {
  evaluateTaskVisualConfig,
  tryParseTaskVisualConfig,
} from '@/features/pricing/lib/task-expr'
import type { BillingUsageSchema } from '@/features/pricing/types'
import zh from '@/i18n/locales/zh.json'

import { TaskUsagePricingEditor } from '../task-usage-pricing-editor'

const videoSchema: BillingUsageSchema = {
  resolution: {
    enum: ['720p', '1080p'],
    description: { en: 'Output resolution', zh: '输出分辨率' },
  },
  seconds: {
    type: 'number',
    unit: 'second',
    description: { en: 'Video generation unit price', zh: '视频生成单价' },
  },
  input_images: {
    type: 'number',
    unit: 'count',
    description: { en: 'Input image unit price', zh: '输入图片单价' },
  },
}

function VideoPricingDraft(props: {
  expression: string
  onChange: (next: string) => void
}) {
  const [expression, setExpression] = useState(props.expression)
  return (
    <TaskUsagePricingEditor
      outputVideoBilling
      billingExpr={expression}
      requestRuleExpr=''
      usageSchema={videoSchema}
      onBillingExprChange={(next) => {
        setExpression(next)
        props.onChange(next)
      }}
      onRequestRuleExprChange={vi.fn()}
    />
  )
}

it('selects Chinese per-request video pricing per resolution and preserves input material charges', async () => {
  i18next.addResourceBundle(
    'zhCN',
    'translation',
    Object.fromEntries(
      [
        'Bill per request',
        'Per duration (seconds)',
        'Output video billing method',
        'Output video unit price',
      ].map((key) => [key, zh.translation[key as keyof typeof zh.translation]])
    )
  )
  await act(() => i18next.changeLanguage('zhCN'))
  const onChange = vi.fn()
  render(
    <VideoPricingDraft
      expression='tier("base", u("seconds") * 0.4 + u("input_images") * 0.1)'
      onChange={onChange}
    />
  )
  const user = userEvent.setup()
  const mode = screen.getByRole('combobox', {
    name: '输出视频计费方式: 输出分辨率: 720p',
  })
  await user.click(mode)
  await user.click(screen.getByRole('option', { name: '按次计费' }))
  const price = screen.getByRole('textbox', {
    name: '输出视频单价: 输出分辨率: 720p',
  })
  await user.clear(price)
  await user.type(price, '2')
  await user.keyboard('{Enter}')
  expect(
    screen.getByRole('textbox', { name: '输出视频单价: 输出分辨率: 1080p' })
  ).toHaveFocus()
  const config = tryParseTaskVisualConfig(
    onChange.mock.lastCall?.[0],
    videoSchema
  )
  if (!config) throw new Error('Expected a valid video pricing expression')
  for (const seconds of [5, 10]) {
    expect(
      evaluateTaskVisualConfig(
        config,
        { resolution: '720p', seconds, input_images: 3 },
        videoSchema
      )?.total
    ).toBeCloseTo(2.3)
  }
  expect(
    evaluateTaskVisualConfig(
      config,
      { resolution: '1080p', seconds: 10, input_images: 3 },
      videoSchema
    )?.total
  ).toBeCloseTo(4.3)
  expect(
    screen.getByRole('combobox', {
      name: '输出视频计费方式: 输出分辨率: 1080p',
    })
  ).toHaveValue('按时长计费（秒）')

  await user.click(mode)
  await user.click(screen.getByRole('option', { name: '按时长计费（秒）' }))
  const metered = tryParseTaskVisualConfig(
    onChange.mock.lastCall?.[0],
    videoSchema
  )
  if (!metered) throw new Error('Expected a valid duration pricing expression')
  expect(
    evaluateTaskVisualConfig(
      metered,
      { resolution: '720p', seconds: 5, input_images: 3 },
      videoSchema
    )?.total
  ).toBeCloseTo(10.3)
})

it('restores saved per-request and combined video prices without changing the expression on open', async () => {
  const onChange = vi.fn()
  render(
    <VideoPricingDraft
      expression='u("resolution") == "720p" ? tier("720p", 2 + u("seconds") * 0 + u("input_images") * 0.1) : tier("1080p", 1 + u("seconds") * 0.4 + u("input_images") * 0.1)'
      onChange={onChange}
    />
  )
  expect(
    screen.getByRole('combobox', {
      name: 'Output video billing method: Output resolution: 720p',
    })
  ).toHaveValue('Bill per request')
  expect(
    screen.getByRole('combobox', {
      name: 'Output video billing method: Output resolution: 1080p',
    })
  ).toHaveValue('Per request and duration')
  expect(
    screen.getByRole('textbox', {
      name: 'Output video unit price: Output resolution: 720p',
    })
  ).toHaveValue('2')
  expect(onChange).not.toHaveBeenCalled()
})

it('disables both the output billing selector and price for a hidden resolution', () => {
  render(
    <TaskUsagePricingEditor
      outputVideoBilling
      billingExpr='tier("base", u("seconds") * 0.4 + u("input_images") * 0.1)'
      requestRuleExpr=''
      usageSchema={videoSchema}
      usageHidden={{ resolution: { '720p': 'hidden' } }}
      onBillingExprChange={vi.fn()}
      onRequestRuleExprChange={vi.fn()}
    />
  )
  expect(
    screen.getByRole('combobox', {
      name: 'Output video billing method: Output resolution: 720p',
    })
  ).toBeDisabled()
  expect(
    screen.getByRole('textbox', {
      name: 'Output video unit price: Output resolution: 720p',
    })
  ).toBeDisabled()
  expect(
    screen.getByRole('combobox', {
      name: 'Output video billing method: Output resolution: 1080p',
    })
  ).toBeEnabled()
})

function renderPricing(unitLabel?: Record<string, string>) {
  const onBillingExprChange = vi.fn()
  render(
    <TaskUsagePricingEditor
      billingExpr='tier("music", 1 + u("clips") * 11)'
      requestRuleExpr=''
      usageSchema={{
        action: {
          enum: ['music', 'lyrics'],
          enumLabels: {
            music: { en: 'Generate songs', zh: '生成歌曲' },
            lyrics: { en: 'Generate lyrics', zh: '生成歌词' },
          },
          description: { en: 'Generate songs or lyrics', zh: '生成歌曲或歌词' },
        },
        clips: {
          type: 'number',
          unit: 'count',
          unitLabel,
          description: { en: 'Song generation unit price', zh: '生成歌曲单价' },
        },
      }}
      onBillingExprChange={onBillingExprChange}
      onRequestRuleExprChange={vi.fn()}
    />
  )
  return onBillingExprChange
}

afterEach(async () => {
  await act(() => i18next.changeLanguage('en'))
})

it('shows localized schema explanations in the price table and calculator', async () => {
  renderPricing()
  const table = screen.getByRole('table')
  expect(within(table).getByText('Song generation unit price')).toBeVisible()
  expect(within(table).getByText('Generate songs or lyrics')).toBeVisible()
  expect(
    screen.getByRole('spinbutton', {
      name: 'Usage · Song generation unit price',
    })
  ).toBeVisible()
  expect(
    within(table).getByText(
      'Added to the usage cost. Set to 0 for no additional charge.'
    )
  ).toBeVisible()
  await act(() => i18next.changeLanguage('zhCN'))
  expect(within(table).getByText('生成歌曲单价')).toBeVisible()
  expect(screen.getByRole('combobox', { name: '生成歌曲或歌词' })).toBeVisible()
})

it('uses count unit labels in the price matrix and calculator without changing the charge', async () => {
  renderPricing({ en: 'song', zh: '首' })
  expect(within(screen.getByRole('table')).getByText('$/song')).toBeVisible()
  expect(
    screen.getByText(
      'Additional charge: $1 + Song generation unit price: 1 song × $11/song = $12'
    )
  ).toBeVisible()
  await act(() => i18next.changeLanguage('zhCN'))
  expect(within(screen.getByRole('table')).getByText('$/首')).toBeVisible()
  expect(screen.getByText('首')).toBeVisible()
  expect(screen.getByText(/1 首 × \$11\/首 = \$12/)).toBeVisible()
})

it('identifies pricing conditions and keeps the additional charge unchanged when sample usage changes', async () => {
  renderPricing()
  expect(
    screen.getByText('Current pricing conditions: Generate songs')
  ).toBeVisible()
  expect(
    screen.getByText(
      'Additional charge: $1 + Song generation unit price: 1 unit × $11/unit = $12'
    )
  ).toBeVisible()
  const user = userEvent.setup()
  const quantity = screen.getByRole('spinbutton', {
    name: 'Usage · Song generation unit price',
  })
  await user.clear(quantity)
  await user.type(quantity, '2')
  expect(
    screen.getByText(
      'Additional charge: $1 + Song generation unit price: 2 unit × $11/unit = $23'
    )
  ).toBeVisible()
})

it('shows localized enum choices while preserving raw values in generated billing expressions', async () => {
  const onChange = renderPricing()
  const user = userEvent.setup()
  await user.click(
    screen.getByRole('combobox', { name: 'Generate songs or lyrics' })
  )
  await user.click(screen.getByRole('option', { name: 'Generate lyrics' }))
  expect(
    screen.getByText('Current pricing conditions: Generate lyrics')
  ).toBeVisible()
  const price = screen.getByRole('textbox', {
    name: 'Song generation unit price: Generate lyrics',
  })
  await user.clear(price)
  await user.type(price, '3')
  const expression = onChange.mock.lastCall?.[0]
  expect(expression).toContain('u("action") == "music"')
  expect(expression).toContain('tier("lyrics"')
  expect(expression).not.toContain('Generate lyrics')
})

function TaskPricingDraft(props: {
  expression: string
  onChange: (next: string) => void
}) {
  const [billingExpr, setBillingExpr] = useState(props.expression)
  const [requestRuleExpr, setRequestRuleExpr] = useState(
    '(header("x-priority") == "high" ? 2 : 1)'
  )
  return (
    <TaskUsagePricingEditor
      billingExpr={billingExpr}
      requestRuleExpr={requestRuleExpr}
      usageSchema={{
        seconds: {
          type: 'number',
          unit: 'second',
          description: 'Seconds price',
        },
        mode: { enum: ['std', 'pro'] },
      }}
      onBillingExprChange={(next) => {
        setBillingExpr(next)
        props.onChange(next)
      }}
      onRequestRuleExprChange={setRequestRuleExpr}
    />
  )
}

it('lets users cancel or discard an unsupported expression and its request rules', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(
    <TaskPricingDraft
      expression='tier("custom", u("seconds") * u("seconds"))'
      onChange={onChange}
    />
  )
  const original = screen.getByRole('textbox', { name: 'Billing expression' })
  const originalValue = (original as HTMLTextAreaElement).value
  await user.click(screen.getByRole('combobox', { name: 'Editor mode' }))
  await user.click(screen.getByRole('option', { name: 'Visual editor' }))
  let dialog = screen.getByRole('alertdialog')
  expect(dialog).toHaveTextContent('resets all prices to zero')
  expect(onChange).not.toHaveBeenCalled()
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(original).toHaveValue(originalValue)
  expect(onChange).not.toHaveBeenCalled()

  await user.click(screen.getByRole('combobox', { name: 'Editor mode' }))
  await user.click(screen.getByRole('option', { name: 'Visual editor' }))
  dialog = screen.getByRole('alertdialog')
  await user.click(
    within(dialog).getByRole('button', { name: 'Switch to visual editor' })
  )
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(screen.getByRole('table')).toBeVisible()
  expect(onChange).toHaveBeenLastCalledWith('tier("base", u("seconds") * 0)')
  for (const price of within(screen.getByRole('table')).getAllByRole(
    'textbox'
  )) {
    expect(price).toHaveValue('0')
  }
  await user.click(screen.getByRole('combobox', { name: 'Editor mode' }))
  await user.click(screen.getByRole('option', { name: 'Expression editor' }))
  expect(
    screen.getByRole('textbox', { name: 'Billing expression' })
  ).toHaveValue('tier("base", u("seconds") * 0)')
})

const retiredBranchExpression =
  'u("mode") == "ultra" ? tier("ultra", u("seconds") * 1.2) : u("mode") == "pro" ? tier("pro", u("seconds") * 0.8) : tier("std", u("seconds") * 0.4)'

it('opens an expression with a retired enum branch in the visual editor and keeps the remaining prices', () => {
  const onChange = vi.fn()
  render(
    <TaskPricingDraft
      expression={retiredBranchExpression}
      onChange={onChange}
    />
  )
  expect(screen.getByRole('table')).toBeVisible()
  expect(
    screen.getByRole('textbox', { name: 'Seconds price: mode: std' })
  ).toHaveValue('0.4')
  expect(
    screen.getByRole('textbox', { name: 'Seconds price: mode: pro' })
  ).toHaveValue('0.8')
  expect(
    screen.queryByText(
      'This expression cannot be represented by the price table',
      {
        exact: false,
      }
    )
  ).not.toBeInTheDocument()
  expect(onChange).not.toHaveBeenCalled()
})

it('regenerates an edited expression without its retired enum branch', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(
    <TaskPricingDraft
      expression={retiredBranchExpression}
      onChange={onChange}
    />
  )
  const price = screen.getByRole('textbox', {
    name: 'Seconds price: mode: std',
  })
  await user.clear(price)
  await user.type(price, '2')
  expect(onChange).toHaveBeenLastCalledWith(
    'u("mode") == "std" ? tier("std", u("seconds") * 2) : tier("pro", u("seconds") * 0.8)'
  )
})

it('confirms regeneration of supported expressions and preserves their prices and request rules', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const expression =
    'u("mode") == "std" ? tier("old-standard", u("seconds") * 0.4) : tier("old-pro", u("seconds") * 0.8)'
  render(<TaskPricingDraft expression={expression} onChange={onChange} />)
  await user.click(screen.getByRole('combobox', { name: 'Editor mode' }))
  await user.click(screen.getByRole('option', { name: 'Expression editor' }))
  expect(
    (
      screen.getByRole('textbox', {
        name: 'Billing expression',
      }) as HTMLTextAreaElement
    ).value
  ).toContain(expression)
  expect(onChange).not.toHaveBeenCalled()
  await user.click(screen.getByRole('combobox', { name: 'Editor mode' }))
  await user.click(screen.getByRole('option', { name: 'Visual editor' }))
  const dialog = screen.getByRole('alertdialog')
  expect(dialog).toHaveTextContent(
    'replaces its original formatting and tier names'
  )
  expect(onChange).not.toHaveBeenCalled()
  await user.click(
    within(dialog).getByRole('button', { name: 'Switch to visual editor' })
  )
  expect(onChange).toHaveBeenLastCalledWith(
    'u("mode") == "std" ? tier("std", u("seconds") * 0.4) : tier("pro", u("seconds") * 0.8)'
  )
  expect(
    screen.getByRole('textbox', { name: 'Seconds price: mode: std' })
  ).toHaveValue('0.4')
  expect(
    screen.getByRole('textbox', { name: 'Seconds price: mode: pro' })
  ).toHaveValue('0.8')
  await user.click(screen.getByRole('combobox', { name: 'Editor mode' }))
  await user.click(screen.getByRole('option', { name: 'Expression editor' }))
  expect(
    (
      screen.getByRole('textbox', {
        name: 'Billing expression',
      }) as HTMLTextAreaElement
    ).value
  ).toContain('header("x-priority")')
})

it.each(['image', 'video'] as const)(
  'limits pricing fields to the resolved %s model schema',
  (kind) => {
    const usageSchema = {
      image: {
        image_count: {
          type: 'number' as const,
          unit: 'count' as const,
          unitLabel: { en: 'image', zh: '张' },
          description: { en: 'Image quantity' },
        },
      },
      video: {
        seconds: {
          type: 'number' as const,
          unit: 'second' as const,
          description: { en: 'Video duration' },
        },
        resolution: {
          enum: ['720P', '1080P'],
          description: { en: 'Resolution' },
        },
      },
    }
    const field = kind === 'image' ? 'image_count' : 'seconds'
    render(
      <TaskUsagePricingEditor
        billingExpr={`tier("base", u("${field}") * 1)`}
        requestRuleExpr=''
        usageSchema={usageSchema[kind]}
        onBillingExprChange={vi.fn()}
        onRequestRuleExprChange={vi.fn()}
      />
    )
    const presentLabel = kind === 'image' ? 'Image quantity' : 'Video duration'
    const absentLabel = kind === 'image' ? 'Video duration' : 'Image quantity'
    expect(
      screen.getByRole('spinbutton', { name: `Usage · ${presentLabel}` })
    ).toBeVisible()
    expect(
      screen.queryByRole('spinbutton', { name: `Usage · ${absentLabel}` })
    ).not.toBeInTheDocument()
    if (kind === 'image') {
      expect(screen.getByText('$/image')).toBeVisible()
      expect(
        screen.queryByRole('combobox', { name: 'Resolution' })
      ).not.toBeInTheDocument()
    } else {
      expect(screen.getByRole('combobox', { name: 'Resolution' })).toBeVisible()
    }
  }
)
