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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { getChannels } from '@/features/channels/api'
import { parseChannelSettings } from '@/features/channels/lib/channel-utils'
import { handleServerError } from '@/lib/handle-server-error'
import { resolveLocalizedText } from '@/lib/localized-text'

import {
  fetchTaskPluginUpstreamModels,
  getTaskPluginSettings,
  resetTaskPluginSettings,
  updateTaskPluginSettings,
} from '../api'
import type {
  TaskPluginSettingsField,
  TaskPluginSettingsView,
  TaskPluginUpstreamModel,
} from '../types'

type TaskPluginSettingsPanelProps = {
  pluginKey: string
}

type SettingsDraft = Record<string, unknown>

type ModelEntry = {
  /** Stable row identity for React; it is never persisted. */
  id: number
  name: string
  upstream: string
  resolution: string
  description?: string
  enabled: boolean
}

type TierEntry = {
  description?: string
  id: number
  resolution: string
  upstream: string
  enabled: boolean
}

type FamilyEntry = {
  id: number
  name: string
  defaultResolution: string
  minSeconds?: number
  maxSeconds?: number
  tiers: TierEntry[]
}

let rowId = 0

function nextRowId(): number {
  rowId += 1
  return rowId
}

function readOptionalNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  return undefined
}

function readModels(value: unknown): ModelEntry[] {
  if (!Array.isArray(value)) return []
  const models: ModelEntry[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    models.push({
      id: nextRowId(),
      name: String(item.name ?? ''),
      upstream: String(item.upstream ?? ''),
      resolution: String(item.resolution ?? ''),
      description: String(item.description ?? ''),
      enabled: item.enabled !== false,
    })
  }
  return models
}

function readFamilies(value: unknown): FamilyEntry[] {
  if (!Array.isArray(value)) return []
  const families: FamilyEntry[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    const tiers: TierEntry[] = []
    for (const tierRaw of Array.isArray(item.tiers) ? item.tiers : []) {
      if (!tierRaw || typeof tierRaw !== 'object') continue
      const tier = tierRaw as Record<string, unknown>
      tiers.push({
        id: nextRowId(),
        resolution: String(tier.resolution ?? ''),
        description: String(tier.description ?? ''),
        upstream: String(tier.upstream ?? ''),
        enabled: tier.enabled !== false,
      })
    }
    families.push({
      id: nextRowId(),
      name: String(item.name ?? ''),
      defaultResolution: String(item.defaultResolution ?? ''),
      minSeconds: readOptionalNumber(item.minSeconds),
      maxSeconds: readOptionalNumber(item.maxSeconds),
      tiers,
    })
  }
  return families
}

function toModels(entries: ModelEntry[]): Record<string, unknown>[] {
  return entries
    .filter((entry) => entry.name.trim() && entry.upstream.trim())
    .map((entry) => ({
      name: entry.name.trim(),
      upstream: entry.upstream.trim(),
      ...(entry.resolution.trim()
        ? { resolution: entry.resolution.trim() }
        : {}),
      ...(entry.description?.trim()
        ? { description: entry.description.trim() }
        : {}),
      enabled: entry.enabled,
    }))
}

function toFamilies(entries: FamilyEntry[]): Record<string, unknown>[] {
  return entries
    .filter((entry) => entry.name.trim())
    .map((entry) => ({
      name: entry.name.trim(),
      ...(enabledDefaultResolution(entry).trim()
        ? { defaultResolution: enabledDefaultResolution(entry).trim() }
        : {}),
      ...(typeof entry.minSeconds === 'number'
        ? { minSeconds: entry.minSeconds }
        : {}),
      ...(typeof entry.maxSeconds === 'number'
        ? { maxSeconds: entry.maxSeconds }
        : {}),
      tiers: entry.tiers
        .filter((tier) => tier.resolution.trim() && tier.upstream.trim())
        .map((tier) => ({
          resolution: tier.resolution.trim(),
          upstream: tier.upstream.trim(),
          ...(tier.description?.trim()
            ? { description: tier.description.trim() }
            : {}),
          enabled: tier.enabled,
        })),
    }))
}

