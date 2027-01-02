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
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import { Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useId, useRef, useState, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import { StaticDataTable } from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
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
import type { Channel } from '@/features/channels/types'
import { formatTimestamp } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import {
  fetchTaskPluginUpstreamModels,
  getTaskPluginSettings,
  getTaskPluginUpstreamModels,
  resetTaskPluginSettings,
  updateTaskPluginSettings,
} from '../api'
import {
  duplicateResolution,
  editField,
  selectUpstream,
  upstreamMetadata,
  type ModelEntry,
  type FamilyEntry,
  type TierEntry,
} from '../lib/model-catalog'
import type { TaskPluginSettingsView, TaskPluginUpstreamModel } from '../types'
import { ModelUpdatePreview } from './model-update-preview'
import { SettingsScalarField } from './settings-scalar-field'

type TaskPluginSettingsPanelProps = {
  pluginKey: string
  channelId?: number
}

type SettingsDraft = Record<string, unknown>

type CatalogDraft = {
  settings: SettingsDraft
  models: ModelEntry[]
  families: FamilyEntry[]
}

type CatalogAction =
  | { kind: 'update' }
  | { kind: 'add'; upstream: string }
  | { kind: 'add-all' }

let rowId = 0

function nextRowId(): number {
  rowId += 1
  return rowId
}

function readOptionalNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  return undefined
}

function readSyncFields(row: SettingsDraft) {
  return {
    duration: String(row.duration ?? ''),
    defaultSeconds: readOptionalNumber(row.defaultSeconds),
    sourceChannel: readOptionalNumber(row.sourceChannel),
    syncedFields:
      typeof row.syncedFields === 'string' ? row.syncedFields : undefined,
  }
}

function syncFields(row: TierEntry) {
  return {
    ...(row.duration?.trim() ? { duration: row.duration.trim() } : {}),
    ...(row.defaultSeconds !== undefined
      ? { defaultSeconds: row.defaultSeconds }
      : {}),
    ...(row.sourceChannel
      ? {
          sourceChannel: row.sourceChannel,
          syncedFields: row.syncedFields ?? '',
        }
      : {}),
  }
}

function readModels(value: unknown): ModelEntry[] {
  if (!Array.isArray(value)) return []
  const models: ModelEntry[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    models.push({
      id: nextRowId(),
      ...readSyncFields(item),
      name: String(item.name ?? ''),
      reference_media: item.reference_media as
        | Record<string, unknown>
        | undefined,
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
        ...readSyncFields(tier),
        resolution: String(tier.resolution ?? ''),
        description: String(tier.description ?? ''),
        upstream: String(tier.upstream ?? ''),
        enabled: tier.enabled !== false,
      })
    }
    families.push({
      id: nextRowId(),
      name: String(item.name ?? ''),
      reference_media: item.reference_media as
        | Record<string, unknown>
        | undefined,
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
      ...(entry.reference_media
        ? { reference_media: entry.reference_media }
        : {}),
      ...syncFields(entry),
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
      ...(entry.reference_media
        ? { reference_media: entry.reference_media }
        : {}),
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
          ...syncFields(tier),
          upstream: tier.upstream.trim(),
          ...(tier.description?.trim()
            ? { description: tier.description.trim() }
            : {}),
          enabled: tier.enabled,
        })),
    }))
}

