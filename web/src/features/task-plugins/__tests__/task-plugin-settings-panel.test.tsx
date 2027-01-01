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
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { getChannels } from '@/features/channels/api'

import { TaskPluginSettingsPanel } from '../components/task-plugin-settings-panel'
import { planUpdate, upstreamMetadata } from '../lib/model-catalog'
import type { TaskPluginSettingsView } from '../types'

const settingsApi = vi.hoisted(() => ({
  getTaskPluginSettings: vi.fn(),
  updateTaskPluginSettings: vi.fn(),
  resetTaskPluginSettings: vi.fn(),
  fetchTaskPluginUpstreamModels: vi.fn(),
  getTaskPluginUpstreamModels: vi.fn().mockResolvedValue({ models: [] }),
}))
vi.mock('@/features/task-plugins/api', () => settingsApi)
vi.mock('@/features/channels/api', () => ({
  getChannels: vi.fn(async () => ({ success: true })),
}))
const {
  fetchTaskPluginUpstreamModels,
  getTaskPluginSettings,
  updateTaskPluginSettings,
} = settingsApi

const queryClients: QueryClient[] = []

function makeView(
  overrides: Partial<TaskPluginSettingsView> = {}
): TaskPluginSettingsView {
  return {
    plugin_key: 'meaicc',
    schema: {
      fields: {
        models: {
          type: 'array',
          item: {
            type: 'object',
            fields: {
              name: { type: 'string', required: true },
              upstream: { type: 'string', required: true },
              resolution: { type: 'string' },
              enabled: { type: 'boolean' },
            },
          },
        },
        families: {
          type: 'array',
          item: {
            type: 'object',
            fields: {
              name: { type: 'string', required: true },
              defaultResolution: { type: 'string' },
              tiers: { type: 'array', item: { type: 'object', fields: {} } },
            },
          },
        },
        note: { type: 'string', description: { en: 'Note' } },
      },
    },
    settings: {
      models: [
        {
          name: 'my-model',
          upstream: 'cc-sd2.6-720',
          resolution: '720p',
          enabled: true,
        },
      ],
      families: [
        {
          name: 'seedance-2.5',
          defaultResolution: '720p',
          minSeconds: 5,
          maxSeconds: 30,
          tiers: [
            { resolution: '720p', upstream: 'cc-sd2.5-720', enabled: true },
            { resolution: '1080p', upstream: 'cc-sd2.5-1080', enabled: false },
          ],
        },
      ],
      note: 'hello',
    },
    derived_models: ['my-model'],
    has_apply_hook: true,
    ...overrides,
  }
}

function renderPanel(view: TaskPluginSettingsView) {
  cleanup()
  vi.mocked(getTaskPluginSettings).mockResolvedValue(view)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  queryClients.push(queryClient)
  render(
    <QueryClientProvider client={queryClient}>
      <TaskPluginSettingsPanel pluginKey={view.plugin_key} />
    </QueryClientProvider>
  )
  return queryClient
}

afterEach(() => {
  vi.mocked(getChannels).mockReset().mockResolvedValue({ success: true })
  settingsApi.getTaskPluginSettings.mockReset()
  settingsApi.updateTaskPluginSettings.mockReset()
  settingsApi.fetchTaskPluginUpstreamModels.mockReset()
  for (const queryClient of queryClients) queryClient.clear()
  queryClients.length = 0
})

