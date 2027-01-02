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

import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Combobox } from '@/components/ui/combobox'
import { useIsMobile } from '@/hooks/use-mobile'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { getMeaiccChannels, type MeaiccFacets } from '../lib/meaicc-pricing'
import type { PricingModel } from '../types'

export function MeaiccCatalogControls(props: {
  models: PricingModel[]
  groups: string[]
  groupRatio: Record<string, number>
  group: string
  onGroupChange: (value: string) => void
  facets: MeaiccFacets
  onFacetsChange: (value: MeaiccFacets) => void
}) {
  const { t, i18n } = useTranslation()
  const isMobile = useIsMobile()
  const [filtersOpen, setFiltersOpen] = useState(false)
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const resolutions = [
    ...new Set(
      props.models.flatMap((model) =>
        getMeaiccChannels(model, props.group).flatMap((channel) =>
          channel.resolutions
            .filter((row) => row.enabled)
            .map((row) => row.resolution)
        )
      )
    ),
  ].sort()
  return (
    <section
      aria-label={t('Meaicc model filters')}
      className='bg-card space-y-3 rounded-xl border p-3'
    >
      <div className='grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4'>
        <div className='min-w-0 space-y-1'>
          <p className='text-muted-foreground text-xs'>{t('Group')}</p>
          <Combobox
            aria-label={t('Pricing group')}
            value={props.group}
            options={[
              { value: 'all', label: t('All groups · overview') },
              ...props.groups.map((group) => ({
                value: group,
                label: `${group} · ${props.groupRatio[group] ?? 1}×`,
              })),
            ]}
            onValueChange={(value) => {
              if (value) props.onGroupChange(value)
            }}
          />
        </div>
        <Collapsible
          className='min-w-0 sm:col-span-2 xl:col-span-3'
          open={!isMobile || filtersOpen}
          onOpenChange={setFiltersOpen}
        >
          {isMobile && (
            <CollapsibleTrigger
              render={<Button type='button' variant='outline' size='sm' />}
            >
              {t('Filter')}
            </CollapsibleTrigger>
          )}
          <CollapsibleContent>
            <div className='grid gap-3 pt-3 sm:grid-cols-3 sm:pt-0'>
              <div className='min-w-0 space-y-1'>
                <p className='text-muted-foreground text-xs'>
                  {t('Output modality')}
                </p>
                <Combobox
                  aria-label={t('Output modality')}
                  value={props.facets.modality}
                  options={[
                    { value: 'all', label: t('All') },
                    { value: 'video', label: t('Video') },
                    { value: 'image', label: t('Image') },
                    { value: 'text', label: t('Text') },
                    { value: 'audio', label: t('Audio') },
                  ]}
                  onValueChange={(value) => {
                    if (value) {
                      props.onFacetsChange({ ...props.facets, modality: value })
                    }
                  }}
                />
              </div>
              <div className='min-w-0 space-y-1'>
                <p className='text-muted-foreground text-xs'>
                  {t('Resolution')}
                </p>
                <Combobox
                  aria-label={t('Resolution')}
                  value={props.facets.resolution}
                  options={[
                    { value: 'all', label: t('All') },
                    ...resolutions.map((value) => ({ value, label: value })),
                  ]}
                  onValueChange={(value) => {
                    if (value) {
                      props.onFacetsChange({
                        ...props.facets,
                        resolution: value,
                      })
                    }
                  }}
                />
              </div>
              <div className='min-w-0 space-y-1'>
                <p className='text-muted-foreground text-xs'>
                  {t('Reference media')}
                </p>
                <Combobox
                  aria-label={t('Reference media')}
                  value={props.facets.reference}
                  options={[
                    { value: 'all', label: t('All') },
                    { value: 'image', label: t('Reference images') },
                    { value: 'video', label: t('Reference videos') },
                    { value: 'audio', label: t('Reference audio') },
                  ]}
                  onValueChange={(value) => {
                    if (value) {
                      props.onFacetsChange({
                        ...props.facets,
                        reference: value,
                      })
                    }
                  }}
                />
              </div>
            </div>
          </CollapsibleContent>
        </Collapsible>
      </div>
      <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs'>
        <p>
          {props.group === 'all'
            ? t('Select a group to view channel prices')
            : t('Effective group multiplier: {{ratio}}×', {
                ratio: formatNumber(props.groupRatio[props.group] ?? 1, locale),
              })}
        </p>
        {Object.values(props.facets).some((value) => value !== 'all') && (
          <Button
            variant='ghost'
            size='sm'
            onClick={() =>
              props.onFacetsChange({
                modality: 'all',
                resolution: 'all',
                reference: 'all',
              })
            }
          >
            {t('Reset filters')}
          </Button>
        )}
      </div>
    </section>
  )
}