export function TaskPluginSettingsPanel(props: TaskPluginSettingsPanelProps) {
  const { t } = useTranslation()
  const [scope, setScope] = useState(
    props.channelId ? String(props.channelId) : ''
  )
  const [pendingScope, setPendingScope] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const scopeBusy =
    useIsMutating({
      mutationKey: ['task-plugin-settings', props.pluginKey, scope],
    }) > 0
  const channelsQuery = useQuery({
    queryKey: ['task-plugin-settings-scopes', props.pluginKey],
    queryFn: async () => {
      const channels = new Map<number, Channel>()
      let received = 0
      for (let page = 1; ; page++) {
        const response = requireServerSuccess(
          await getChannels({ p: page, page_size: 100 })
        )
        const items = response.data?.items ?? []
        for (const channel of items) {
          const settings = parseChannelSettings(channel.setting)
          if (
            settings?.task_plugin_key === props.pluginKey ||
            settings?.task_extend_plugin_keys?.includes(props.pluginKey)
          ) {
            channels.set(channel.id, channel)
          }
        }
        received += items.length
        const total = response.data?.total
        if (!items.length || (typeof total === 'number' && received >= total)) {
          break
        }
        if (items.length < (response.data?.page_size || 100)) break
      }
      return [...channels.values()]
    },
  })
  const settingsQuery = useQuery({
    queryKey: ['task-plugin-settings', props.pluginKey, scope],
    queryFn: () =>
      scope
        ? getTaskPluginSettings(props.pluginKey, Number(scope))
        : getTaskPluginSettings(props.pluginKey),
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
    <div className='space-y-4'>
      {props.pluginKey === 'meaicc' && !props.channelId && (
        <div className='space-y-1'>
          <Label>{t('Configuration scope')}</Label>
          <Combobox
            disabled={scopeBusy}
            aria-label={t('Configuration scope')}
            value={scope || 'global'}
            options={[
              { value: 'global', label: t('Global defaults') },
              ...(channelsQuery.data ?? []).map((channel) => ({
                value: String(channel.id),
                label: channel.name,
              })),
            ]}
            onValueChange={(value) => {
              const next = value === 'global' ? '' : (value ?? '')
              if (next === scope) return
              if (dirty) setPendingScope(next)
              else setScope(next)
            }}
          />
        </div>
      )}
      <TaskPluginSettingsEditor
        key={`${props.pluginKey}:${scope}`}
        view={settingsQuery.data}
        channelsQuery={channelsQuery}
        dirty={dirty}
        onDirtyChange={setDirty}
      />
      <ConfirmDialog
        open={pendingScope !== null}
        onOpenChange={(open) => {
          if (!open) setPendingScope(null)
        }}
        title={t('Discard unsaved changes?')}
        desc={t('Switching configuration scope will discard unsaved changes.')}
        handleConfirm={() => {
          setScope(pendingScope ?? '')
          setPendingScope(null)
          setDirty(false)
        }}
      />
    </div>
  )
}

function TaskPluginSettingsEditor(props: {
  view: TaskPluginSettingsView
  channelsQuery: UseQueryResult<Channel[], Error>
  dirty: boolean
  onDirtyChange: (dirty: boolean) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const inheritanceId = useId()
  const [savedView, setSavedView] = useState(props.view)
  const [draft, setDraftState] = useState<SettingsDraft>(() => ({
    ...props.view.settings,
  }))
  const [models, setModelsState] = useState<ModelEntry[]>(() =>
    readModels(props.view.settings.models)
  )
  const [families, setFamiliesState] = useState<FamilyEntry[]>(() =>
    readFamilies(props.view.settings.families)
  )

  const setModels = (next: SetStateAction<ModelEntry[]>) => {
    props.onDirtyChange(true)
    setModelsState(next)
  }
  const setFamilies = (next: SetStateAction<FamilyEntry[]>) => {
    props.onDirtyChange(true)
    setFamiliesState(next)
  }
  const setDraft = (next: SetStateAction<SettingsDraft>) => {
    props.onDirtyChange(true)
    setDraftState(next)
  }

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['task-plugin-settings'] })
    queryClient.invalidateQueries({ queryKey: ['task-plugin'] })
    queryClient.invalidateQueries({ queryKey: ['task-plugins'] })
    queryClient.invalidateQueries({ queryKey: ['pricing'] })
    queryClient.invalidateQueries({
      queryKey: ['dashboard', 'overview', 'user-models'],
    })
    queryClient.invalidateQueries({ queryKey: ['task-plugin-options'] })
  }

  const meaicc = props.view.plugin_key === 'meaicc'
  const [preview, setPreview] = useState(false)
  const [search, setSearch] = useState('')
  const [independent, setIndependent] = useState(!props.view.inherited)
  const [pendingAction, setPendingAction] = useState<CatalogAction | null>(null)
  const [configurationStart, setConfigurationStart] = useState('copy')
  const [restoreOpen, setRestoreOpen] = useState(false)
  const inherited = Boolean(props.view.channel_id && !independent)
  const mutationKey = [
    'task-plugin-settings',
    props.view.plugin_key,
    props.view.channel_id ? String(props.view.channel_id) : '',
  ]
  const saveMutation = useMutation({
    mutationKey,
    mutationFn: (next: CatalogDraft) =>
      updateTaskPluginSettings(
        props.view.plugin_key,
        {
          ...next.settings,
          models: toModels(next.models),
          families: toFamilies(next.families),
        },
        props.view.channel_id
      ),
    onSuccess: (view) => {
      props.onDirtyChange(false)
      setSavedView(view)
      setIndependent(!view.inherited)
      setPreview(false)
      setDraftState({ ...view.settings })
      setModelsState(readModels(view.settings.models))
      setFamiliesState(readFamilies(view.settings.families))
      toast.success(t('Plugin settings saved'))
      invalidate()
    },
    onError: (error) => handleServerError(error),
  })

  const resetMutation = useMutation({
    mutationKey,
    mutationFn: () =>
      resetTaskPluginSettings(props.view.plugin_key, props.view.channel_id),
    onSuccess: (view) => {
      props.onDirtyChange(false)
      setSavedView(view)
      setRestoreOpen(false)
      setIndependent(!view.inherited)
      setDraftState({ ...view.settings })
      setModelsState(readModels(view.settings.models))
      setFamiliesState(readFamilies(view.settings.families))
      toast.success(t('Plugin settings reset'))
      invalidate()
    },
    onError: (error) => handleServerError(error),
  })

  // Clearing the catalogue drops both the standalone rows and every family,
  // so the plugin publishes nothing until models are configured again.
  const clearModelsMutation = useMutation({
    mutationKey,
    mutationFn: () =>
      updateTaskPluginSettings(
        props.view.plugin_key,
        {
          ...draft,
          models: [],
          families: [],
        },
        props.view.channel_id
      ),
    onSuccess: (view) => {
      props.onDirtyChange(false)
      setSavedView(view)
      setIndependent(true)
      setDraftState({ ...view.settings })
      setModelsState([])
      setFamiliesState([])
      toast.success(t('Cleared all configured models'))
      invalidate()
    },
    onError: (error) => handleServerError(error),
  })

  const channels = props.channelsQuery.data ?? []
  const [chosenChannel, setSyncChannel] = useState('')
  const syncChannel =
    (props.view.channel_id ? String(props.view.channel_id) : chosenChannel) ||
    (meaicc && channels.length === 1 ? String(channels[0]?.id ?? '') : '')
  const channel = Number(syncChannel)
  const activeChannel = useRef<number | null>(channel)
  useEffect(() => {
    activeChannel.current = channel
    return () => {
      activeChannel.current = null
    }
  }, [channel])
  const channelOptions = channels.map((item) => ({
    value: String(item.id),
    label: item.name,
  }))
  if (
    props.view.channel_id &&
    !channelOptions.some((item) => item.value === syncChannel)
  ) {
    channelOptions.push({
      value: syncChannel,
      label: t('Channel ID: {{id}}', { id: channel }),
    })
  }
  const channelName =
    channelOptions.find((item) => item.value === syncChannel)?.label ?? ''
  const catalogKey = ['plugin-catalog', props.view.plugin_key, channel]
  const savedQuery = useQuery({
    queryKey: catalogKey,
    queryFn: () => getTaskPluginUpstreamModels(props.view.plugin_key, channel),
    enabled: meaicc && channel > 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const catalog = savedQuery.data
  const syncModels = catalog?.models ?? []
  const metadataWarning = catalog?.metadata_warning
  const syncDetails = new Map<string, TaskPluginUpstreamModel>()
  for (const id of syncModels) syncDetails.set(id, { id, resolutions: [] })
  for (const detail of catalog?.model_details ?? []) {
    syncDetails.set(detail.id, detail)
  }
  const upstreamOptions = Array.from(syncDetails.values(), (item) => ({
    value: item.id,
    label: item.id,
    description: [item.resolutions.join(' / '), item.duration, item.description]
      .filter(Boolean)
      .join(' · '),
  }))
  const syncMutation = useMutation({
    mutationFn: async (request: { channel: number; update: boolean }) => {
      await queryClient.cancelQueries({
        queryKey: ['plugin-catalog', props.view.plugin_key, request.channel],
      })
      return fetchTaskPluginUpstreamModels(
        props.view.plugin_key,
        request.channel
      )
    },
    onSuccess: (data, request) => {
      queryClient.setQueryData(
        ['plugin-catalog', props.view.plugin_key, request.channel],
        data
      )
      if (activeChannel.current !== request.channel) return
      setSearch('')
      toast.success(
        t('Fetched {{count}} upstream models', { count: data.models.length })
      )
      if (request.update && !data.metadata_warning) setPreview(true)
    },
    onError: (error) => handleServerError(error),
  })

  const save = (
    nextModels: ModelEntry[],
    nextFamilies: FamilyEntry[],
    settings = draft
  ) => {
    if (meaicc && nextFamilies.some(duplicateResolution)) {
      toast.error(t('Duplicate resolution'))
      return
    }
    if (
      meaicc &&
      nextFamilies.some((family) =>
        family.tiers.some(
          (tier) => tier.upstream.trim() && !tier.resolution.trim()
        )
      )
    ) {
      toast.error(t('Select a resolution before saving.'))
      return
    }
    saveMutation.mutate({
      settings,
      models: nextModels,
      families: nextFamilies,
    })
  }
  const newModel = (upstream: string) => {
    const row = {
      id: nextRowId(),
      name: upstream,
      upstream,
      resolution: '',
      enabled: true,
    }
    const detail = syncDetails.get(upstream)
    if (!meaicc || !detail || !catalog?.model_details?.length) return row
    return { ...selectUpstream(row, upstream, detail, channel), name: upstream }
  }
  const applySyncedModels = (base: CatalogDraft) => {
    const configured = new Set([
      ...base.models.map((row) => row.name.trim()),
      ...base.families.map((row) => row.name.trim()),
      ...[
        ...base.models,
        ...base.families.flatMap((family) => family.tiers),
      ].map((row) => row.upstream.trim()),
    ])
    const additions = syncModels
      .map((upstream) => upstream.trim())
      .filter((upstream) => upstream && !configured.has(upstream))
      .map(newModel)
    if (additions.length === 0) {
      toast.info(t('All fetched models are already configured'))
      return
    }
    const next = [...base.models, ...additions]
    setModels(next)
    save(next, base.families, base.settings)
  }

  const busy =
    saveMutation.isPending ||
    resetMutation.isPending ||
    clearModelsMutation.isPending
  const editingDisabled = inherited || busy || syncMutation.isPending
  const filtered = [...syncDetails.values()].filter((item) =>
    [item.id, ...item.resolutions, item.description, item.duration]
      .join(' ')
      .toLowerCase()
      .includes(search.trim().toLowerCase())
  )
  const extraFields = Object.entries(props.view.schema?.fields ?? {}).filter(
    ([name]) =>
      name !== 'models' &&
      name !== 'families' &&
      !(
        meaicc &&
        [
          'reference_media',
          'input_images_enabled',
          'input_videos_enabled',
          'input_audios_enabled',
        ].includes(name)
      )
  )

  const beginIndependent = (empty: boolean): CatalogDraft => {
    const base = {
      settings: { ...draft },
      models: empty ? [] : models,
      families: empty ? [] : families,
    }
    setIndependent(true)
    setModelsState(base.models)
    setFamiliesState(base.families)
    props.onDirtyChange(true)
    return base
  }

  const runCatalogAction = (action: CatalogAction, base: CatalogDraft) => {
    if (action.kind === 'update') {
      syncMutation.mutate({ channel, update: true })
      return
    }
    if (action.kind === 'add-all') {
      applySyncedModels(base)
      return
    }
    if (base.models.some((entry) => entry.upstream === action.upstream)) return
    setModels([...base.models, newModel(action.upstream)])
  }

  const requestCatalogAction = (action: CatalogAction) => {
    if (busy || syncMutation.isPending || savedQuery.isFetching) return
    if (inherited) {
      setConfigurationStart('copy')
      setPendingAction(action)
      return
    }
    runCatalogAction(action, { settings: draft, models, families })
  }

  const discardIndependentDraft = () => {
    setIndependent(false)
    setDraftState({ ...savedView.settings })
    setModelsState(readModels(savedView.settings.models))
    setFamiliesState(readFamilies(savedView.settings.families))
    setPreview(false)
    props.onDirtyChange(false)
  }

  let actionDescription = t(
    'Add this upstream model to the draft. Changes take effect after saving.'
  )
  let actionConfirmText = t('Continue and add')
  if (pendingAction?.kind === 'update') {
    actionDescription = t(
      'Fetch upstream models and preview changes. Changes take effect after saving.'
    )
    actionConfirmText = t('Continue and preview')
  } else if (pendingAction?.kind === 'add-all') {
    actionDescription = t(
      'Add missing upstream models and immediately save this channel configuration, including other unsaved changes.'
    )
    actionConfirmText = t('Add and save')
  }

  return (
    <div className='space-y-6'>
      {props.view.channel_id && (
        <div className='space-y-2'>
          <div className='flex flex-wrap items-center gap-2'>
            <Badge>
              {independent
                ? t('Independent channel configuration')
                : t('Inherit global configuration')}
            </Badge>
            {props.dirty && (
              <Badge variant='outline'>{t('Unsaved changes')}</Badge>
            )}
            {!independent && (
              <>
                <Button
                  type='button'
                  variant='outline'
                  disabled={busy || syncMutation.isPending}
                  onClick={() => beginIndependent(false)}
                >
                  {t('Copy global configuration')}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  disabled={busy || syncMutation.isPending}
                  onClick={() => beginIndependent(true)}
                >
                  {t('Start with empty configuration')}
                </Button>
              </>
            )}
            {independent && savedView.inherited && (
              <Button
                type='button'
                variant='outline'
                disabled={busy || syncMutation.isPending}
                onClick={discardIndependentDraft}
              >
                {t('Discard independent configuration draft')}
              </Button>
            )}
            {independent && !savedView.inherited && (
              <Button
                type='button'
                variant='outline'
                disabled={busy || syncMutation.isPending}
                onClick={() => setRestoreOpen(true)}
              >
                {t('Restore global inheritance')}
              </Button>
            )}
          </div>
          {inherited && (
            <p
              id={inheritanceId}
              role='status'
              className='rounded-lg border p-3 text-sm'
            >
              {t(
                'This channel inherits global settings. Fetch and inspect upstream models freely; choose Copy global configuration or Start with empty configuration to edit.'
              )}
            </p>
          )}
          {independent && savedView.inherited && (
            <p role='status' className='text-muted-foreground text-sm'>
              {t(
                'Changes take effect after saving. This channel still uses global settings.'
              )}
            </p>
          )}
        </div>
      )}
      <ConfirmDialog
        open={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open) setPendingAction(null)
        }}
        title={t('Enable independent channel configuration')}
        desc={
          <div className='space-y-2'>
            <p>{channelName}</p>
            <p>{actionDescription}</p>
          </div>
        }
        confirmText={actionConfirmText}
        handleConfirm={() => {
          if (!pendingAction || busy || syncMutation.isPending) return
          const action = pendingAction
          const base = beginIndependent(configurationStart === 'empty')
          setPendingAction(null)
          runCatalogAction(action, base)
        }}
      >
        <RadioGroup
          aria-label={t('Configuration starting point')}
          value={configurationStart}
          onValueChange={(value) => {
            if (value === 'copy' || value === 'empty') {
              setConfigurationStart(value)
            }
          }}
        >
          <Label>
            <RadioGroupItem value='copy' />
            {t('Copy global configuration')}
          </Label>
          <p className='text-muted-foreground text-sm'>
            {t(
              'Use the displayed global settings as the starting point for this channel.'
            )}
          </p>
          <Label>
            <RadioGroupItem value='empty' />
            {t('Start with empty configuration')}
          </Label>
          <p className='text-muted-foreground text-sm'>
            {t(
              'Clear standalone models and model families while keeping other settings.'
            )}
          </p>
        </RadioGroup>
      </ConfirmDialog>
      <ConfirmDialog
        open={restoreOpen}
        onOpenChange={setRestoreOpen}
        title={t('Restore global inheritance')}
        desc={t(
          'This removes the saved channel configuration and unsaved changes. The channel will use global settings immediately.'
        )}
        confirmText={t('Restore global inheritance')}
        destructive
        isLoading={resetMutation.isPending}
        handleConfirm={() => resetMutation.mutate()}
      />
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
              options={channelOptions}
              value={syncChannel}
              disabled={
                busy ||
                syncMutation.isPending ||
                Boolean(props.view.channel_id) ||
                pendingAction !== null
              }
              onValueChange={(value) => {
                setSyncChannel(value ?? '')
                setSearch('')
              }}
              placeholder={t('Select a bound channel')}
              aria-label={t('Channel')}
            />
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={
              !syncChannel ||
              syncMutation.isPending ||
              savedQuery.isFetching ||
              busy
            }
            onClick={() => syncMutation.mutate({ channel, update: false })}
          >
            <RefreshCw aria-hidden='true' />
            {meaicc ? t('Fetch models') : t('Fetch')}
          </Button>
          {meaicc && (
            <Button
              type='button'
              size='sm'
              disabled={
                !channel ||
                syncMutation.isPending ||
                savedQuery.isFetching ||
                busy
              }
              onClick={() => requestCatalogAction({ kind: 'update' })}
            >
              {t('Update models')}
            </Button>
          )}
          {(savedQuery.isFetching || syncMutation.isPending) && (
            <LoadingState />
          )}
          {props.channelsQuery.isPending && <LoadingState />}
          {props.channelsQuery.isError && (
            <ErrorState
              description={props.channelsQuery.error.message}
              onRetry={() => void props.channelsQuery.refetch()}
            />
          )}
          {props.channelsQuery.isSuccess &&
            !channels.length &&
            !props.view.channel_id && (
              <EmptyState title={t('No bound channels')} />
            )}
          {savedQuery.isError && (
            <ErrorState
              description={savedQuery.error.message}
              onRetry={() => void savedQuery.refetch()}
            />
          )}
          {preview && (
            <ModelUpdatePreview
              channel={channel}
              models={models}
              families={families}
              details={syncDetails}
              busy={busy}
              close={() => setPreview(false)}
              save={save}
            />
          )}
          {catalog?.fetched_at && (
            <p className='text-muted-foreground text-xs'>
              {t('Last updated')} {formatTimestamp(catalog.fetched_at)} ·{' '}
              {t('Fetched {{count}} upstream models', {
                count: syncModels.length,
              })}
            </p>
          )}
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
                  clearModelsMutation.isPending ||
                  saveMutation.isPending ||
                  resetMutation.isPending ||
                  syncMutation.isPending ||
                  savedQuery.isFetching
                }
                onClick={() => requestCatalogAction({ kind: 'add-all' })}
              >
                <Plus aria-hidden='true' />
                {t('Add all models and save')}
              </Button>
              <span className='text-muted-foreground text-xs'>
                {t('Adds every fetched model row and saves the settings.')}
              </span>
            </div>
            <Input
              aria-label={t('Search models')}
              placeholder={t('Search models')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <StaticDataTable
              className='max-h-72 overflow-auto'
              data={filtered}
              getRowKey={(item) => item.id}
              columns={[
                {
                  id: 'id',
                  header: t('Upstream model'),
                  cell: (item) => (
                    <div className='flex items-center gap-1'>
                      {item.id}
                      <CopyButton value={item.id} />
                    </div>
                  ),
                },
                {
                  id: 'resolution',
                  header: t('Resolution'),
                  cell: (item) => item.resolutions.join(' / ') || '—',
                },
                {
                  id: 'duration',
                  header: t('Supported duration'),
                  cell: (item) =>
                    item.model_resolutions
                      ?.map(
                        (option) =>
                          option.duration &&
                          [option.resolution, option.duration]
                            .filter(Boolean)
                            .join(' · ')
                      )
                      .filter(Boolean)
                      .join(' · ') ||
                    item.duration ||
                    '—',
                },
                {
                  id: 'description',
                  header: t('Parameter instructions'),
                  cell: (item) => (
                    <div className='max-w-96 min-w-40 break-words whitespace-pre-wrap'>
                      {item.description || '—'}
                      {Boolean(item.request_parameters?.length) && (
                        <details>
                          <summary>{t('View details')}</summary>
                          {item.request_parameters?.map((p) => (
                            <div key={p.name}>
                              {[
                                p.name,
                                p.type,
                                p.enum?.join(' / '),
                                p.min != null && `≥ ${String(p.min)}`,
                                p.max != null && `≤ ${String(p.max)}`,
                                p.default != null &&
                                  `${t('Default')} ${String(p.default)}`,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          ))}
                        </details>
                      )}
                    </div>
                  ),
                },
                {
                  id: 'add',
                  header: t('Actions'),
                  cell: (item) => (
                    <Button
                      type='button'
                      size='sm'
                      variant='ghost'
                      disabled={
                        busy || syncMutation.isPending || savedQuery.isFetching
                      }
                      onClick={() =>
                        requestCatalogAction({ kind: 'add', upstream: item.id })
                      }
                    >
                      {t('Add to model list')}
                    </Button>
                  ),
                },
              ]}
            />
            {filtered.length === 0 && (
              <EmptyState title={t('No matching models')} />
            )}
          </div>
        )}
        {catalog && syncModels.length === 0 && (
          <EmptyState title={t('No upstream models')} />
        )}
      </section>

      <fieldset
        className='min-w-0 space-y-6'
        disabled={editingDisabled}
        aria-describedby={inherited ? inheritanceId : undefined}
      >
        <section className='space-y-3' aria-label={t('Standalone models')}>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div>
              <h3 className='flex items-center gap-2 text-sm font-medium'>
                {t('Standalone models')}
                {inherited && <Badge variant='outline'>{t('Read only')}</Badge>}
              </h3>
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
                  {meaicc && <TableHead>{t('Supported duration')}</TableHead>}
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
                    <MappingCells
                      disabled={editingDisabled}
                      options={upstreamOptions}
                      row={entry}
                      channel={channel}
                      meaicc={meaicc}
                      details={syncDetails}
                      onChange={(row) =>
                        setModels((current) =>
                          current.map((item) =>
                            item.id === entry.id
                              ? {
                                  ...row,
                                  name:
                                    item.name ||
                                    (syncDetails.has(row.upstream)
                                      ? row.upstream
                                      : ''),
                                }
                              : item
                          )
                        )
                      }
                    />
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
              <h3 className='flex items-center gap-2 text-sm font-medium'>
                {t('Model families')}
                {inherited && <Badge variant='outline'>{t('Read only')}</Badge>}
              </h3>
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
                  {
                    id: nextRowId(),
                    name: '',
                    defaultResolution: '',
                    tiers: [],
                  },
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
                <div
                  key={family.id}
                  className='space-y-3 rounded-lg border p-3'
                >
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
                        disabled={editingDisabled}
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
                          const seconds =
                            value === '' ? undefined : Number(value)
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
                          const seconds =
                            value === '' ? undefined : Number(value)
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
                        <TableHead>{t('Upstream model')}</TableHead>
                        <TableHead>{t('Resolution')}</TableHead>
                        {meaicc && (
                          <TableHead>{t('Supported duration')}</TableHead>
                        )}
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
                          <MappingCells
                            disabled={editingDisabled}
                            options={upstreamOptions}
                            row={tier}
                            channel={channel}
                            meaicc={meaicc}
                            details={syncDetails}
                            fallback={
                              family.minSeconds && family.maxSeconds
                                ? `${family.minSeconds}-${family.maxSeconds}s`
                                : undefined
                            }
                            onChange={(row) =>
                              setFamilies((current) =>
                                current.map((item) =>
                                  item.id === family.id
                                    ? {
                                        ...item,
                                        tiers: item.tiers.map((value) =>
                                          value.id === row.id ? row : value
                                        ),
                                      }
                                    : item
                                )
                              )
                            }
                          />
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
                        <TableCell colSpan={meaicc ? 6 : 5}>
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
                            {meaicc ? t('Add resolution') : t('Add tier')}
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
            <h3 className='flex items-center gap-2 text-sm font-medium'>
              {t('Other settings')}
              {inherited && <Badge variant='outline'>{t('Read only')}</Badge>}
            </h3>
            {extraFields.map(([name, field]) => (
              <SettingsScalarField
                key={name}
                name={name}
                field={field}
                disabled={editingDisabled}
                value={draft[name]}
                onChange={(value) =>
                  setDraft((current) => ({ ...current, [name]: value }))
                }
              />
            ))}
          </section>
        )}

        {savedView.derived_models && savedView.derived_models.length > 0 && (
          <section className='space-y-2' aria-label={t('Configured models')}>
            <h3 className='text-sm font-medium'>{t('Configured models')}</h3>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Every model published by this configuration needs its own price before it can be called.'
              )}
            </p>
            <div className='flex flex-wrap gap-2'>
              {savedView.derived_models.map((model) => (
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
          {!props.view.channel_id && (
            <Button
              type='button'
              variant='ghost'
              disabled={resetMutation.isPending || saveMutation.isPending}
              onClick={() => resetMutation.mutate()}
            >
              <RotateCcw aria-hidden='true' />
              {t('Reset to defaults')}
            </Button>
          )}
          <Button
            type='button'
            disabled={saveMutation.isPending || resetMutation.isPending}
            onClick={() => save(models, families)}
          >
            {t('Save')}
          </Button>
        </div>
      </fieldset>
    </div>
  )
}

function MappingCells(props: {
  disabled: boolean
  options: { value: string; label: string; description: string }[]
  row: TierEntry
  details: Map<string, TaskPluginUpstreamModel>
  channel: number
  meaicc: boolean
  onChange: (row: TierEntry) => void
  fallback?: string
}) {
  const { t } = useTranslation()
  const row = props.row
  const selected = props.details.get(row.upstream)
  const detail =
    row.sourceChannel && row.sourceChannel !== props.channel
      ? undefined
      : selected
  const data = upstreamMetadata(detail, row.resolution)
  return (
    <>
      <TableCell>
        <div className='min-w-48 space-y-1'>
          <Combobox
            disabled={props.disabled}
            aria-label={t('Upstream model')}
            allowCustomValue
            options={props.options}
            value={row.upstream}
            onValueChange={(value) => {
              const upstream = value ?? ''
              if (!props.meaicc) {
                props.onChange({ ...row, upstream })
                return
              }
              props.onChange(
                selectUpstream(
                  row,
                  upstream,
                  props.details.get(upstream),
                  props.channel
                )
              )
            }}
            placeholder={t('Search or enter an upstream model')}
          />
          {detail?.resolution_conflict && (
            <p
              role='status'
              className='text-xs text-amber-700 dark:text-amber-300'
            >
              {t(
                'Model name and description disagree on resolution. Please confirm it manually.'
              )}
            </p>
          )}
          {detail?.resolution_source === 'model_name' && (
            <p className='text-muted-foreground text-xs'>
              {t(
                'Resolution inferred from the model name; verify before saving.'
              )}
            </p>
          )}
          {detail?.duration_conflict && (
            <p role='status'>{t('Review required')}</p>
          )}
          {props.channel > 0 &&
            row.sourceChannel === props.channel &&
            !detail && <p role='status'>{t('Missing upstream')}</p>}
        </div>
      </TableCell>
      <TableCell>
        <Combobox
          disabled={props.disabled}
          className='min-w-24'
          aria-label={t('Resolution')}
          allowCustomValue
          value={row.resolution}
          options={(detail?.resolutions ?? []).map((value) => ({
            value,
            label: value,
          }))}
          onValueChange={(value) => {
            const resolution = value ?? ''
            let next = editField(row, 'resolution', resolution)
            if (detail?.resolutions.includes(resolution)) {
              const meta = upstreamMetadata(detail, resolution)
              for (const field of [
                'duration',
                'description',
                'defaultSeconds',
              ] as const) {
                if (row.syncedFields?.split(',').includes(field)) {
                  next = { ...next, [field]: meta[field] }
                }
              }
              next.syncedFields = [
                ...new Set([
                  ...(next.syncedFields?.split(',').filter(Boolean) ?? []),
                  'resolution',
                ]),
              ].join(',')
            }
            props.onChange(next)
          }}
        />
      </TableCell>
      {props.meaicc && (
        <TableCell>
          <div className='min-w-32 space-y-1'>
            <Input
              aria-label={t('Supported duration')}
              placeholder={props.fallback || '—'}
              maxLength={128}
              value={row.duration ?? ''}
              onChange={(event) =>
                props.onChange(editField(row, 'duration', event.target.value))
              }
            />
            <Label className='text-muted-foreground text-xs'>
              {t('Default duration (seconds)')}
              <Input
                className='h-7 w-20'
                type='number'
                min={1}
                max={3600}
                value={row.defaultSeconds ?? ''}
                onChange={(event) =>
                  props.onChange(
                    editField(
                      row,
                      'defaultSeconds',
                      event.target.value
                        ? Number(event.target.value)
                        : undefined
                    )
                  )
                }
              />
            </Label>
          </div>
        </TableCell>
      )}
      <TableCell>
        <div className='min-w-48 space-y-1'>
          <Textarea
            aria-label={t('Parameter instructions')}
            maxLength={1024}
            value={row.description ?? ''}
            onChange={(event) =>
              props.onChange(editField(row, 'description', event.target.value))
            }
          />
          {data.description && data.description !== row.description && (
            <Button
              type='button'
              variant='ghost'
              size='xs'
              onClick={() =>
                props.onChange({
                  ...row,
                  description: data.description,
                  syncedFields: [
                    ...new Set([
                      ...(row.syncedFields?.split(',') ?? []),
                      'description',
                    ]),
                  ].join(','),
                })
              }
            >
              {t('Use upstream parameter instructions')}
            </Button>
          )}
        </div>
      </TableCell>
    </>
  )
}

function enabledDefaultResolution(family: FamilyEntry): string {
  const enabled = family.tiers.filter(
    (tier) => tier.enabled && tier.resolution.trim()
  )
  if (enabled.some((tier) => tier.resolution === family.defaultResolution)) {
    return family.defaultResolution
  }
  return enabled[0]?.resolution ?? ''
}
