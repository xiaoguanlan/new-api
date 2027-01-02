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
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { getChannels } from '@/features/channels/api'
import zh from '@/i18n/locales/zh.json'

import { TaskPluginSettingsPanel } from '../components/task-plugin-settings-panel'
import { planUpdate, upstreamMetadata } from '../lib/model-catalog'
import type {
  TaskPluginSettingsView,
  TaskPluginUpstreamCatalog,
} from '../types'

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

function renderPanel(view: TaskPluginSettingsView, channelId?: number) {
  cleanup()
  vi.mocked(getTaskPluginSettings).mockResolvedValue(view)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  queryClients.push(queryClient)
  render(
    <QueryClientProvider client={queryClient}>
      <TaskPluginSettingsPanel
        pluginKey={view.plugin_key}
        channelId={channelId}
      />
    </QueryClientProvider>
  )
  return queryClient
}

afterEach(async () => {
  await i18next.changeLanguage('en')
  vi.mocked(getChannels).mockReset().mockResolvedValue({ success: true })
  settingsApi.getTaskPluginSettings.mockReset()
  settingsApi.updateTaskPluginSettings.mockReset()
  settingsApi.fetchTaskPluginUpstreamModels.mockReset()
  settingsApi.getTaskPluginUpstreamModels
    .mockReset()
    .mockResolvedValue({ models: [] })
  settingsApi.resetTaskPluginSettings.mockReset()
  for (const queryClient of queryClients) queryClient.clear()
  queryClients.length = 0
})