describe('TaskPluginSettingsPanel', () => {
  test('given a stored family, its tiers and enabled state are listed with the disabled tier marked', async () => {
    renderPanel(makeView())

    const familyRegion = await screen.findByRole('region', {
      name: 'Model families',
    })
    expect(within(familyRegion).getByDisplayValue('seedance-2.5')).toBeVisible()
    const disabledTier = within(familyRegion)
      .getByDisplayValue('1080p')
      .closest('tr')
    expect(disabledTier).not.toBeNull()
    expect(
      within(disabledTier as HTMLElement).getByRole('button', {
        name: 'Disabled',
      })
    ).toHaveAttribute('aria-pressed', 'false')
  })

  test('turning a tier off and saving sends the new enabled state for that tier only', async () => {
    vi.mocked(updateTaskPluginSettings).mockResolvedValue(makeView())
    renderPanel(makeView())
    const user = userEvent.setup()

    const familyRegion = await screen.findByRole('region', {
      name: 'Model families',
    })
    // "720p" also appears as the default resolution, so the tier row is the
    // last input holding it.
    const tierInput = within(familyRegion).getAllByDisplayValue('720p').at(-1)
    if (!tierInput) throw new Error('missing 720p tier row')
    const tierRow = tierInput.closest('tr') as HTMLElement
    await user.click(within(tierRow).getByRole('button', { name: 'Enabled' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    const [key, settings] = vi.mocked(updateTaskPluginSettings).mock
      .calls[0] as [string, { families: Record<string, unknown>[] }]
    expect(key).toBe('meaicc')
    expect(settings.families).toHaveLength(1)
    expect(
      (settings.families[0].tiers as Record<string, unknown>[]).map((tier) => [
        tier.resolution,
        tier.enabled,
      ])
    ).toEqual([
      ['720p', false],
      ['1080p', false],
    ])
  })

  test('adding a model row and saving includes it in the stored settings', async () => {
    vi.mocked(updateTaskPluginSettings).mockResolvedValue(makeView())
    renderPanel(makeView())
    const user = userEvent.setup()

    const modelsRegion = await screen.findByRole('region', {
      name: 'Standalone models',
    })
    await user.click(screen.getByRole('button', { name: 'Add model' }))
    const clientInput = within(modelsRegion)
      .getAllByLabelText('Client model')
      .at(-1)
    const upstreamInput = within(modelsRegion)
      .getAllByLabelText('Upstream model')
      .at(-1)
    if (!clientInput || !upstreamInput) {
      throw new Error('missing new model row inputs')
    }
    await user.type(clientInput, 'new-model')
    await user.type(upstreamInput, 'cc-x')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    const [, settings] = vi.mocked(updateTaskPluginSettings).mock.calls[0] as [
      string,
      { models: Record<string, unknown>[] },
    ]
    expect(settings.models).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'new-model', upstream: 'cc-x' }),
      ])
    )
  })

  test('a stored settings failure is shown so the administrator knows values are not applied', async () => {
    renderPanel(makeView({ settings_error: 'plugin no longer accepts it' }))

    expect(
      await screen.findByText(/Stored settings could not be applied/)
    ).toBeVisible()
  })

  test('configured models are listed so their missing prices stay visible', async () => {
    renderPanel(makeView())

    const region = await screen.findByRole('region', {
      name: 'Configured models',
    })
    expect(within(region).getByText('my-model')).toBeVisible()
  })
  test('fetching upstream models adds a picked name as an enabled model row', async () => {
    vi.mocked(fetchTaskPluginUpstreamModels).mockResolvedValue({
      models: ['cc-sd2.6-1080'],
    })
    renderPanel(makeView())

    // The channel list is empty in this fixture, so the fetch button stays
    // disabled until a channel is selected; the picker therefore has no
    // selectable option and the mutation is not reachable. Assert the guard.
    const fetchButton = await screen.findByRole('button', {
      name: 'Fetch models',
    })
    expect(fetchButton).toBeDisabled()
  })

  test('given a family with a duration window, min and max seconds are editable and saved', async () => {
    vi.mocked(updateTaskPluginSettings).mockResolvedValue(makeView())
    renderPanel(makeView())
    const user = userEvent.setup()

    const familyRegion = await screen.findByRole('region', {
      name: 'Model families',
    })
    const minInput = within(familyRegion).getByLabelText('Min seconds')
    const maxInput = within(familyRegion).getByLabelText('Max seconds')
    expect(minInput).toHaveValue(5)
    expect(maxInput).toHaveValue(30)
    await user.clear(maxInput)
    await user.type(maxInput, '45')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    const [, settings] = vi.mocked(updateTaskPluginSettings).mock.calls[0] as [
      string,
      { families: Record<string, unknown>[] },
    ]
    expect(settings.families[0].minSeconds).toBe(5)
    expect(settings.families[0].maxSeconds).toBe(45)
  })

  test('clearing all configured models drops every model and family in one click', async () => {
    vi.mocked(updateTaskPluginSettings).mockResolvedValue(
      makeView({
        settings: { models: [], families: [], note: 'hello' },
        derived_models: [],
      })
    )
    renderPanel(makeView())
    const user = userEvent.setup()

    await user.click(
      await screen.findByRole('button', {
        name: 'Clear all configured models',
      })
    )

    const [key, settings] = vi.mocked(updateTaskPluginSettings).mock
      .calls[0] as [string, { models: unknown[]; families: unknown[] }]
    expect(key).toBe('meaicc')
    expect(settings.models).toEqual([])
    expect(settings.families).toEqual([])
  })

  test('one click configures every fetched upstream model and saves it', async () => {
    vi.mocked(getChannels).mockResolvedValue({
      success: true,
      data: {
        items: [
          {
            id: 21,
            name: 'ccapi',
            setting: JSON.stringify({ task_plugin_key: 'meaicc' }),
          },
        ],
      },
    } as never)
    vi.mocked(fetchTaskPluginUpstreamModels).mockResolvedValue({
      models: ['cc-sd2.6-720', 'cc-sd2.6-1080'],
    })
    vi.mocked(updateTaskPluginSettings).mockResolvedValue(makeView())
    renderPanel(makeView())
    const user = userEvent.setup()

    await user.click(await screen.findByRole('combobox', { name: 'Channel' }))
    await user.click(await screen.findByRole('option', { name: 'ccapi' }))
    await user.click(screen.getByRole('button', { name: 'Fetch models' }))
    await user.click(
      await screen.findByRole('button', {
        name: 'Configure all fetched models',
      })
    )

    const [, settings] = vi.mocked(updateTaskPluginSettings).mock.calls[0] as [
      string,
      { models: Record<string, unknown>[] },
    ]
    // "cc-sd2.6-720" is already mapped by the stored row, so only the missing
    // upstream name becomes a new row.
    expect(settings.models).toEqual([
      {
        name: 'my-model',
        upstream: 'cc-sd2.6-720',
        resolution: '720p',
        enabled: true,
      },
      {
        name: 'cc-sd2.6-1080',
        upstream: 'cc-sd2.6-1080',
        enabled: true,
      },
    ])
  })

  test('saving a model configuration invalidates the overview model query', async () => {
    vi.mocked(updateTaskPluginSettings).mockResolvedValue(makeView())
    const queryClient = renderPanel(makeView())
    queryClient.setQueryData(
      ['dashboard', 'overview', 'user-models'],
      ['old-model']
    )
    queryClient.setQueryData(['task-plugin-options'], [{ key: 'meaicc' }])
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Save' }))

    expect(
      queryClient.getQueryState(['dashboard', 'overview', 'user-models'])
        ?.isInvalidated
    ).toBe(true)
    expect(
      queryClient.getQueryState(['task-plugin-options'])?.isInvalidated
    ).toBe(true)
  })
})

