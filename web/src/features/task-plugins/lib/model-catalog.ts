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
import type { TaskPluginUpstreamModel } from '../types'

export type TierEntry = {
  id: number
  upstream: string
  resolution: string
  description?: string
  duration?: string
  defaultSeconds?: number
  sourceChannel?: number
  // Only untouched fields follow subsequent pulls. Legacy rows start protected.
  syncedFields?: string
  enabled: boolean
}

export type ModelEntry = TierEntry & { name: string; reference_media?: Record<string, unknown> }
export type FamilyEntry = {
  reference_media?: Record<string, unknown>
  id: number
  name: string
  defaultResolution: string
  minSeconds?: number
  maxSeconds?: number
  tiers: TierEntry[]
}

export const fields = [
  'resolution',
  'duration',
  'defaultSeconds',
  'description',
] as const
export type SyncField = (typeof fields)[number]
export type Scope = Record<
  SyncField | 'standalone' | 'families' | 'overwrite',
  boolean
>

export function normalizedResolution(value: string) {
  const raw = value.trim().toLowerCase().replace(/\s*p$/, '')
  if (raw === '4k' || Number(raw) === 2160) return '4k'
  return /^\d+$/.test(raw) ? `${Number(raw)}p` : raw
}

export function duplicateResolution(family: FamilyEntry) {
  const values = family.tiers
    .map((tier) => normalizedResolution(tier.resolution))
    .filter(Boolean)
  return new Set(values).size !== values.length
}

function supportsDefault(duration: string, seconds?: number) {
  if (!duration || seconds === undefined) return true
  const value = duration.trim().toLowerCase().replace(/s$/, '')
  if (value.startsWith('≤')) return seconds <= Number(value.slice(1))
  if (value.includes('-')) {
    const [min, max] = value.split('-')
    return seconds >= Number(min) && seconds <= Number(max)
  }
  return value.split('/').map(Number).includes(seconds)
}

export function upstreamMetadata(
  detail?: TaskPluginUpstreamModel,
  selected = ''
) {
  const options = detail?.resolutions ?? []
  const resolution =
    options.find(
      (value) => normalizedResolution(value) === normalizedResolution(selected)
    ) ||
    (!detail?.resolution_conflict && options.length === 1 ? options[0] : '')
  const variants =
    detail?.model_resolutions?.filter(
      (row) =>
        normalizedResolution(row.resolution) ===
        normalizedResolution(resolution)
    ) ?? []
  const variant = variants.length === 1 ? variants[0] : undefined
  const duration = variant?.duration || detail?.duration || ''
  const description = variant?.description || detail?.description || ''
  const defaultSeconds = supportsDefault(duration, detail?.default_seconds)
    ? detail?.default_seconds
    : undefined
  return { resolution, duration, description, defaultSeconds }
}

export function selectUpstream(
  row: TierEntry,
  upstream: string,
  detail: TaskPluginUpstreamModel | undefined,
  channel: number
) {
  if (!detail) {
    if (!row.sourceChannel) return { ...row, upstream }
    return {
      ...row,
      upstream,
      resolution: '',
      duration: '',
      description: '',
      defaultSeconds: undefined,
      sourceChannel: undefined,
      syncedFields: undefined,
    }
  }
  const data = upstreamMetadata(detail, row.resolution)
  return {
    ...row,
    ...data,
    upstream,
    sourceChannel: channel,
    syncedFields: fields.join(','),
  }
}

export function editField(
  row: TierEntry,
  key: SyncField,
  value: string | number | undefined
) {
  return {
    ...row,
    [key]: value,
    syncedFields: row.syncedFields
      ?.split(',')
      .filter((field) => field !== key)
      .join(','),
  }
}

export type Change = {
  name: string
  field: SyncField | 'missing' | 'conflict' | 'protected'
  before: string
  after: string
}
export function planUpdate(
  models: ModelEntry[],
  families: FamilyEntry[],
  details: Map<string, TaskPluginUpstreamModel>,
  channel: number,
  scope: Scope
) {
  const changes: Change[] = []
  const merge = (row: TierEntry, name: string): TierEntry => {
    if (!row.upstream || (row.sourceChannel && row.sourceChannel !== channel)) {
      return row
    }
    const detail = details.get(row.upstream.trim())
    if (!detail) {
      changes.push({ name, field: 'missing', before: row.upstream, after: '' })
      return row
    }
    const values = upstreamMetadata(detail, row.resolution)
    const start = changes.length
    const synced = new Set(row.syncedFields?.split(',').filter(Boolean))
    let next = row
    if (
      detail.resolution_conflict ||
      (detail.resolutions.length > 1 && !values.resolution) ||
      detail.duration_conflict
    ) {
      changes.push({
        name,
        field: 'conflict',
        before: row.resolution,
        after: detail.resolutions.join(' / '),
      })
      return row
    }
    for (const key of fields) {
      const value = values[key]
      if (!scope[key] || !value || row[key] === value) continue
      const before = String(row[key] ?? '')
      if (
        !scope.overwrite &&
        !synced.has(key) &&
        (before || row.sourceChannel)
      ) {
        changes.push({ name, field: 'protected', before, after: String(value) })
        continue
      }
      if (!row.sourceChannel) {
        for (const field of fields) {
          if (!row[field]) synced.add(field)
        }
      }
      synced.add(key)
      changes.push({ name, field: key, before, after: String(value) })
      next = {
        ...next,
        [key]: value,
        sourceChannel: channel,
        syncedFields: [...synced].join(','),
      }
    }
    if (
      next !== row &&
      !supportsDefault(next.duration ?? '', next.defaultSeconds)
    ) {
      changes.splice(start, changes.length - start, {
        name,
        field: 'conflict',
        before: `${String(next.defaultSeconds)}s`,
        after: next.duration ?? '',
      })
      return row
    }
    return next
  }
  const nextModels = scope.standalone
    ? models.map((row) => ({ ...merge(row, row.name), name: row.name }))
    : models
  const nextFamilies = scope.families
    ? families.map((family) => {
        const start = changes.length
        const tiers = family.tiers.map((row) =>
          merge(row, `${family.name} · ${row.resolution}`)
        )
        if (
          duplicateResolution({ ...family, tiers }) ||
          family.tiers.some(
            (row, i) =>
              row.resolution === family.defaultResolution &&
              tiers[i]?.resolution !== row.resolution
          )
        ) {
          changes.splice(start, changes.length - start, {
            name: family.name,
            field: 'conflict',
            before: family.defaultResolution,
            after: tiers.map((row) => row.resolution).join(' / '),
          })
          return family
        }
        return { ...family, tiers }
      })
    : families
  return { models: nextModels, families: nextFamilies, changes }
}
