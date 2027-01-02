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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StaticDataTable } from '@/components/data-table'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'

import {
  fields,
  planUpdate,
  type ModelEntry,
  type FamilyEntry,
  type Scope,
} from '../lib/model-catalog'
import type { TaskPluginUpstreamModel } from '../types'

export function ModelUpdatePreview(props: {
  models: ModelEntry[]
  families: FamilyEntry[]
  details: Map<string, TaskPluginUpstreamModel>
  channel: number
  busy: boolean
  close: () => void
  save: (models: ModelEntry[], families: FamilyEntry[]) => void
}) {
  const { t } = useTranslation()
  const [scope, setScope] = useState<Scope>({
    standalone: true,
    families: true,
    resolution: true,
    duration: true,
    defaultSeconds: true,
    description: true,
    overwrite: false,
  })
  const plan = planUpdate(
    props.models,
    props.families,
    props.details,
    props.channel,
    scope
  )
  const fieldLabels = {
    resolution: t('Resolution'),
    duration: t('Supported duration'),
    defaultSeconds: t('Default duration (seconds)'),
    description: t('Parameter instructions'),
  }
  const options = {
    standalone: t('Standalone models'),
    families: t('Model families'),
    ...fieldLabels,
    overwrite: t('Overwrite manual edits'),
  }
  const statuses = {
    ...fieldLabels,
    missing: t('Missing upstream'),
    conflict: t('Review required'),
    protected: t('Manual value kept'),
  }
  const count = plan.changes.filter((change) =>
    fields.some((field) => field === change.field)
  ).length
  return (
    <ConfirmDialog
      open
      title={t('Update models')}
      desc={t('Review changes before saving the current configuration.')}
      className='sm:max-w-3xl'
      onOpenChange={(open) => {
        if (!open && !props.busy) props.close()
      }}
      confirmText={`${t('Save changes')} (${count})`}
      disabled={!count}
      isLoading={props.busy}
      handleConfirm={() => props.save(plan.models, plan.families)}
    >
      <div className='max-h-[60vh] min-w-0 space-y-4 overflow-auto'>
        <div className='flex flex-wrap gap-3'>
          {(Object.keys(options) as (keyof Scope)[]).map((key) => (
            <Label key={key}>
              <Checkbox
                checked={scope[key]}
                onCheckedChange={(checked) =>
                  setScope({ ...scope, [key]: Boolean(checked) })
                }
              />
              {options[key]}
            </Label>
          ))}
        </div>
        {!plan.changes.length ? (
          <p>
            {props.models.length === 0 && props.families.length === 0
              ? t(
                  'No configured models to update. Add models to the model list first.'
                )
              : t('No changes')}
          </p>
        ) : (
          <StaticDataTable
            data={plan.changes}
            columns={[
              { id: 'name', header: t('Model'), cell: (row) => row.name },
              {
                id: 'field',
                header: t('Field'),
                cell: (row) => statuses[row.field],
              },
              {
                id: 'before',
                header: t('Current value'),
                cell: (row) => (
                  <span className='block max-w-56 break-words whitespace-pre-wrap'>
                    {row.before || '—'}
                  </span>
                ),
              },
              {
                id: 'after',
                header: t('Upstream value'),
                cell: (row) => (
                  <span className='block max-w-56 break-words whitespace-pre-wrap'>
                    {row.after || '—'}
                  </span>
                ),
              },
            ]}
          />
        )}
      </div>
    </ConfirmDialog>
  )
}