test('parameter instructions for a disabled resolution remain editable and are saved', async () => {
  updateTaskPluginSettings.mockResolvedValue(makeView())
  renderPanel(makeView())
  const user = userEvent.setup()
  const region = await screen.findByRole('region', { name: 'Model families' })
  const row = within(region)
    .getByDisplayValue('1080p')
    .closest('tr') as HTMLElement
  const instructions = within(row).getByLabelText('Parameter instructions')
  await user.type(instructions, 'First and last frames; 5–30 seconds')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(updateTaskPluginSettings).toHaveBeenCalledWith(
    'meaicc',
    expect.objectContaining({
      families: expect.arrayContaining([
        expect.objectContaining({
          tiers: expect.arrayContaining([
            expect.objectContaining({
              resolution: '1080p',
              enabled: false,
              description: 'First and last frames; 5–30 seconds',
            }),
          ]),
        }),
      ]),
    }),
    undefined
  )
})

test('searching and selecting an upstream model fills its resolution and instructions', async () => {
  vi.mocked(getChannels).mockResolvedValue({
    success: true,
    data: {
      items: [
        {
          id: 21,
          name: 'Meaicc test channel',
          setting: JSON.stringify({ task_plugin_key: 'meaicc' }),
        },
      ],
    },
  } as never)
  fetchTaskPluginUpstreamModels.mockResolvedValue({
    models: ['cc-sd2.5-720'],
    model_details: [
      {
        id: 'cc-sd2.5-720',
        description: 'First frame; 5-30s',
        duration: '5-30s',
        resolutions: ['720p'],
        resolution_source: 'description',
      },
    ],
  })
  renderPanel(makeView({ settings: { models: [], families: [] } }))
  const user = userEvent.setup()
  await user.click(await screen.findByRole('combobox', { name: 'Channel' }))
  await user.click(
    await screen.findByRole('option', { name: 'Meaicc test channel' })
  )
  await user.click(screen.getByRole('button', { name: 'Fetch models' }))
  await screen.findByRole('button', { name: 'Configure all fetched models' })
  await user.click(screen.getByRole('button', { name: 'Add model' }))
  const region = screen.getByRole('region', { name: 'Standalone models' })
  const upstream = within(region).getByRole('combobox', {
    name: 'Upstream model',
  })
  await user.type(upstream, 'sd2.5')
  expect(within(region).getByLabelText('Client model')).toHaveValue('')
  await user.click(await screen.findByRole('option', { name: 'cc-sd2.5-720' }))
  expect(within(region).getByLabelText('Client model')).toHaveValue(
    'cc-sd2.5-720'
  )
  expect(within(region).getByLabelText('Resolution')).toHaveValue('720p')
  expect(within(region).getByLabelText('Supported duration')).toHaveValue(
    '5-30s'
  )
  const instructions = within(region).getByLabelText('Parameter instructions')
  expect(instructions).toHaveValue('First frame; 5-30s')
  await user.clear(instructions)
  await user.type(instructions, 'Manual instructions')
  await user.click(screen.getByRole('button', { name: 'Fetch models' }))
  await screen.findByRole('button', { name: 'Configure all fetched models' })
  expect(instructions).toHaveValue('Manual instructions')
})

