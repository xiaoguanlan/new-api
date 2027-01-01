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
// ----------------------------------------------------------------------------
// Pricing Types
// ----------------------------------------------------------------------------

export type PricingVendor = {
  id: number
  name: string
  icon?: string
  description?: string
}

export type BillingUsageUnit = 'second' | 'count' | 'token' | 'credit'

export type BillingUsageFieldSchema = {
  type?: 'number' | 'boolean'
  unit?: BillingUsageUnit
  unitLabel?: string | Record<string, string>
  enum?: string[]
  enumLabels?: Record<string, string | Record<string, string>>
  description?: string | Record<string, string>
}

export type BillingUsageSchema = Record<string, BillingUsageFieldSchema>

// One usage field's enum values that the price table no longer accepts.
// "hidden" keeps the row visible in the editor; "deleted" removes it. Both
// reject requests.
export type BillingUsageHiddenState = 'hidden' | 'deleted'

export type ModelUsageHidden = Record<
  string,
  Record<string, BillingUsageHiddenState>
>

export type BillingUsageExample = {
  label: string
  facts: Record<string, string | number>
}

export type BillingPluginVariant = {
  plugin_key: string
  plugin_name: string
  icon?: string
  billing_expr: string
  billing_mode?: 'ratio' | 'tiered_expr'
  billing_usage_schema: BillingUsageSchema
  billing_usage_examples?: BillingUsageExample[]
}

export type RequestParameterType =
  | 'string'
  | 'integer'
  | 'number'
  | 'boolean'
  | 'enum'
  | 'object'
  | 'array'

/**
 * One client request member a task-plugin model accepts. Display-only: the
 * gateway never validates a relay request against it.
 */
export type RequestParameter = {
  name: string
  type: RequestParameterType
  required?: boolean
  description?: string | Record<string, string>
  default?: unknown
  enum?: string[]
  min?: number
  max?: number
  minLength?: number
  maxLength?: number
}

export type ModelResolution = {
  reference_media?: ReferenceMediaRules
  duration?: string
  plugin_key: string
  plugin_name: string
  resolution: string
  description?: string
  enabled: boolean
}

export type PricingModel = {
  has_channel_pricing?: boolean
  other_channel_groups?: string[]
  channel_pricing?: PricingChannel[]
  model_resolutions?: ModelResolution[]
  billing_plugin_variants?: BillingPluginVariant[]
  id: number
  model_name: string
  description?: string
  icon?: string
  vendor_id?: number
  vendor_name?: string
  vendor_icon?: string
  vendor_description?: string
  quota_type: number
  model_ratio: number
  completion_ratio: number
  model_price?: number
  cache_ratio?: number | null
  create_cache_ratio?: number | null
  image_ratio?: number | null
  audio_ratio?: number | null
  audio_completion_ratio?: number | null
  enable_groups: string[]
  tags?: string
  supported_endpoint_types?: string[]
  key?: string
  group_ratio?: Record<string, number>
  /** Billing mode (e.g. "tiered_expr") used to flag dynamic pricing */
  billing_mode?: string
  /** Raw expression describing dynamic / tiered billing */
  billing_expr?: string
  /** Task-plugin usage facts and their billing units. */
  billing_usage_schema?: BillingUsageSchema
  /** Display-only labeled usage vectors for pricing examples. */
  billing_usage_examples?: BillingUsageExample[]
  /** Display-only per-model request members declared by the executing plugin. */
  request_parameters?: RequestParameter[]
  /** Pricing version returned by backend, useful for cache busting */
  pricing_version?: string
  /**
   * Optional model metadata fields reserved for backend-provided catalog data.
   * Keep them data-driven; do not synthesize display values on the client.
   */
  context_length?: number
  max_output_tokens?: number
  knowledge_cutoff?: string
  release_date?: string
  parameter_count?: string
  input_modalities?: Modality[]
  output_modalities?: Modality[]
  capabilities?: ModelCapability[]
}

export type ReferenceMediaRule = {
  enabled?: boolean
  maxCount?: number
  maxMB?: number
  minSeconds?: number
  maxSeconds?: number
  totalSeconds?: number
}
export type ReferenceMediaRules = Partial<Record<'image' | 'video' | 'audio', ReferenceMediaRule>>
export type ResolutionReferenceMedia = Record<string, ReferenceMediaRules>
export type PricingChannel = {
  reference_media_schema?: import('@/features/task-plugins/types').TaskPluginSettingsField
  channel_id: number
  channel_name: string
  enable_groups: string[]
  billing_expr: string
  billing_mode: string
  billing_usage_schema: BillingUsageSchema
  request_parameters?: RequestParameter[]
  resolutions: (Omit<ModelResolution, 'plugin_key' | 'plugin_name'> & { reference_media: ReferenceMediaRules })[]
  stale?: boolean
}

/** Input/output modalities supported by a model. */
export type Modality = 'text' | 'image' | 'audio' | 'video' | 'file'

/** Functional capabilities a model exposes. */
export type ModelCapability =
  | 'function_calling'
  | 'streaming'
  | 'vision'
  | 'json_mode'
  | 'structured_output'
  | 'reasoning'
  | 'tools'
  | 'system_prompt'
  | 'web_search'
  | 'code_interpreter'
  | 'caching'
  | 'embeddings'

export type PricingData = {
  success: boolean
  message?: string
  data: PricingModel[]
  vendors: PricingVendor[]
  group_ratio: Record<string, number>
  usable_group: Record<string, { desc: string; ratio: number }>
  supported_endpoint: Record<string, string>
  auto_groups: string[]
}

export type TokenUnit = 'M' | 'K'
export type PriceType =
  | 'input'
  | 'output'
  | 'cache'
  | 'create_cache'
  | 'image'
  | 'audio_input'
  | 'audio_output'
export type QuotaType = 0 | 1 // 0: token-based, 1: per-request