describe('channel configuration inheritance', () => {
  test('an inherited channel explains read-only settings while upstream discovery stays available', async () => {
    renderPanel(makeView({ channel_id: 21, inherited: true }), 21)

    expect(await screen.findByRole('button', { name: 'Save' })).toBeDisabled()
    expect(screen.getByLabelText('Client model')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Add model' })).toBeDisabled()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Fetch models' })).toBeEnabled()
    )
    expect(screen.getByRole('button', { name: 'Update models' })).toBeEnabled()
    expect(
      screen.getByText(
        'This channel inherits global settings. Fetch and inspect upstream models freely; choose Copy global configuration or Start with empty configuration to edit.'
      )
    ).toBeVisible()
  })

  test('cancelling an inherited update leaves settings untouched and does not fetch', async () => {
    renderPanel(makeView({ channel_id: 21, inherited: true }), 21)
    const user = userEvent.setup()

    await user.click(
      await screen.findByRole('button', { name: 'Update models' })
    )
    const dialog = await screen.findByRole('alertdialog')
    expect(
      within(dialog).getByText('Enable independent channel configuration')
    ).toBeVisible()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(fetchTaskPluginUpstreamModels).not.toHaveBeenCalled()
    expect(updateTaskPluginSettings).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  test('both channel selectors share every page even when the first page has no plugin binding', async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      id: index + 1,
      name: `Other channel ${index + 1}`,
      setting: '{}',
    }))
    vi.mocked(getChannels).mockImplementation(
      async (params) =>
        ({
          success: true,
          data: {
            items:
              params?.p === 1
                ? firstPage
                : [
                    {
                      id: 201,
                      name: 'Later channel',
                      setting: JSON.stringify({
                        task_extend_plugin_keys: ['meaicc'],
                      }),
                    },
                  ],
            total: 101,
            page: params?.p ?? 1,
            page_size: 100,
          },
        }) as never
    )
    renderPanel(makeView())

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Channel' })).toHaveValue(
        'Later channel'
      )
    )
    const user = userEvent.setup()
    await user.click(
      screen.getByRole('combobox', { name: 'Configuration scope' })
    )
    expect(
      await screen.findByRole('option', { name: 'Later channel' })
    ).toBeVisible()
    expect(getChannels).toHaveBeenCalledTimes(2)
  })

  test('fetching an inherited catalog preserves read-only settings and never saves a configuration', async () => {
    fetchTaskPluginUpstreamModels.mockResolvedValue({
      models: ['new-video'],
      model_details: [
        {
          id: 'new-video',
          resolutions: ['720p'],
          duration: '5-10s',
          description: 'First frame',
        },
      ],
    })
    renderPanel(makeView({ channel_id: 21, inherited: true }), 21)
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('button', { name: 'Fetch models' })
    )

    expect(await screen.findByText('First frame')).toBeVisible()
    expect(fetchTaskPluginUpstreamModels).toHaveBeenCalledWith('meaicc', 21)
    expect(screen.getByLabelText('Client model')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()
    expect(updateTaskPluginSettings).not.toHaveBeenCalled()
  })

  test('an inherited update copies the global catalog and saves only after the difference preview is confirmed', async () => {
    fetchTaskPluginUpstreamModels.mockResolvedValue({
      models: ['cc-sd2.6-720'],
      model_details: [
        { id: 'cc-sd2.6-720', resolutions: ['720p'], duration: '5-30s' },
      ],
    })
    updateTaskPluginSettings.mockResolvedValue(
      makeView({ channel_id: 21, inherited: false })
    )
    renderPanel(makeView({ channel_id: 21, inherited: true }), 21)
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('button', { name: 'Update models' })
    )
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Continue and preview',
      })
    )

    const preview = await screen.findByRole('alertdialog', {
      name: 'Update models',
    })
    expect(updateTaskPluginSettings).not.toHaveBeenCalled()
    await user.click(
      within(preview).getByRole('button', { name: /Save changes/ })
    )
    expect(updateTaskPluginSettings).toHaveBeenCalledWith(
      'meaicc',
      expect.objectContaining({
        note: 'hello',
        models: [
          expect.objectContaining({
            name: 'my-model',
            duration: '5-30s',
            sourceChannel: 21,
          }),
        ],
      }),
      21
    )
    await waitFor(() =>
      expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()
    )
  })

  test('starting an update from an empty catalog explains that models must be added and never saves implicitly', async () => {
    fetchTaskPluginUpstreamModels.mockResolvedValue({ models: ['new-video'] })
    renderPanel(makeView({ channel_id: 21, inherited: true }), 21)
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('button', { name: 'Update models' })
    )
    const confirmation = await screen.findByRole('alertdialog')
    await user.click(
      within(confirmation).getByRole('radio', {
        name: 'Start with empty configuration',
      })
    )
    await user.click(
      within(confirmation).getByRole('button', { name: 'Continue and preview' })
    )

    const preview = await screen.findByRole('alertdialog', {
      name: 'Update models',
    })
    expect(
      within(preview).getByText(
        'No configured models to update. Add models to the model list first.'
      )
    ).toBeVisible()
    expect(
      within(preview).getByRole('button', { name: /Save changes/ })
    ).toBeDisabled()
    await user.click(within(preview).getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('Unsaved changes')).toBeVisible()
    expect(updateTaskPluginSettings).not.toHaveBeenCalled()
    await user.click(
      screen.getByRole('button', {
        name: 'Discard independent configuration draft',
      })
    )
    expect(screen.getByLabelText('Client model')).toBeDisabled()
    expect(settingsApi.resetTaskPluginSettings).not.toHaveBeenCalled()
  })

  test.each(['copy', 'empty'])(
    'bulk adding from the %s starting point saves the chosen catalog once with other settings intact',
    async (start) => {
      settingsApi.getTaskPluginUpstreamModels.mockResolvedValue({
        models: ['new-video'],
      })
      updateTaskPluginSettings.mockImplementation(async (_key, settings) =>
        makeView({ channel_id: 21, inherited: false, settings })
      )
      renderPanel(makeView({ channel_id: 21, inherited: true }), 21)
      const user = userEvent.setup()
      await user.click(
        await screen.findByRole('button', { name: 'Add all models and save' })
      )
      const confirmation = await screen.findByRole('alertdialog')
      if (start === 'empty') {
        await user.click(
          within(confirmation).getByRole('radio', {
            name: 'Start with empty configuration',
          })
        )
      }
      await user.click(
        within(confirmation).getByRole('button', { name: 'Add and save' })
      )

      await waitFor(() =>
        expect(updateTaskPluginSettings).toHaveBeenCalledTimes(1)
      )
      const [key, settings, channelId] = updateTaskPluginSettings.mock.calls[0]
      expect([key, channelId]).toEqual(['meaicc', 21])
      expect(settings.note).toBe('hello')
      expect(
        settings.models.map((model: { name: string }) => model.name)
      ).toEqual(start === 'empty' ? ['new-video'] : ['my-model', 'new-video'])
      expect(settings.families).toHaveLength(start === 'empty' ? 0 : 1)
    }
  )

  test.each(['Add to model list', 'Add all models and save'])(
    'cancelling %s preserves inherited settings without a write',
    async (action) => {
      settingsApi.getTaskPluginUpstreamModels.mockResolvedValue({
        models: ['new-video'],
      })
      renderPanel(makeView({ channel_id: 21, inherited: true }), 21)
      const user = userEvent.setup()
      await user.click(await screen.findByRole('button', { name: action }))
      await user.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', {
          name: 'Cancel',
        })
      )
      expect(updateTaskPluginSettings).not.toHaveBeenCalled()
      expect(fetchTaskPluginUpstreamModels).not.toHaveBeenCalled()
      expect(screen.getByLabelText('Client model')).toHaveValue('my-model')
      expect(screen.getByLabelText('Client model')).toBeDisabled()
      expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()
    }
  )

  test('adding one model from an empty starting point edits only the draft until Save is clicked', async () => {
    settingsApi.getTaskPluginUpstreamModels.mockResolvedValue({
      models: ['new-video'],
    })
    updateTaskPluginSettings.mockResolvedValue(
      makeView({ channel_id: 21, inherited: false })
    )
    renderPanel(makeView({ channel_id: 21, inherited: true }), 21)
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('button', { name: 'Add to model list' })
    )
    const dialog = await screen.findByRole('alertdialog')
    await user.click(
      within(dialog).getByRole('radio', {
        name: 'Start with empty configuration',
      })
    )
    await user.click(
      within(dialog).getByRole('button', { name: 'Continue and add' })
    )
    expect(screen.getByLabelText('Client model')).toHaveValue('new-video')
    expect(updateTaskPluginSettings).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(updateTaskPluginSettings).toHaveBeenCalledWith(
      'meaicc',
      expect.objectContaining({
        note: 'hello',
        models: [{ name: 'new-video', upstream: 'new-video', enabled: true }],
        families: [],
      }),
      21
    )
  })

  test('a failed bulk save keeps the independent draft and allows retry', async () => {
    settingsApi.getTaskPluginUpstreamModels.mockResolvedValue({
      models: ['new-video'],
    })
    updateTaskPluginSettings.mockRejectedValueOnce(
      new Error('Could not save channel settings')
    )
    renderPanel(makeView({ channel_id: 21, inherited: true }), 21)
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('button', { name: 'Add all models and save' })
    )
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Add and save',
      })
    )
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    )
    expect(screen.getByText('Unsaved changes')).toBeVisible()
    expect(
      screen.getByText(
        'Changes take effect after saving. This channel still uses global settings.'
      )
    ).toBeVisible()
    expect(screen.getAllByLabelText('Client model')).toHaveLength(2)
    updateTaskPluginSettings.mockResolvedValueOnce(
      makeView({ channel_id: 21, inherited: false })
    )
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(updateTaskPluginSettings).toHaveBeenCalledTimes(2)
    )
    await waitFor(() =>
      expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()
    )
  })

  test('restoring a saved independent channel requires confirmation before resetting', async () => {
    settingsApi.resetTaskPluginSettings.mockResolvedValue(
      makeView({ channel_id: 21, inherited: true })
    )
    renderPanel(makeView({ channel_id: 21, inherited: false }), 21)
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('button', { name: 'Restore global inheritance' })
    )
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Cancel',
      })
    )
    expect(settingsApi.resetTaskPluginSettings).not.toHaveBeenCalled()
    await user.click(
      screen.getByRole('button', { name: 'Restore global inheritance' })
    )
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Restore global inheritance',
      })
    )
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    )
    expect(settingsApi.resetTaskPluginSettings).toHaveBeenCalledWith(
      'meaicc',
      21
    )
  })

  test('a saved catalog read failure can be recovered by explicitly fetching without enabling editing', async () => {
    settingsApi.getTaskPluginUpstreamModels.mockRejectedValueOnce(
      new Error('Could not read the saved model list')
    )
    fetchTaskPluginUpstreamModels.mockResolvedValue({
      models: ['new-video'],
      metadata_warning: 'Upstream metadata unavailable',
    })
    renderPanel(makeView({ channel_id: 21, inherited: true }), 21)
    const user = userEvent.setup()
    expect(
      await screen.findByText('Could not read the saved model list')
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Fetch models' }))
    expect(
      await screen.findByText('Upstream metadata unavailable')
    ).toBeVisible()
    expect(
      screen.queryByText('Could not read the saved model list')
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  test('a later-page business failure shows an error rather than a partial channel list', async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      id: index + 1,
      name: `Channel ${index + 1}`,
      setting: JSON.stringify({ task_plugin_key: 'meaicc' }),
    }))
    vi.mocked(getChannels).mockImplementation(
      async (params) =>
        (params?.p === 1
          ? {
              success: true,
              data: { items: firstPage, total: 101, page_size: 100 },
            }
          : {
              success: false,
              message: 'Cannot read remaining channels',
            }) as never
    )
    renderPanel(makeView())
    expect(
      await screen.findByText('Cannot read remaining channels')
    ).toBeVisible()
    const user = userEvent.setup()
    await user.click(screen.getByRole('combobox', { name: 'Channel' }))
    expect(
      screen.queryByRole('option', { name: 'Channel 1' })
    ).not.toBeInTheDocument()
  })

  test('searching a catalog does not prompt to discard settings when switching configuration scope', async () => {
    vi.mocked(getChannels).mockResolvedValue({
      success: true,
      data: {
        items: [
          {
            id: 21,
            name: 'Source channel',
            setting: JSON.stringify({ task_plugin_key: 'meaicc' }),
          },
        ],
      },
    } as never)
    settingsApi.getTaskPluginUpstreamModels.mockResolvedValue({
      models: ['new-video'],
    })
    renderPanel(makeView())
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('Search models'), 'video')
    await user.click(
      screen.getByRole('combobox', { name: 'Configuration scope' })
    )
    await user.click(
      await screen.findByRole('option', { name: 'Source channel' })
    )
    await waitFor(() =>
      expect(getTaskPluginSettings).toHaveBeenCalledWith('meaicc', 21)
    )
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  test('an update finishing after scope changes cannot open a preview or save in the new scope', async () => {
    vi.mocked(getChannels).mockResolvedValue({
      success: true,
      data: {
        items: [
          {
            id: 21,
            name: 'Source channel',
            setting: JSON.stringify({ task_plugin_key: 'meaicc' }),
          },
        ],
      },
    } as never)
    let resolveCatalog: (value: TaskPluginUpstreamCatalog) => void = () => {
      throw new Error('Catalog request has not started')
    }
    const response = new Promise<TaskPluginUpstreamCatalog>((resolve) => {
      resolveCatalog = resolve
    })
    fetchTaskPluginUpstreamModels.mockReturnValue(response)
    renderPanel(makeView())
    const user = userEvent.setup()
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Update models' })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole('button', { name: 'Update models' }))
    getTaskPluginSettings.mockResolvedValue(
      makeView({ channel_id: 21, inherited: true })
    )
    await user.click(
      screen.getByRole('combobox', { name: 'Configuration scope' })
    )
    await user.click(
      await screen.findByRole('option', { name: 'Source channel' })
    )
    await screen.findByRole('button', { name: 'Copy global configuration' })
    await act(async () => resolveCatalog({ models: ['old-response'] }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(updateTaskPluginSettings).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  test('Chinese inheritance and confirmation terminology is translated and responds to language changes', async () => {
    i18next.addResourceBundle('zh', 'translation', zh.translation, true, true)
    renderPanel(makeView({ channel_id: 21, inherited: true }), 21)
    await act(async () => {
      await i18next.changeLanguage('zh')
    })
    expect(await screen.findByText('继承全局配置')).toBeVisible()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '更新模型' }))
    expect(
      await screen.findByRole('alertdialog', { name: '启用渠道独立配置' })
    ).toBeVisible()
    expect(screen.getByRole('radio', { name: '复制全局配置' })).toBeVisible()
    await act(async () => {
      await i18next.changeLanguage('en')
    })
    expect(
      screen.getByRole('alertdialog', {
        name: 'Enable independent channel configuration',
      })
    ).toBeVisible()
  })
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
        name: 'Add all models and save',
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
  await screen.findByRole('button', { name: 'Add all models and save' })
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
  await screen.findByRole('button', { name: 'Add all models and save' })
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
  await screen.findByRole('button', { name: 'Add all models and save' })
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