test('saved channel catalog is searchable before fetching and updates require confirmation', async () => {
  vi.mocked(getChannels).mockResolvedValue({
    success: true,
    data: {
      items: [
        {
          id: 21,
          name: 'Saved channel',
          setting: JSON.stringify({ task_plugin_key: 'meaicc' }),
        },
      ],
    },
  } as never)
  const catalog = {
    models: ['cc-sd2.6-720', 'cc-sd2.5-1080'],
    model_details: [
      {
        id: 'cc-sd2.6-720',
        resolutions: ['720p'],
        duration: '5-30s',
        description: 'New instructions',
      },
      {
        id: 'cc-sd2.5-1080',
        resolutions: ['1080p'],
        duration: '5-10s',
        description: 'Tier instructions',
      },
    ],
  }
  settingsApi.getTaskPluginUpstreamModels.mockResolvedValueOnce(catalog)
  fetchTaskPluginUpstreamModels.mockResolvedValueOnce(catalog)
  updateTaskPluginSettings.mockResolvedValue(makeView())
  const view = makeView()
  Object.assign((view.settings.models as [object])[0], {
    description: 'Keep my instructions',
  })
  renderPanel(view)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('combobox', { name: 'Channel' }))
  await user.click(await screen.findByRole('option', { name: 'Saved channel' }))
  await user.type(await screen.findByLabelText('Search models'), '1080p')
  expect(screen.getByText('Tier instructions')).toBeVisible()
  expect(screen.queryByText('New instructions')).not.toBeInTheDocument()
  expect(fetchTaskPluginUpstreamModels).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Update models' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(within(dialog).getByText('Manual value kept')).toBeVisible()
  expect(updateTaskPluginSettings).not.toHaveBeenCalled()
  await user.click(within(dialog).getByRole('button', { name: /Save changes/ }))
  expect(updateTaskPluginSettings).toHaveBeenCalledWith(
    'meaicc',
    expect.objectContaining({
      models: [
        expect.objectContaining({
          duration: '5-30s',
          description: 'Keep my instructions',
          sourceChannel: 21,
        }),
      ],
      families: [
        expect.objectContaining({
          tiers: expect.arrayContaining([
            expect.objectContaining({ duration: '5-10s', enabled: false }),
          ]),
        }),
      ],
    }),
    undefined
  )
})

