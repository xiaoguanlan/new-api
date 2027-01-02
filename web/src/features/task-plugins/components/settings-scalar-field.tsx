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
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { resolveLocalizedText } from '@/lib/localized-text'

import type { TaskPluginSettingsField } from '../types'

export function SettingsScalarField(props: {
  name: string
  field: TaskPluginSettingsField
  value: unknown
  onChange: (value: unknown) => void
  inherited?: unknown
  disabled?: boolean
}) {
  const { t, i18n } = useTranslation()
  const label =
    resolveLocalizedText(props.field.description, i18n.language || 'en') ||
    props.name
  const inherited =
    props.inherited && typeof props.inherited === 'object'
      ? (props.inherited as Record<string, unknown>)
      : {}
  if (props.field.type === 'object') {
    const value =
      props.value && typeof props.value === 'object'
        ? (props.value as Record<string, unknown>)
        : {}
    return (
      <fieldset
        disabled={props.disabled}
        className='space-y-3 rounded-lg border p-3'
      >
        <legend className='px-1 text-sm font-medium'>{label}</legend>
        {Object.entries(props.field.fields ?? {}).map(([name, field]) => (
          <SettingsScalarField
            key={name}
            name={name}
            field={field}
            disabled={props.disabled}
            value={value[name]}
            inherited={inherited[name]}
            onChange={(next) => props.onChange({ ...value, [name]: next })}
          />
        ))}
      </fieldset>
    )
  }
  if (props.field.type === 'boolean') {
    const checked =
      (props.value ?? props.inherited ?? props.field.default) === true
    return (
      <div className='flex items-center justify-between gap-2'>
        <Label>{label}</Label>
        <div className='flex items-center gap-2'>
          <Button
            disabled={props.disabled}
            type='button'
            variant={checked ? 'secondary' : 'ghost'}
            size='sm'
            aria-pressed={checked}
            onClick={() => props.onChange(!checked)}
          >
            {checked ? t('Enabled') : t('Disabled')}
          </Button>
          {props.inherited !== undefined && props.value !== undefined && (
            <Button
              disabled={props.disabled}
              type='button'
              size='sm'
              variant='ghost'
              onClick={() => props.onChange(undefined)}
            >
              {t('Inherit')}
            </Button>
          )}
        </div>
      </div>
    )
  }
  if (props.field.type === 'enum') {
    return (
      <div className='space-y-1'>
        <Label>{label}</Label>
        <Combobox
          disabled={props.disabled}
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
          disabled={props.disabled}
          type='number'
          aria-label={label}
          min={props.field.minimum}
          max={props.field.maximum}
          value={typeof props.value === 'number' ? String(props.value) : ''}
          placeholder={String(props.inherited ?? props.field.default ?? '')}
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
        disabled={props.disabled}
        aria-label={label}
        value={typeof props.value === 'string' ? props.value : ''}
        maxLength={props.field.maxLength}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </div>
  )
}