function fieldLabel(
  field: TaskPluginSettingsField,
  name: string,
  language: string
): string {
  return resolveLocalizedText(field.description, language || 'en') || name
}

export function TaskPluginSettingsPanel(props: TaskPluginSettingsPanelProps) {
  const settingsQuery = useQuery({
    queryKey: ['task-plugin-settings', props.pluginKey],
    queryFn: () => getTaskPluginSettings(props.pluginKey),
  })

  if (settingsQuery.isPending) return <LoadingState />
  if (settingsQuery.isError) {
    return (
      <ErrorState
        description={settingsQuery.error.message}
        onRetry={() => void settingsQuery.refetch()}
      />
    )
  }
  if (!settingsQuery.data) return <EmptyState />
  return (
    <TaskPluginSettingsEditor key={props.pluginKey} view={settingsQuery.data} />
  )
}

function TaskPluginSettingsEditor(props: { view: TaskPluginSettingsView }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<SettingsDraft>(() => ({
    ...props.view.settings,
  }))
  const [models, setModels] = useState<ModelEntry[]>(() =>
    readModels(props.view.settings.models)
  )
  const [families, setFamilies] = useState<FamilyEntry[]>(() =>
    readFamilies(props.view.settings.families)
  )

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['task-plugin-settings'] })
    queryClient.invalidateQueries({ queryKey: ['task-plugin'] })
    queryClient.invalidateQueries({ queryKey: ['task-plugins'] })
    queryClient.invalidateQueries({ queryKey: ['pricing'] })
  }

  const saveMutation = useMutation({
    mutationFn: () =>
      updateTaskPluginSettings(props.view.plugin_key, {
        ...draft,
        models: toModels(models),
        families: toFamilies(families),
      }),
    onSuccess: (view) => {
      setDraft({ ...view.settings })
      setModels(readModels(view.settings.models))
      setFamilies(readFamilies(view.settings.families))
      toast.success(t('Plugin settings saved'))
      invalidate()
    },
    onError: (error) => handleServerError(error),
  })

  const resetMutation = useMutation({
    mutationFn: () => resetTaskPluginSettings(props.view.plugin_key),
    onSuccess: (view) => {
      setDraft({ ...view.settings })
      setModels(readModels(view.settings.models))
      setFamilies(readFamilies(view.settings.families))
      toast.success(t('Plugin settings reset'))
      invalidate()
    },
    onError: (error) => handleServerError(error),
  })

  // Clearing the catalogue drops both the standalone rows and every family,
  // so the plugin publishes nothing until models are configured again.
  const clearModelsMutation = useMutation({
    mutationFn: () =>
      updateTaskPluginSettings(props.view.plugin_key, {
        ...draft,
        models: [],
        families: [],
      }),
    onSuccess: (view) => {
      setDraft({ ...view.settings })
      setModels([])
      setFamilies([])
      toast.success(t('Cleared all configured models'))
      invalidate()
    },
    onError: (error) => handleServerError(error),
  })

  const channelsQuery = useQuery({
    queryKey: ['task-plugin-settings-channels', props.view.plugin_key],
    queryFn: () => getChannels({ p: 1, page_size: 100 }),
  })
  // Only channels bound to this plugin can read its upstream catalogue; the
  // binding lives in the channel setting JSON.
  const channels = (channelsQuery.data?.data?.items ?? []).filter(
    (channel) =>
      parseChannelSettings(channel.setting)?.task_plugin_key ===
        props.view.plugin_key ||
      (
        parseChannelSettings(channel.setting)?.task_extend_plugin_keys ?? []
      ).includes(props.view.plugin_key)
  )
  const [syncChannel, setSyncChannel] = useState('')
  const [syncModels, setSyncModels] = useState<string[]>([])
  const [syncDetails, setSyncDetails] = useState<TaskPluginUpstreamModel[]>([])
  const [metadataWarning, setMetadataWarning] = useState('')
  const syncMutation = useMutation({
    mutationFn: (channelId: number) =>
      fetchTaskPluginUpstreamModels(props.view.plugin_key, channelId),
    onSuccess: (catalog) => {
      setSyncModels(catalog.models)
      setSyncDetails(catalog.model_details ?? [])
      setMetadataWarning(catalog.metadata_warning ?? '')
      toast.success(
        t('Fetched {{count}} upstream models', { count: catalog.models.length })
      )
    },
    onError: (error) => handleServerError(error),
  })

  const applySyncMutation = useMutation({
    mutationFn: (payload: { models: ModelEntry[]; added: number }) =>
      updateTaskPluginSettings(props.view.plugin_key, {
        ...draft,
        models: toModels(payload.models),
        families: toFamilies(families),
      }),
    onSuccess: (view, payload) => {
      setDraft({ ...view.settings })
      setModels(readModels(view.settings.models))
      setFamilies(readFamilies(view.settings.families))
      toast.success(
        t('Configured {{count}} fetched models', { count: payload.added })
      )
      invalidate()
    },
    onError: (error) => handleServerError(error),
  })

  const applySyncedModels = () => {
    const configured = new Set(
      models.map((entry) => entry.upstream.trim()).filter(Boolean)
    )
    const additions = syncModels
      .map((upstream) => upstream.trim())
      .filter((upstream) => upstream && !configured.has(upstream))
      .map((upstream) => ({
        id: nextRowId(),
        name: upstream,
        upstream,
        resolution: '',
        enabled: true,
        ...upstreamMetadata(syncDetails.find((item) => item.id === upstream)),
      }))
    if (additions.length === 0) {
      toast.info(t('All fetched models are already configured'))
      return
    }
    const next = [...models, ...additions]
    setModels(next)
    applySyncMutation.mutate({ models: next, added: additions.length })
  }

  const extraFields = Object.entries(props.view.schema?.fields ?? {}).filter(
    ([name]) => name !== 'models' && name !== 'families'
  )

  const addSyncedModel = (upstream: string) => {
    setModels((current) => {
      if (current.some((entry) => entry.upstream === upstream)) return current
      return [
        ...current,
        {
          id: nextRowId(),
          name: upstream,
          upstream,
          resolution: '',
          enabled: true,
          ...upstreamMetadata(syncDetails.find((item) => item.id === upstream)),
        },
      ]
    })
  }

  return (
    <div className='space-y-6'>
      {props.view.settings_error && (
        <div className='border-destructive/40 bg-destructive/5 text-destructive rounded-lg border p-3 text-sm'>
          {t('Stored settings could not be applied: {{error}}', {
            error: props.view.settings_error,
          })}
        </div>
      )}

      <section
        className='space-y-3 rounded-lg border p-3'
        aria-label={t('Sync upstream models')}
      >
        <div>
          <h3 className='text-sm font-medium'>{t('Sync upstream models')}</h3>
          <p className='text-muted-foreground text-xs'>
            {t(
              'Reads the model list a bound channel currently advertises, so new upstream names can be added above.'
            )}
          </p>
        </div>
        <div className='flex flex-wrap items-end gap-2'>
          <div className='min-w-56 flex-1 space-y-1'>
            <Label>{t('Channel')}</Label>
            <Combobox
              options={channels.map((channel) => ({
                value: String(channel.id),
                label: channel.name,
              }))}
              value={syncChannel}
              disabled={syncMutation.isPending}
              onValueChange={(value) => {
                setSyncChannel(value ?? '')
                setSyncModels([])
                setSyncDetails([])
                setMetadataWarning('')
              }}
              placeholder={t('Select a bound channel')}
              aria-label={t('Channel')}
            />
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={!syncChannel || syncMutation.isPending}
            onClick={() => syncMutation.mutate(Number(syncChannel))}
          >
            <RefreshCw aria-hidden='true' />
            {t('Fetch')}
          </Button>
        </div>
        {metadataWarning && (
          <p role='status' className='text-muted-foreground text-sm'>
            {t(metadataWarning)}
          </p>
        )}
        {syncModels.length > 0 && (
          <div className='space-y-2'>
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={
                  applySyncMutation.isPending ||
                  saveMutation.isPending ||
                  resetMutation.isPending
                }
                onClick={applySyncedModels}
              >
                <Plus aria-hidden='true' />
                {t('Configure all fetched models')}
              </Button>
              <span className='text-muted-foreground text-xs'>
                {t('Adds every fetched model row and saves the settings.')}
              </span>
            </div>
            <div className='flex flex-wrap gap-2'>
              {syncModels.map((model) => (
                <span
                  key={model}
                  className='flex items-center gap-1 rounded-md border px-2 py-1 text-xs'
                >
                  <span className='max-w-64 truncate font-mono'>{model}</span>
                  <CopyButton value={model} className='size-6' />
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    className='h-6 px-1'
                    onClick={() => addSyncedModel(model)}
                  >
                    <Plus aria-hidden='true' />
                  </Button>
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className='space-y-3' aria-label={t('Standalone models')}>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div>
            <h3 className='text-sm font-medium'>{t('Standalone models')}</h3>
            <p className='text-muted-foreground text-xs'>
              {t(
                'These entries are the complete standalone model list; remove a row to stop publishing that model.'
              )}
            </p>
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() =>
              setModels((current) => [
                ...current,
                {
                  id: nextRowId(),
                  name: '',
                  upstream: '',
                  resolution: '',
                  enabled: true,
                },
              ])
            }
          >
            <Plus aria-hidden='true' />
            {t('Add model')}
          </Button>
        </div>
        {models.length === 0 ? (
          <EmptyState title={t('No standalone models')} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Client model')}</TableHead>
                <TableHead>{t('Upstream model')}</TableHead>
                <TableHead>{t('Resolution')}</TableHead>
                <TableHead>{t('Parameter instructions')}</TableHead>
                <TableHead>{t('Enabled')}</TableHead>
                <TableHead className='text-right'>{t('Actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {models.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell>
                    <Input
                      aria-label={t('Client model')}
                      value={entry.name}
                      onChange={(event) =>
                        setModels((current) =>
                          current.map((item) =>
                            item.id === entry.id
                              ? { ...item, name: event.target.value }
                              : item
                          )
                        )
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <UpstreamModelField
                      models={syncModels}
                      details={syncDetails}
                      value={entry.upstream}
                      onValueChange={(upstream, detail) =>
                        setModels((current) =>
                          current.map((item) =>
                            item.id === entry.id
                              ? {
                                  ...item,
                                  upstream,
                                  name:
                                    item.name ||
                                    (syncModels.includes(upstream)
                                      ? upstream
                                      : ''),
                                  resolution:
                                    item.resolution ||
                                    upstreamMetadata(detail).resolution ||
                                    '',
                                  description:
                                    item.description ||
                                    detail?.description ||
                                    '',
                                }
                              : item
                          )
                        )
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      aria-label={t('Resolution')}
                      value={entry.resolution}
                      onChange={(event) =>
                        setModels((current) =>
                          current.map((item) =>
                            item.id === entry.id
                              ? { ...item, resolution: event.target.value }
                              : item
                          )
                        )
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <ParameterInstructionsField
                      upstream={syncDetails.find(
                        (item) => item.id === entry.upstream
                      )}
                      value={entry.description ?? ''}
                      onValueChange={(description) =>
                        setModels((current) =>
                          current.map((item) =>
                            item.id === entry.id
                              ? { ...item, description }
                              : item
                          )
                        )
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <Button
                      type='button'
                      variant={entry.enabled ? 'secondary' : 'ghost'}
                      size='sm'
                      aria-pressed={entry.enabled}
                      onClick={() =>
                        setModels((current) =>
                          current.map((item) =>
                            item.id === entry.id
                              ? { ...item, enabled: !item.enabled }
                              : item
                          )
                        )
                      }
                    >
                      {entry.enabled ? t('Enabled') : t('Disabled')}
                    </Button>
                  </TableCell>
                  <TableCell className='text-right'>
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      aria-label={t('Remove')}
                      onClick={() =>
                        setModels((current) =>
                          current.filter((item) => item.id !== entry.id)
                        )
                      }
                    >
                      <Trash2 aria-hidden='true' />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <section className='space-y-3' aria-label={t('Model families')}>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div>
            <h3 className='text-sm font-medium'>{t('Model families')}</h3>
            <p className='text-muted-foreground text-xs'>
              {t(
                'A family maps each resolution to its own upstream model. Turn a tier off to stop offering and billing it.'
              )}
            </p>
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() =>
              setFamilies((current) => [
                ...current,
                { id: nextRowId(), name: '', defaultResolution: '', tiers: [] },
              ])
            }
          >
            <Plus aria-hidden='true' />
            {t('Add family')}
          </Button>
        </div>
        {families.length === 0 ? (
          <EmptyState title={t('No model families')} />
        ) : (
          <div className='space-y-4'>
            {families.map((family) => (
              <div key={family.id} className='space-y-3 rounded-lg border p-3'>
                <div className='flex flex-wrap items-end gap-2'>
                  <div className='min-w-40 flex-1 space-y-1'>
                    <Label>{t('Family model')}</Label>
                    <Input
                      aria-label={t('Family model')}
                      value={family.name}
                      onChange={(event) =>
                        setFamilies((current) =>
                          current.map((item) =>
                            item.id === family.id
                              ? { ...item, name: event.target.value }
                              : item
                          )
                        )
                      }
                    />
                  </div>
                  <div className='min-w-40 flex-1 space-y-1'>
                    <Label>{t('Default resolution')}</Label>
                    <Combobox
                      aria-label={t('Default resolution')}
                      options={family.tiers
                        .filter((tier) => tier.enabled && tier.resolution)
                        .map((tier) => ({
                          value: tier.resolution,
                          label: tier.resolution,
                        }))}
                      value={enabledDefaultResolution(family)}
                      onValueChange={(value) =>
                        setFamilies((current) =>
                          current.map((item) =>
                            item.id === family.id
                              ? {
                                  ...item,
                                  defaultResolution: value ?? '',
                                }
                              : item
                          )
                        )
                      }
                    />
                  </div>
                  <div className='w-24 space-y-1'>
                    <Label>{t('Min seconds')}</Label>
                    <Input
                      type='number'
                      min={1}
                      aria-label={t('Min seconds')}
                      value={
                        family.minSeconds === undefined
                          ? ''
                          : String(family.minSeconds)
                      }
                      onChange={(event) => {
                        const value = event.target.value.trim()
                        const seconds = value === '' ? undefined : Number(value)
                        setFamilies((current) =>
                          current.map((item) =>
                            item.id === family.id
                              ? {
                                  ...item,
                                  minSeconds:
                                    seconds !== undefined &&
                                    Number.isFinite(seconds)
                                      ? seconds
                                      : undefined,
                                }
                              : item
                          )
                        )
                      }}
                    />
                  </div>
                  <div className='w-24 space-y-1'>
                    <Label>{t('Max seconds')}</Label>
                    <Input
                      type='number'
                      min={1}
                      aria-label={t('Max seconds')}
                      value={
                        family.maxSeconds === undefined
                          ? ''
                          : String(family.maxSeconds)
                      }
                      onChange={(event) => {
                        const value = event.target.value.trim()
                        const seconds = value === '' ? undefined : Number(value)
                        setFamilies((current) =>
                          current.map((item) =>
                            item.id === family.id
                              ? {
                                  ...item,
                                  maxSeconds:
                                    seconds !== undefined &&
                                    Number.isFinite(seconds)
                                      ? seconds
                                      : undefined,
                                }
                              : item
                          )
                        )
                      }}
                    />
                  </div>
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    aria-label={t('Remove')}
                    onClick={() =>
                      setFamilies((current) =>
                        current.filter((item) => item.id !== family.id)
                      )
                    }
                  >
                    <Trash2 aria-hidden='true' />
                  </Button>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('Resolution')}</TableHead>
                      <TableHead>{t('Upstream model')}</TableHead>
                      <TableHead>{t('Parameter instructions')}</TableHead>
                      <TableHead>{t('Enabled')}</TableHead>
                      <TableHead className='text-right'>
                        {t('Actions')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {family.tiers.map((tier) => (
                      <TableRow key={tier.id}>
                        <TableCell>
                          <Input
                            aria-label={t('Resolution')}
                            value={tier.resolution}
                            onChange={(event) =>
                              setFamilies((current) =>
                                current.map((item) =>
                                  item.id === family.id
                                    ? {
                                        ...item,
                                        tiers: item.tiers.map((entry) =>
                                          entry.id === tier.id
                                            ? {
                                                ...entry,
                                                resolution: event.target.value,
                                              }
                                            : entry
                                        ),
                                      }
                                    : item
                                )
                              )
                            }
                          />
                        </TableCell>
                        <TableCell>
                          <UpstreamModelField
                            models={syncModels}
                            details={syncDetails}
                            value={tier.upstream}
                            onValueChange={(upstream, detail) =>
                              setFamilies((current) =>
                                current.map((item) =>
                                  item.id === family.id
                                    ? {
                                        ...item,
                                        tiers: item.tiers.map((entry) =>
                                          entry.id === tier.id
                                            ? {
                                                ...entry,
                                                upstream,
                                                resolution:
                                                  entry.resolution ||
                                                  upstreamMetadata(detail)
                                                    .resolution ||
                                                  '',
                                                description:
                                                  entry.description ||
                                                  detail?.description ||
                                                  '',
                                              }
                                            : entry
                                        ),
                                      }
                                    : item
                                )
                              )
                            }
                          />
                        </TableCell>
                        <TableCell>
                          <ParameterInstructionsField
                            upstream={syncDetails.find(
                              (item) => item.id === tier.upstream
                            )}
                            value={tier.description ?? ''}
                            onValueChange={(description) =>
                              setFamilies((current) =>
                                current.map((item) =>
                                  item.id === family.id
                                    ? {
                                        ...item,
                                        tiers: item.tiers.map((entry) =>
                                          entry.id === tier.id
                                            ? { ...entry, description }
                                            : entry
                                        ),
                                      }
                                    : item
                                )
                              )
                            }
                          />
                        </TableCell>
                        <TableCell>
                          <Button
                            type='button'
                            variant={tier.enabled ? 'secondary' : 'ghost'}
                            size='sm'
                            aria-pressed={tier.enabled}
                            onClick={() =>
                              setFamilies((current) =>
                                current.map((item) =>
                                  item.id === family.id
                                    ? {
                                        ...item,
                                        tiers: item.tiers.map((entry) =>
                                          entry.id === tier.id
                                            ? {
                                                ...entry,
                                                enabled: !entry.enabled,
                                              }
                                            : entry
                                        ),
                                      }
                                    : item
                                )
                              )
                            }
                          >
                            {tier.enabled ? t('Enabled') : t('Disabled')}
                          </Button>
                        </TableCell>
                        <TableCell className='text-right'>
                          <Button
                            type='button'
                            variant='ghost'
                            size='sm'
                            aria-label={t('Remove')}
                            onClick={() =>
                              setFamilies((current) =>
                                current.map((item) =>
                                  item.id === family.id
                                    ? {
                                        ...item,
                                        tiers: item.tiers.filter(
                                          (entry) => entry.id !== tier.id
                                        ),
                                      }
                                    : item
                                )
                              )
                            }
                          >
                            <Trash2 aria-hidden='true' />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    <TableRow>
                      <TableCell colSpan={5}>
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          onClick={() =>
                            setFamilies((current) =>
                              current.map((item) =>
                                item.id === family.id
                                  ? {
                                      ...item,
                                      tiers: [
                                        ...item.tiers,
                                        {
                                          id: nextRowId(),
                                          resolution: '',
                                          upstream: '',
                                          enabled: true,
                                        },
                                      ],
                                    }
                                  : item
                              )
                            )
                          }
                        >
                          <Plus aria-hidden='true' />
                          {t('Add tier')}
                        </Button>
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            ))}
          </div>
        )}
      </section>

      {extraFields.length > 0 && (
        <section className='space-y-3' aria-label={t('Other settings')}>
          <h3 className='text-sm font-medium'>{t('Other settings')}</h3>
          {extraFields.map(([name, field]) => (
            <SettingsScalarField
              key={name}
              name={name}
              field={field}
              value={draft[name]}
              onChange={(value) =>
                setDraft((current) => ({ ...current, [name]: value }))
              }
            />
          ))}
        </section>
      )}

      {props.view.derived_models && props.view.derived_models.length > 0 && (
        <section className='space-y-2' aria-label={t('Configured models')}>
          <h3 className='text-sm font-medium'>{t('Configured models')}</h3>
          <p className='text-muted-foreground text-xs'>
            {t(
              'Every model published by this configuration needs its own price before it can be called.'
            )}
          </p>
          <div className='flex flex-wrap gap-2'>
            {props.view.derived_models.map((model) => (
              <Badge key={model} variant='secondary' className='font-mono'>
                {model}
              </Badge>
            ))}
          </div>
        </section>
      )}

      <div className='flex flex-wrap items-center justify-end gap-2'>
        <Button
          type='button'
          variant='outline'
          className='text-destructive'
          disabled={
            clearModelsMutation.isPending ||
            saveMutation.isPending ||
            resetMutation.isPending ||
            (models.length === 0 && families.length === 0)
          }
          onClick={() => clearModelsMutation.mutate()}
        >
          <Trash2 aria-hidden='true' />
          {t('Clear all configured models')}
        </Button>
        <Button
          type='button'
          variant='ghost'
          disabled={resetMutation.isPending || saveMutation.isPending}
          onClick={() => resetMutation.mutate()}
        >
          <RotateCcw aria-hidden='true' />
          {t('Reset to defaults')}
        </Button>
        <Button
          type='button'
          disabled={saveMutation.isPending || resetMutation.isPending}
          onClick={() => saveMutation.mutate()}
        >
          {t('Save')}
        </Button>
      </div>
    </div>
  )
}

function SettingsScalarField(props: {
  name: string
  field: TaskPluginSettingsField
  value: unknown
  onChange: (value: unknown) => void
}) {
  const { t, i18n } = useTranslation()
  const label = fieldLabel(props.field, props.name, i18n.language)
  if (props.field.type === 'boolean') {
    const checked = props.value === true
    return (
      <div className='flex items-center justify-between gap-2'>
        <Label>{label}</Label>
        <Button
          type='button'
          variant={checked ? 'secondary' : 'ghost'}
          size='sm'
          aria-pressed={checked}
          onClick={() => props.onChange(!checked)}
        >
          {checked ? t('Enabled') : t('Disabled')}
        </Button>
      </div>
    )
  }
  if (props.field.type === 'enum') {
    return (
      <div className='space-y-1'>
        <Label>{label}</Label>
        <Combobox
          options={(props.field.enum ?? []).map((value) => ({
            value,
            label: value,
          }))}
          value={typeof props.value === 'string' ? props.value : ''}
          onValueChange={(value) => props.onChange(value ?? '')}
          aria-label={label}
        />
      </div>
    )
  }
  if (props.field.type === 'number') {
    return (
      <div className='space-y-1'>
        <Label>{label}</Label>
        <Input
          type='number'
          aria-label={label}
          min={props.field.minimum}
          max={props.field.maximum}
          value={typeof props.value === 'number' ? String(props.value) : ''}
          onChange={(event) => {
            const text = event.target.value.trim()
            props.onChange(text === '' ? undefined : Number(text))
          }}
        />
      </div>
    )
  }
  return (
    <div className='space-y-1'>
      <Label>{label}</Label>
      <Input
        aria-label={label}
        value={typeof props.value === 'string' ? props.value : ''}
        maxLength={props.field.maxLength}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </div>
  )
}

function upstreamMetadata(detail: TaskPluginUpstreamModel | undefined): {
  resolution?: string
  description?: string
} {
  if (!detail) return {}
  const resolution =
    !detail.resolution_conflict && detail.resolutions.length === 1
      ? detail.resolutions[0]
      : undefined
  return {
    ...(resolution ? { resolution } : {}),
    ...(detail.description ? { description: detail.description } : {}),
  }
}

function UpstreamModelField(props: {
  models: string[]
  details: TaskPluginUpstreamModel[]
  value: string
  onValueChange: (
    value: string,
    detail: TaskPluginUpstreamModel | undefined
  ) => void
}) {
  const { t } = useTranslation()
  const detail = props.details.find((item) => item.id === props.value)
  return (
    <div className='min-w-48 space-y-1'>
      <Combobox
        aria-label={t('Upstream model')}
        allowCustomValue
        options={props.models.map((id) => ({
          value: id,
          label: id,
          description: props.details.find((item) => item.id === id)
            ?.description,
        }))}
        value={props.value}
        onValueChange={(value) =>
          props.onValueChange(
            value ?? '',
            props.details.find((item) => item.id === value)
          )
        }
        placeholder={t('Search or enter an upstream model')}
      />
      {detail?.resolution_conflict && (
        <p role='status' className='text-xs text-amber-700 dark:text-amber-300'>
          {t(
            'Model name and description disagree on resolution. Please confirm it manually.'
          )}
        </p>
      )}
      {detail?.resolution_source === 'model_name' && (
        <p className='text-muted-foreground text-xs'>
          {t('Resolution inferred from the model name; verify before saving.')}
        </p>
      )}
    </div>
  )
}

function ParameterInstructionsField(props: {
  upstream?: TaskPluginUpstreamModel
  value: string
  onValueChange: (value: string) => void
}) {
  const { t } = useTranslation()
  return (
    <div className='min-w-48 space-y-1'>
      <Textarea
        aria-label={t('Parameter instructions')}
        maxLength={1024}
        value={props.value}
        onChange={(event) => props.onValueChange(event.target.value)}
      />
      {props.upstream?.description &&
        props.upstream.description !== props.value && (
          <Button
            type='button'
            variant='ghost'
            size='xs'
            onClick={() =>
              props.onValueChange(props.upstream?.description ?? '')
            }
          >
            {t('Use upstream parameter instructions')}
          </Button>
        )}
    </div>
  )
}

function enabledDefaultResolution(family: FamilyEntry): string {
  const enabled = family.tiers.filter(
    (tier) => tier.enabled && tier.resolution.trim()
  )
  if (enabled.some((tier) => tier.resolution === family.defaultResolution))
    return family.defaultResolution
  return enabled[0]?.resolution ?? ''
}