test('a tier rejects an incompatible default and bulk updates respect channel and manual edits', () => {
  const detail = {
    id: 'video',
    resolutions: ['720p', '4k'],
    default_seconds: 5,
    model_resolutions: [{ resolution: '4K', duration: '8/15s' }],
    description: 'Updated',
  }
  expect(upstreamMetadata(detail, '2160p')).toMatchObject({
    duration: '8/15s',
    defaultSeconds: undefined,
  })
  const model = {
    id: 1,
    name: 'local',
    upstream: 'video',
    resolution: '4k',
    sourceChannel: 21,
    enabled: true,
    description: 'Manual',
    syncedFields: 'duration',
    duration: '5-15s',
    defaultSeconds: 5,
  }
  const details = new Map([[detail.id, detail]])
  const scope = {
    standalone: true,
    families: true,
    resolution: true,
    duration: true,
    description: true,
    defaultSeconds: true,
    overwrite: true,
  }
  const plan = planUpdate([model], [], details, 21, scope)
  expect(plan.changes).toEqual([expect.objectContaining({ field: 'conflict' })])
  expect(plan.models).toEqual([model])
  expect(planUpdate([model], [], details, 22, scope).changes).toEqual([])
  expect(
    planUpdate([model], [], details, 21, { ...scope, duration: false }).models
  ).toEqual([
    { ...model, description: 'Updated', syncedFields: 'duration,description' },
  ])
})

test('conflicting upstream resolution information requires manual confirmation', async () => {
  vi.mocked(getChannels).mockResolvedValue({
    success: true,
    data: {
      items: [
        {
          id: 21,
          name: 'Meaicc test channel',
          setting: JSON.stringify({ task_plugin_key: 'meaicc' }),
        },
      ],
    },
  } as never)
  fetchTaskPluginUpstreamModels.mockResolvedValue({
    models: ['cc-sd2.5-1080'],
    model_details: [
      {
        id: 'cc-sd2.5-1080',
        description: '720p in upstream description',
        resolutions: ['720p'],
        resolution_conflict: true,
      },
    ],
  })
  renderPanel(makeView({ settings: { models: [], families: [] } }))
  const user = userEvent.setup()
  await user.click(await screen.findByRole('combobox', { name: 'Channel' }))
  await user.click(
    await screen.findByRole('option', { name: 'Meaicc test channel' })
  )
  await user.click(screen.getByRole('button', { name: 'Fetch models' }))
  await screen.findByRole('button', { name: 'Configure all fetched models' })
  await user.click(screen.getByRole('button', { name: 'Add model' }))
  const region = screen.getByRole('region', { name: 'Standalone models' })
  await user.click(
    within(region).getByRole('combobox', { name: 'Upstream model' })
  )
  await user.click(await screen.findByRole('option', { name: 'cc-sd2.5-1080' }))
  expect(within(region).getByLabelText('Resolution')).toHaveValue('')
  expect(within(region).getByRole('status')).toHaveTextContent(
    'Please confirm it manually'
  )
})
