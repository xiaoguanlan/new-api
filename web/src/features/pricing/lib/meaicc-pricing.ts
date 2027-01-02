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
import type { PricingChannel, PricingModel } from '../types'
import {
  splitBillingExprAndRequestRules,
  type ParsedTaskTier,
} from './billing-expr'
import {
  getTaskMatrixDisplayTiers,
  getTaskPricingDisplayTiers,
} from './task-matrix-display'

export function hasMeaiccPricing(model: PricingModel): boolean {
  return Boolean(model.has_channel_pricing || model.channel_pricing?.length)
}

export function getMeaiccChannels(
  model: PricingModel,
  group: string
): PricingChannel[] {
  return (model.channel_pricing ?? []).filter(
    (channel) =>
      !channel.stale &&
      (group === 'all' ||
        channel.enable_groups.includes(group) ||
        channel.enable_groups.includes('all'))
  )
}

export type MeaiccFacets = {
  modality: string
  resolution: string
  reference: string
}

export function filterMeaiccModels(
  models: PricingModel[],
  group: string,
  facets: MeaiccFacets
): PricingModel[] {
  if (Object.values(facets).every((value) => value === 'all')) return models
  return models.filter((model) =>
    getMeaiccChannels(model, group).some((channel) => {
      let modalities = model.output_modalities ?? []
      if (
        modalities.length === 0 &&
        channel.billing_usage_schema.seconds?.unit === 'second'
      ) {
        modalities = ['video']
      }
      if (
        facets.modality !== 'all' &&
        !modalities.includes(
          facets.modality as 'video' | 'image' | 'text' | 'audio'
        )
      ) {
        return false
      }
      return channel.resolutions.some((row) => {
        if (
          !row.enabled ||
          (facets.resolution !== 'all' && row.resolution !== facets.resolution)
        ) {
          return false
        }
        if (facets.reference === 'all') return true
        const rule =
          row.reference_media[facets.reference as 'image' | 'video' | 'audio']
        return (
          rule?.enabled !== false &&
          rule?.maxCount !== 0 &&
          (rule?.enabled === true || (rule?.maxCount ?? 0) > 0)
        )
      })
    })
  )
}

export function withMeaiccChannel(
  model: PricingModel,
  channel: PricingChannel,
  group: string
): PricingModel {
  return {
    ...model,
    billing_expr: channel.billing_expr,
    billing_mode: channel.billing_mode,
    billing_usage_schema: channel.billing_usage_schema,
    billing_usage_examples: undefined,
    billing_plugin_variants: undefined,
    request_parameters: channel.request_parameters,
    enable_groups: [group],
    model_resolutions: channel.resolutions.map((row) => ({
      ...row,
      plugin_key: 'meaicc',
      plugin_name: channel.channel_name,
    })),
  }
}

export type MeaiccResolutionPrice = {
  resolution: PricingChannel['resolutions'][number]
  tier?: ParsedTaskTier
}

/** Only expand recognized, complete enum matrices or explicitly labeled tiers.
 * Never guess the resolution covered by an ambiguous fallback expression. */
export function getMeaiccResolutionPrices(
  channel: PricingChannel,
  model?: PricingModel
): MeaiccResolutionPrice[] {
  const split = splitBillingExprAndRequestRules(channel.billing_expr)
  let tiers: ParsedTaskTier[] = []
  if (
    channel.billing_mode === 'tiered_expr' &&
    !split.requestRuleExpr?.trim()
  ) {
    tiers =
      getTaskMatrixDisplayTiers(
        split.billingExpr,
        channel.billing_usage_schema
      ) ??
      getTaskPricingDisplayTiers(
        split.billingExpr,
        channel.billing_usage_schema
      )
  }
  if (
    !channel.billing_expr &&
    channel.billing_mode === 'ratio' &&
    model?.quota_type === 1 &&
    typeof model.model_price === 'number' &&
    Number.isFinite(model.model_price) &&
    model.model_price >= 0
  ) {
    tiers = [
      {
        label: 'base',
        conditions: [],
        constant: model.model_price,
        unitPrices: {},
      },
    ]
  }
  const ambiguous =
    tiers.length > 1 &&
    tiers.some(
      (tier) =>
        !tier.conditions.some((condition) => condition.field === 'resolution')
    )
  if (ambiguous) tiers = []
  return channel.resolutions.flatMap((resolution) => {
    const matches = tiers.filter((tier) => {
      const condition = tier.conditions.find(
        (item) => item.field === 'resolution'
      )
      return (
        (!condition || condition.value === resolution.resolution) &&
        Number.isFinite(tier.constant) &&
        tier.constant >= 0 &&
        Object.entries(tier.unitPrices).every(
          ([key, price]) =>
            Boolean(channel.billing_usage_schema[key]?.unit) &&
            Number.isFinite(price) &&
            price >= 0
        )
      )
    })
    if (matches.length === 0) return [{ resolution }]
    return matches.map((tier) => ({ resolution, tier }))
  })
}
