// Meaicc video gateway driver.
//
// meaicc (another New API gateway) publishes one model per output resolution,
// e.g. cc-sd2.5-480 / cc-sd2.5-720 / cc-sd2.5-1080 / cc-sd2.5-4k, while the
// catalogue shows one Seedance family per generation. This driver lets a client
// call the grouped family name with a `resolution` field, rewrites the upstream
// model for the requested tier, and reports `resolution` + `seconds` usage facts
// so each tier is billed by its own branch of a plugin billing expression:
//
//   meaicc::seedance-2.5 => u("resolution") == "480p" ? tier("480p", u("seconds") * 0.18)
//     : u("resolution") == "720p" ? tier("720p", u("seconds") * 0.22)
//     : u("resolution") == "1080p" ? tier("1080p", u("seconds") * 0.28)
//     : tier("4k", u("seconds") * 0.35)
//
// Families whose upstream model bills per request instead of per second ignore
// the duration and charge one flat amount per task:
//
//   meaicc::seedance-2.0-fast => tier("720p", u("seconds") * 0 + 2.4)
//
// meaicc's raw model names stay callable and pass through unchanged; their
// resolution is read from the model name so the same expressions also price them.
// Input media adds independent terms to the same expression:
//
//   ... + u("input_images") * 0.01 + u("input_video_seconds") * 0.02
//       + u("input_audio_seconds") * 0.03

const TIERS = ["480p", "720p", "1080p", "4k"];

const TIER_LABELS = {
  "480p": { en: "480p", zh: "480p" },
  "720p": { en: "720p", zh: "720p" },
  "1080p": { en: "1080p", zh: "1080p" },
  "4k": { en: "4K", zh: "4K" },
};

const PIXEL_TIERS = { 480: "480p", 720: "720p", 1080: "1080p", 2160: "4k" };

// Known grouped families. A family configured by the administrator keeps its
// own tiers; this table only supplies the default resolution and duration
// window when a row omits them, matched by family name. Nothing is published
// from this table until the administrator configures it.
const FAMILIES = {
  "seedance-2.0": {
    defaultResolution: "720p",
    minSeconds: 4,
    maxSeconds: 15,
    upstreams: { "480p": "cc-sd2-480", "720p": "cc-sd2-720" },
  },
  "seedance-2.0-fast": {
    defaultResolution: "720p",
    minSeconds: 4,
    maxSeconds: 15,
    upstreams: { "720p": "cc-sd2-fast-720" },
  },
  "seedance-2.0-mini": {
    defaultResolution: "720p",
    minSeconds: 4,
    maxSeconds: 15,
    upstreams: { "480p": "cc-sd2-mini-480", "720p": "cc-sd2-mini-720" },
  },
  "seedance-2.5": {
    defaultResolution: "720p",
    minSeconds: 5,
    maxSeconds: 30,
    upstreams: { "480p": "cc-sd2.5-480", "720p": "cc-sd2.5-720", "1080p": "cc-sd2.5-1080", "4k": "cc-sd2.5-4k" },
  },
  "seedance-2.5-flash": {
    defaultResolution: "720p",
    minSeconds: 5,
    maxSeconds: 30,
    upstreams: { "480p": "cc-sd2.5-flash-480", "720p": "cc-sd2.5-flash-720" },
  },
  "seedance-2.6": {
    defaultResolution: "720p",
    minSeconds: 5,
    maxSeconds: 30,
    upstreams: { "720p": "cc-sd2.6-720", "1080p": "cc-sd2.6-1080", "4k": "cc-sd2.6-4k" },
  },
  "seedance-2.6-flash": {
    defaultResolution: "720p",
    minSeconds: 4,
    maxSeconds: 30,
    upstreams: { "720p": "cc-sd2.6-flash-720" },
  },
  happywan: {
    defaultResolution: "720p",
    minSeconds: 4,
    maxSeconds: 45,
    upstreams: { "480p": "happywan-480", "720p": "happywan-720", "1080p": "happywan-1080" },
  },
  "kling-4.5": {
    defaultResolution: "1080p",
    minSeconds: 4,
    maxSeconds: 45,
    upstreams: { "480p": "cc-kling-4.5-480", "1080p": "cc-kling-4.5-1080" },
  },
  "wan-3": {
    defaultResolution: "720p",
    minSeconds: 5,
    maxSeconds: 30,
    upstreams: { "720p": "w3-c1", "1080p": "w3-p-c1" },
  },
};

// Raw models whose resolution is not spelled out in the model name.
const RAW_RESOLUTIONS = {
  "cc-muse2": "720p",
  "cc-pixverse-v7": "720p",
  "cc-sd2-fast-900": "720p",
  "sd-2-c4": "720p",
  "sd-2-c5": "720p",
  "sd-2-c7": "720p",
  "sd-2-c8": "720p",
  "sd-2.5-c2": "720p",
  "sd-2.5-d2": "480p",
  "sd-2.5-d3": "720p",
  "w3-c1": "720p",
  "w3-p-c1": "1080p",
};

const DEFAULT_SECONDS = 5;
const MAX_SECONDS = 3600;
const MAX_INPUT_IMAGES = 128;

// Administrator-editable model configuration. The declared shape is enforced
// by the host before it is stored; these helpers only read the values.
//
//   families: one grouped client model per entry. Each tier maps one resolution
//             to the upstream model meaicc expects, and `enabled` turns the tier
//             off for clients and billing.
//   models:   standalone client models mapped straight to an upstream model,
//             for upstream names that are not part of a grouped family.
//
// Both arrays start empty, so the plugin publishes nothing until the
// administrator configures a model; adding or removing a row adds or removes
// that model from routing, the catalogue and billing.
const PARAMETER_DESCRIPTION = { type: "string", maxLength: 1024, description: { en: "Parameter instructions", zh: "参数说明" } };

const REFERENCE_RULE_FIELDS = {
  enabled: { type: "boolean", default: true, description: { en: "Allow reference material", zh: "允许参考素材" } },
  maxCount: { type: "number", default: 128, minimum: 0, maximum: 128, description: { en: "Maximum material count", zh: "素材数量上限" } },
  maxMB: { type: "number", default: 64, minimum: 0.001, maximum: 1024, description: { en: "Maximum file size (MB)", zh: "单文件大小上限（MB）" } },
};
const REFERENCE_DURATION_FIELDS = Object.assign({}, REFERENCE_RULE_FIELDS, {
  maxCount: Object.assign({}, REFERENCE_RULE_FIELDS.maxCount, { default: 7 }),
  minSeconds: { type: "number", default: 2, minimum: 0.001, maximum: MAX_SECONDS, description: { en: "Minimum clip duration (seconds)", zh: "单段最小时长（秒）" } },
  maxSeconds: { type: "number", default: 15, minimum: 0.001, maximum: MAX_SECONDS, description: { en: "Maximum clip duration (seconds)", zh: "单段最大时长（秒）" } },
  totalSeconds: { type: "number", default: 15, minimum: 0.001, maximum: MAX_SECONDS, description: { en: "Maximum total duration (seconds)", zh: "总时长上限（秒）" } },
});
const REFERENCE_MEDIA_SCHEMA = { type: "object", description: { en: "Reference material settings", zh: "参考素材配置" }, fields: {
  image: { type: "object", description: { en: "Reference images", zh: "参考图片" }, fields: REFERENCE_RULE_FIELDS },
  video: { type: "object", description: { en: "Reference videos", zh: "参考视频" }, fields: REFERENCE_DURATION_FIELDS },
  audio: { type: "object", description: { en: "Reference audio", zh: "参考音频" }, fields: REFERENCE_DURATION_FIELDS },
} };

const SETTINGS_SCHEMA = {
  fields: {
    reference_media: REFERENCE_MEDIA_SCHEMA,
    input_images_enabled: {
      type: "boolean",
      default: true,
      description: { en: "Allow input images", zh: "允许输入图片" },
    },
    input_videos_enabled: {
      type: "boolean",
      default: true,
      description: { en: "Allow input videos", zh: "允许输入视频" },
    },
    input_audios_enabled: {
      type: "boolean",
      default: true,
      description: { en: "Allow input audio", zh: "允许输入音频" },
    },
    families: {
      type: "array",
      description: { en: "Grouped model families", zh: "归集系列配置" },
      item: {
        type: "object",
        fields: {
          name: { type: "string", required: true, maxLength: 64, description: { en: "Client model name", zh: "客户端模型名" } },
          reference_media: REFERENCE_MEDIA_SCHEMA,
          defaultResolution: { type: "string", maxLength: 16, description: { en: "Default resolution", zh: "默认分辨率" } },
          minSeconds: { type: "number", minimum: 1, maximum: MAX_SECONDS },
          maxSeconds: { type: "number", minimum: 1, maximum: MAX_SECONDS },
          tiers: {
            type: "array",
            description: { en: "Resolution tiers", zh: "分辨率档位" },
            item: {
              type: "object",
              fields: {
                resolution: { type: "string", required: true, maxLength: 16 },
                reference_media: REFERENCE_MEDIA_SCHEMA,
                description: PARAMETER_DESCRIPTION,
                duration: { type: "string", maxLength: 128 },
                defaultSeconds: { type: "number", minimum: 1, maximum: MAX_SECONDS },
                sourceChannel: { type: "number", minimum: 1 },
                syncedFields: { type: "string", maxLength: 128 },
                upstream: { type: "string", required: true, maxLength: 128 },
                enabled: { type: "boolean", description: { en: "Whether the tier is enabled", zh: "是否启用该档位" } },
              },
            },
          },
        },
      },
    },
    models: {
      type: "array",
      description: { en: "Standalone client models", zh: "独立客户端模型" },
      item: {
        type: "object",
        fields: {
          name: { type: "string", required: true, maxLength: 128, description: { en: "Client model name", zh: "客户端模型名" } },
          reference_media: REFERENCE_MEDIA_SCHEMA,
          upstream: { type: "string", required: true, maxLength: 128, description: { en: "Upstream model name", zh: "上游模型名" } },
          resolution: { type: "string", maxLength: 16, description: { en: "Fixed resolution", zh: "固定分辨率" } },
          description: PARAMETER_DESCRIPTION,
          duration: { type: "string", maxLength: 128 },
          defaultSeconds: { type: "number", minimum: 1, maximum: MAX_SECONDS },
          sourceChannel: { type: "number", minimum: 1 },
          syncedFields: { type: "string", maxLength: 128 },
          enabled: { type: "boolean", description: { en: "Whether the model is enabled", zh: "是否启用该模型" } },
        },
      },
    },
  },
};

function trimmed(value) {
  return String(value === undefined || value === null ? "" : value).trim();
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function foldedModel(value) {
  return trimmed(value).toLowerCase();
}

function tiersOf(family) {
  return Object.keys(family.upstreams).sort(function (a, b) {
    return Number(a === "4k" ? 2160 : a.replace("p", "")) - Number(b === "4k" ? 2160 : b.replace("p", ""));
  });
}

// The tiers a client may still request and the host may still bill. A tier
// the administrator disabled keeps its upstream mapping so it can be switched
// back on, but it is not offered and not priced.
function enabledTiersOf(family) {
  return tiersOf(family).filter(function (tier) {
    return family.disabled.indexOf(tier) < 0;
  });
}

function familyKey(model, families) {
  const folded = foldedModel(model);
  for (const name of Object.keys(families)) {
    if (name.toLowerCase() === folded) return name;
  }
  return "";
}

function defaultResolution(family) {
  const tiers = tiersOf(family);
  if (family.upstreams[family.defaultResolution]) return family.defaultResolution;
  return tiers.length ? tiers[0] : "";
}

function numberOr(value, fallback) {
  if (value === undefined || value === null || trimmed(value) === "") return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

// `families` and `models` carry no built-in default catalogue: an unconfigured
// plugin publishes no client model at all, and the overview and catalogue show
// nothing until the administrator adds entries (or imports the models a bound
// channel advertises). The arrays are always the complete list, so saving an
// empty array means "publish nothing".

// Reads the administrator configuration from a hook context. The arrays in
// settings are the complete model list: a family row defines one grouped
// client model and its resolution tiers, and a model row defines one
// standalone client model forwarded to its own upstream name. An object
// without those arrays is an unconfigured plugin and publishes no model.
function modelConfig(settings) {
  const source = isPlainObject(settings) ? settings : {};
  const families = {};
  const additions = {};
  const disabledModels = {};
  const disabledDetails = {};
  const rawResolutions = Object.assign({}, RAW_RESOLUTIONS);

  const configuredFamilies = Array.isArray(source.families) ? source.families : [];
  for (const entry of configuredFamilies) {
    if (!isPlainObject(entry)) continue;
    const name = trimmed(entry.name);
    if (!name) continue;
    const upstreams = {};
    const disabled = [];
    const descriptions = {};
    const durations = {};
    const tiers = Array.isArray(entry.tiers) ? entry.tiers : [];
    for (const tierEntry of tiers) {
      if (!isPlainObject(tierEntry)) continue;
      const resolution = normalizeResolution(tierEntry.resolution);
      const upstream = trimmed(tierEntry.upstream);
      // An incomplete row is skipped rather than fatal: throwing here would make
      // the whole plugin unloadable, so a stored configuration that predates this
      // check (or was edited directly) would publish no model at all.
      if (!resolution || !upstream) continue;
      // Two rows can normalize to the same tier (`2160p` and `4k`); the first
      // one stays authoritative so an existing configuration keeps working.
      if (upstreams[resolution]) continue;
      upstreams[resolution] = upstream;
      descriptions[resolution] = trimmed(tierEntry.description);
      durations[resolution] = tierEntry;
      rawResolutions[upstream.toLowerCase()] = resolution;
      if (tierEntry.enabled === false) disabled.push(resolution);
    }
    const builtinKey = familyKey(name, FAMILIES);
    const builtin = builtinKey ? FAMILIES[builtinKey] : null;
    // A later row with the same name replaces an earlier one, matched
    // case-insensitively so `Seedance-2.5` does not publish a second model next
    // to `seedance-2.5`.
    const previousKey = familyKey(name, families);
    if (previousKey) delete families[previousKey];
    families[name] = {
      defaultResolution: trimmed(entry.defaultResolution) || (builtin ? builtin.defaultResolution : "720p"),
      minSeconds: numberOr(entry.minSeconds, builtin ? builtin.minSeconds : 1),
      maxSeconds: numberOr(entry.maxSeconds, builtin ? builtin.maxSeconds : MAX_SECONDS),
      upstreams: upstreams,
      disabled: disabled,
      descriptions: descriptions,
      durations: durations,
    };
    for (const resolution of Object.keys(durations)) {
      durations[resolution] = durationRule(durations[resolution], families[name]);
    }
  }

  const configuredModels = Array.isArray(source.models) ? source.models : [];
  for (const entry of configuredModels) {
    if (!isPlainObject(entry)) continue;
    const name = trimmed(entry.name);
    const upstream = trimmed(entry.upstream);
    if (!name || !upstream) continue;
    const folded = name.toLowerCase();
    if (entry.enabled === false) {
      // A disabled model is rejected by name, so it cannot fall through to the
      // passthrough branch and reach the upstream anyway.
      delete additions[folded];
      disabledModels[folded] = true;
      disabledDetails[folded] = { name: name, resolution: normalizeResolution(entry.resolution) || resolutionFromModelName(upstream, rawResolutions), description: trimmed(entry.description), duration: durationRule(entry, null) };
      continue;
    }
    const resolution = normalizeResolution(entry.resolution);
    if (entry.resolution && !resolution) {
      throw new Error("model " + name + " has unsupported resolution " + trimmed(entry.resolution));
    }
    delete disabledModels[folded];
    delete disabledDetails[folded];
    additions[folded] = { name: name, upstream: upstream, resolution: resolution, description: trimmed(entry.description), duration: durationRule(entry, null) };
    // Completion facts name the upstream model, so its resolution must resolve
    // the same way the submission priced it.
    if (resolution) rawResolutions[upstream.toLowerCase()] = resolution;
  }
  return {
    families: families,
    additions: additions,
    disabledModels: disabledModels,
    disabledDetails: disabledDetails,
    rawResolutions: rawResolutions,
    inputImagesEnabled: source.input_images_enabled !== false,
    inputVideosEnabled: source.input_videos_enabled !== false,
    inputAudiosEnabled: source.input_audios_enabled !== false,
  };
}

// Accepts "720p", "720", "4k", "2160p" and returns the canonical tier label.
function normalizeResolution(value) {
  const text = trimmed(value).toLowerCase();
  if (!text) return "";
  if (text === "4k") return "4k";
  const match = /^(\d+)\s*p?$/.exec(text);
  if (!match) return "";
  const height = Number(match[1]);
  if (height < 144 || height > 4320) return "";
  return PIXEL_TIERS[height] || height + "p";
}

// Derives the tier of an output size such as "1280x720" from its short side.
function resolutionFromSize(size, tiers) {
  const match = /^(\d+)\s*[xX*]\s*(\d+)$/.exec(trimmed(size));
  if (!match) return "";
  const shortSide = Math.min(Number(match[1]), Number(match[2]));
  if (!Number.isFinite(shortSide) || shortSide <= 0) return "";
  const exact = normalizeResolution(shortSide);
  if (tiers && tiers.indexOf(exact) >= 0) return exact;
  if (shortSide <= 480) return "480p";
  if (shortSide <= 720) return "720p";
  if (shortSide <= 1080) return "1080p";
  return "4k";
}

function resolutionFromModelName(model, rawResolutions) {
  const folded = foldedModel(model);
  if (!folded) return "";
  const table = rawResolutions || RAW_RESOLUTIONS;
  if (table[folded]) return table[folded];
  if (/(^|[-_])4k$/.test(folded)) return "4k";
  // Only the well-known heights are inferred from a name. A 3-4 digit suffix is
  // otherwise a product year or serial number (`seedance-2024`), and guessing a
  // tier from it produces a resolution the model's usage enum does not declare.
  // Custom heights come from the configured table above instead.
  const match = /(?:^|[-_])(480|720|1080|2160)p?$/.exec(folded);
  if (!match) return "";
  return normalizeResolution(match[1]);
}

// The tier the client asked for, from an explicit field first and the output
// size second. An unknown resolution is a client error, not a silent fallback.
function requestedResolution(req, tiers) {
  const explicit = trimmed(req && req.resolution);
  if (explicit) {
    const tier = normalizeResolution(explicit);
    if (!tier) {
      throw new Error('unsupported resolution "' + explicit + '"; use one of ' + (tiers || TIERS).join(", "));
    }
    return tier;
  }
  return resolutionFromSize(req && req.size, tiers);
}

// Resolves the model meaicc must receive and the tier the host must bill.
// Grouped families pick the tier's upstream model; a standalone configured or
// passthrough model sends its own name; a channel model_mapping that points at
// a named meaicc model wins over the family default.
function resolveTarget(ctx, req) {
  const config = modelConfig(ctx.settings);
  const origin = trimmed(ctx.model);
  const mapped = trimmed(ctx.upstreamModel) || origin;
  const grouped = familyKey(origin, config.families) || familyKey(mapped, config.families);
  if (grouped) {
    const family = config.families[grouped];
    const offered = enabledTiersOf(family);
    if (mapped !== origin && mapped !== grouped && !familyKey(mapped, config.families)) {
      const named = resolutionFromModelName(mapped, config.rawResolutions);
      // A disabled tier keeps its upstream mapping so it can be switched back
      // on, but it must never be repriced to a cheaper enabled tier: that would
      // bill the default resolution for the disabled one's output.
      if (named && family.disabled.indexOf(named) >= 0) {
        throw new Error("model " + grouped + " does not offer resolution " + named);
      }
      // A mapping aimed at a name this family does not serve at all (a custom
      // height from another catalogue) falls back to the requested or default
      // tier instead of rejecting the request.
      const tier = named && offered.indexOf(named) >= 0
        ? named
        : requestedResolution(req || {}, offered) || defaultResolution(family);
      if (offered.indexOf(tier) < 0) throw new Error("model " + grouped + " does not offer resolution " + tier);
      return {
        upstream: mapped,
        resolution: tier,
        duration: family.durations[tier],
        group: grouped,
        inputImagesEnabled: config.inputImagesEnabled,
        inputVideosEnabled: config.inputVideosEnabled,
        inputAudiosEnabled: config.inputAudiosEnabled,
      };
    }
    // Only an offered tier can be submitted, so a disabled tier never reaches
    // billing even when a client guesses its name.
    if (!offered.length) throw new Error("model " + grouped + " is disabled by the administrator");
    const preferred = defaultResolution(family);
    const tier = requestedResolution(req || {}, offered) || (offered.indexOf(preferred) >= 0 ? preferred : offered[0]);
    if (family.disabled.indexOf(tier) >= 0 || offered.indexOf(tier) < 0) {
      throw new Error("model " + grouped + " does not offer resolution " + tier + "; use one of " + offered.join(", "));
    }
    const upstream = family.upstreams[tier];
    if (!upstream) {
      throw new Error("model " + grouped + " does not offer resolution " + tier + "; use one of " + offered.join(", "));
    }
    return {
      upstream: upstream,
      resolution: tier,
      duration: family.durations[tier],
      group: grouped,
      inputImagesEnabled: config.inputImagesEnabled,
      inputVideosEnabled: config.inputVideosEnabled,
      inputAudiosEnabled: config.inputAudiosEnabled,
    };
  }
  const addition = config.additions[foldedModel(origin)] || config.additions[foldedModel(mapped)];
  if (addition) {
    // A named model's fixed resolution comes from its own settings entry,
    // not from the raw table of the built-in passthrough models.
    const fixed = normalizeResolution(addition.resolution) || resolutionFromModelName(addition.upstream, config.rawResolutions);
    const requested = requestedResolution(req || {});
    if (requested && fixed && requested !== fixed) {
      throw new Error("model " + addition.name + " is fixed to " + fixed + " and does not accept resolution " + requested);
    }
    return {
      upstream: addition.upstream,
      duration: addition.duration,
      resolution: fixed || requested || "",
      group: "",
      inputImagesEnabled: config.inputImagesEnabled,
      inputVideosEnabled: config.inputVideosEnabled,
      inputAudiosEnabled: config.inputAudiosEnabled,
    };
  }
  if (config.disabledModels[foldedModel(origin)] || config.disabledModels[foldedModel(mapped)]) {
    throw new Error("model " + origin + " is disabled by the administrator");
  }
  const fixed = resolutionFromModelName(mapped, config.rawResolutions) || resolutionFromModelName(origin, config.rawResolutions);
  const requested = requestedResolution(req || {});
  if (requested && fixed && requested !== fixed) {
    throw new Error("model " + origin + " is fixed to " + fixed + " and does not accept resolution " + requested);
  }
  return {
    upstream: mapped,
    resolution: fixed || requested || "",
    group: "",
    inputImagesEnabled: config.inputImagesEnabled,
    inputVideosEnabled: config.inputVideosEnabled,
    inputAudiosEnabled: config.inputAudiosEnabled,
  };
}

// A tier can override the series window. The label is also the public value,
// so a discrete list is never treated as an inclusive range.
function durationRule(entry, family) {
  let min = family ? family.minSeconds : 1;
  let max = family ? family.maxSeconds : MAX_SECONDS;
  let choices = [];
  let label = trimmed(entry.duration).toLowerCase();
  if (label) {
    if (/^≤\d+s$/.test(label)) {
      min = 1;
      max = Number(label.slice(1, -1));
    } else if (/^\d+-\d+s$/.test(label)) {
      const bounds = label.slice(0, -1).split("-");
      min = Number(bounds[0]);
      max = Number(bounds[1]);
    } else if (/^\d+(\/\d+)*s$/.test(label)) {
      choices = label.slice(0, -1).split("/").map(Number);
      min = Math.min.apply(null, choices);
      max = Math.max.apply(null, choices);
    } else {
      throw new Error("Invalid duration range");
    }
  } else if (family && (min !== 1 || max !== MAX_SECONDS)) {
    label = (min === max ? min : min + "-" + max) + "s";
  }
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max > MAX_SECONDS || min > max) {
    throw new Error("Invalid duration range");
  }
  let fallback = Math.min(Math.max(DEFAULT_SECONDS, min), max);
  if (choices.length && choices.indexOf(fallback) < 0) fallback = choices[0];
  const seconds = entry.defaultSeconds === undefined ? fallback : entry.defaultSeconds;
  if (!Number.isInteger(seconds) || seconds < min || seconds > max || (choices.length && choices.indexOf(seconds) < 0)) {
    throw new Error("Default duration is outside the supported durations");
  }
  return { minSeconds: min, maxSeconds: max, defaultSeconds: seconds, choices: choices, label: label };
}

function requestedSeconds(req, target) {
  const rule = target.duration || durationRule({}, null);
  const raw = req.seconds === undefined || req.seconds === null ? req.duration : req.seconds;
  const seconds = raw === undefined || raw === null || trimmed(raw) === "" ? rule.defaultSeconds : Number(raw);
  if (!Number.isInteger(seconds) || seconds < rule.minSeconds || seconds > rule.maxSeconds) {
    throw new Error("seconds must be between " + rule.minSeconds + " and " + rule.maxSeconds + " for " + (target.group || target.upstream));
  }
  if (rule.choices.length && rule.choices.indexOf(seconds) < 0) {
    throw new Error("Unsupported duration; use " + rule.label);
  }
  if (req.duration !== undefined && req.duration !== null && Number(req.duration) !== seconds) throw new Error("seconds and duration disagree");
  if (isPlainObject(req.metadata)) {
    for (const key of ["seconds", "duration"]) {
      if (req.metadata[key] !== undefined && Number(req.metadata[key]) !== seconds) throw new Error("metadata duration disagrees with seconds");
    }
  }
  return seconds;
}

function finiteNonNegative(value, maximum) {
  if (value === undefined || value === null || trimmed(value) === "") return undefined;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > maximum) return undefined;
  return number;
}

export function referenceRules(settings, model, fallback, resolution) {
  const source = settings || {};
  const rows = (source.families || []).concat(source.models || []);
  const entry = rows.find(function (row) { return foldedModel(row.name) === foldedModel(model); }) || rows.find(function (row) { return foldedModel(row.name) === foldedModel(fallback); });
  const global = source.reference_media || {};
  const override = entry && entry.reference_media || {};
  const tier = entry && (entry.tiers || []).find(function (row) { return normalizeResolution(row.resolution) === normalizeResolution(resolution); });
  const tierOverride = tier && tier.reference_media || {};
  const output = {};
  for (const kind of ["image", "video", "audio"]) {
    const defaults = { enabled: source["input_" + (kind === "audio" ? "audios" : kind + "s") + "_enabled"] !== false, maxCount: kind === "image" ? 128 : 7, maxMB: 64 };
    if (kind !== "image") Object.assign(defaults, { minSeconds: 2, maxSeconds: 15, totalSeconds: 15 });
    const rule = Object.assign(defaults, global[kind] || {}, override[kind] || {}, tierOverride[kind] || {});
    if (!Number.isInteger(rule.maxCount) || rule.maxCount < 0 || rule.maxCount > 128 || !Number.isFinite(rule.maxMB) || rule.maxMB <= 0 || rule.maxMB > 1024) throw new Error("Invalid reference material limits");
    if (kind !== "image" && (!Number.isFinite(rule.minSeconds) || !Number.isFinite(rule.maxSeconds) || !Number.isFinite(rule.totalSeconds) || rule.minSeconds <= 0 || rule.minSeconds > rule.maxSeconds || rule.maxSeconds > MAX_SECONDS || rule.totalSeconds < rule.minSeconds || rule.totalSeconds > MAX_SECONDS)) throw new Error("Invalid reference duration limits");
    output[kind] = rule;
  }
  return output;
}

// Independent model lists replace the global catalogue. Reference rules alone
// inherit field-by-field so an omitted channel rule follows global defaults.
export function inheritSettings(parent, own) {
  const result = Object.assign({}, own);
  const rules = {};
  for (const kind of ["image", "video", "audio"]) rules[kind] = Object.assign({}, parent && parent.reference_media && parent.reference_media[kind] || {}, own && own.reference_media && own.reference_media[kind] || {});
  result.reference_media = rules;
  for (const field of ["input_images_enabled", "input_videos_enabled", "input_audios_enabled"]) {
    if (result[field] === undefined && parent && parent[field] !== undefined) result[field] = parent[field];
  }
  return result;
}

// Declarative references are resolved by the host before quota reservation.
// All supported JSON/metadata aliases and uploaded parts share the same list.
export function referenceMedia(ctx) {
  const req = ctx.requestBody || {};
  const target = resolveTarget(ctx, req);
  const rules = referenceRules(ctx.settings, ctx.upstreamModel || ctx.model, ctx.model, target.resolution);
  const references = [];
  const metadata = isPlainObject(req.metadata) ? req.metadata : {};
  const input = isPlainObject(metadata.input) ? metadata.input : {};
  for (const group of [{ value: req, path: [] }, { value: input, path: ["metadata", "input"] }]) {
    for (const kind of ["image", "video", "audio"]) {
      let names = [kind, kind + "s", kind + "_url", kind + "s_url"];
      if (kind === "image") names = names.concat(["input_reference", "enabled_images", "img_url"]);
      for (const name of names) {
        const value = group.value[name];
        const values = Array.isArray(value) ? value : value === undefined || value === null || value === "" ? [] : [value];
        for (let i = 0; i < values.length; i++) {
          const item = values[i];
          const path = group.path.concat([name]).concat(Array.isArray(value) ? [i] : []);
          let url = item;
          if (isPlainObject(item)) {
            const key = item.url !== undefined ? "url" : item.image_url !== undefined ? "image_url" : "";
            if (!key) throw new Error("Reference material must contain a URL");
            url = item[key]; path.push(key);
          }
          if (typeof url !== "string") throw new Error("Reference material URL must be a string");
          if (!trimmed(url) || url.indexOf("request_file:") === 0) continue;
          references.push({ kind: kind, url: trimmed(url), path: path, maxBytes: Math.floor(rules[kind].maxMB * 1048576) });
        }
      }
    }
    const media = group.value.media || [];
    if (!Array.isArray(media)) throw new Error("Reference media must be an array");
    for (let i = 0; i < media.length; i++) {
      const item = media[i];
      if (!isPlainObject(item)) throw new Error("Invalid reference media entry");
      let kind = "";
      if (["first_frame", "last_frame", "reference_image"].indexOf(item.type) >= 0) kind = "image";
      if (["first_clip", "reference_video"].indexOf(item.type) >= 0) kind = "video";
      if (["driving_audio", "reference_audio"].indexOf(item.type) >= 0) kind = "audio";
      if (kind && trimmed(item.url)) references.push({ kind: kind, url: trimmed(item.url), path: group.path.concat(["media", i, "url"]), maxBytes: Math.floor(rules[kind].maxMB * 1048576) });
    }
  }
  for (const kind of ["image", "video", "audio"]) {
    const value = metadata["reference_" + kind];
    const values = Array.isArray(value) ? value : value ? [value] : [];
    for (let i = 0; i < values.length; i++) {
      if (typeof values[i] !== "string") throw new Error("Reference material URL must be a string");
      if (trimmed(values[i])) references.push({ kind: kind, url: trimmed(values[i]), path: ["metadata", "reference_" + kind].concat(Array.isArray(value) ? [i] : []), maxBytes: Math.floor(rules[kind].maxMB * 1048576) });
    }
  }
  for (const file of ctx.files || []) {
    let kind = file.field === "videos" || file.field === "video" ? "video" : file.field === "audios" || file.field === "audio" ? "audio" : "image";
    if (file.field === "input_reference" && String(file.mimeType).indexOf("video/") === 0) kind = "video";
    if (file.field === "input_reference" && String(file.mimeType).indexOf("audio/") === 0) kind = "audio";
    references.push({ kind: kind, fileRef: file.ref, maxBytes: Math.floor(rules[kind].maxMB * 1048576) });
  }
  for (const kind of ["image", "video", "audio"]) {
    const items = references.filter(function (reference) { return reference.kind === kind; });
    if (items.length && !rules[kind].enabled) throw new Error("input " + kind + "s are disabled for this model");
    if (items.length > rules[kind].maxCount) throw new Error("Too many reference " + kind + " materials");
  }
  return references;
}

function measuredReferenceUsage(ctx) {
  const references = referenceMedia(ctx);
  if (!references.length) return { input_images: 0, input_video_seconds: 0, input_audio_seconds: 0 };
  if (!Array.isArray(ctx.referenceMedia) || ctx.referenceMedia.length !== references.length) throw new Error("Reference material requires server verification");
  const rules = referenceRules(ctx.settings, ctx.upstreamModel || ctx.model, ctx.model, resolveTarget(ctx, ctx.requestBody || {}).resolution);
  const facts = { input_images: 0, input_video_seconds: 0, input_audio_seconds: 0 };
  for (let i = 0; i < references.length; i++) {
    const expected = references[i];
    const actual = ctx.referenceMedia[i];
    const rule = rules[expected.kind];
    if (!actual || actual.kind !== expected.kind || !Number.isFinite(actual.size) || actual.size <= 0 || actual.size > expected.maxBytes) throw new Error("Invalid reference material measurement");
    if (expected.kind === "image") { facts.input_images++; continue; }
    if (!Number.isFinite(actual.duration) || actual.duration < rule.minSeconds || actual.duration > rule.maxSeconds) throw new Error("Reference " + expected.kind + " duration must be between " + rule.minSeconds + " and " + rule.maxSeconds + " seconds");
    const key = "input_" + expected.kind + "_seconds";
    facts[key] += actual.duration;
    if (facts[key] > rule.totalSeconds) throw new Error("Reference " + expected.kind + " total duration must not exceed " + rule.totalSeconds + " seconds");
  }
  return facts;
}

function usageSchemaFor(tiers) {
  const labels = {};
  for (const tier of tiers) labels[tier] = TIER_LABELS[tier] || { en: tier, zh: tier };
  return {
    seconds: {
      type: "number",
      unit: "second",
      description: { en: "Video generation unit price", zh: "视频生成单价" },
    },
    resolution: {
      enum: tiers,
      enumLabels: labels,
      description: { en: "Output video resolution", zh: "输出视频分辨率" },
    },
    input_images: {
      type: "number",
      unit: "count",
      unitLabel: { en: "image", zh: "张", "zh-TW": "張" },
      description: { en: "Input image unit price", zh: "输入图片单价" },
    },
    input_video_seconds: {
      type: "number",
      unit: "second",
      description: { en: "Input video unit price", zh: "输入视频单价" },
    },
    input_audio_seconds: {
      type: "number",
      unit: "second",
      description: { en: "Input audio unit price", zh: "输入音频单价" },
    },
  };
}

// Display-only request parameters of one family: the tiers it offers and the
// duration window it accepts, both read from the current configuration.
function requestSchemaForFamily(family, tiers) {
  const min = Math.max(1, Math.round(numberOr(family.minSeconds, 1)));
  const max = Math.max(min, Math.round(numberOr(family.maxSeconds, MAX_SECONDS)));
  return [
    {
      name: "prompt",
      type: "string",
      required: true,
      description: { en: "Video prompt", zh: "视频提示词" },
    },
    {
      name: "resolution",
      type: "enum",
      enum: tiers,
      default: tiers.indexOf(family.defaultResolution) >= 0 ? family.defaultResolution : tiers[0],
      description: { en: "Output video resolution", zh: "输出视频分辨率" },
    },
    {
      name: "seconds",
      type: "integer",
      min: min,
      max: max,
      default: family.defaultSeconds || Math.min(Math.max(DEFAULT_SECONDS, min), max),
      description: { en: "Video length in seconds", zh: "视频时长（秒）" },
    },
    {
      name: "input_reference",
      type: "string",
      description: { en: "First frame image URL", zh: "首帧图片地址" },
    },
    {
      name: "images",
      type: "array",
      description: { en: "Reference image URLs", zh: "参考图片地址" },
    },
    {
      name: "videos",
      type: "array",
      description: { en: "Reference video URLs", zh: "参考视频地址" },
    },
    {
      name: "audios",
      type: "array",
      description: { en: "Reference audio URLs", zh: "参考音频地址" },
    },
  ];
}

// applySettings is the host-side half of the configuration: the host stores
// validated settings itself and asks this hook which client models they
// publish, so the routing generation, catalog and pricing editor all see one
// list. A family keeps a profile so each tier is priced by its own expression
// branch; a family with every tier disabled publishes no model, profile or
// request schema, and a model name declared twice is published once.
export function applySettings(settings) {
  referenceRules(settings, "");
  for (const entry of (settings && settings.models || []).concat(settings && settings.families || [])) {
    referenceRules(settings, entry.name);
    for (const tier of entry.tiers || []) referenceRules(settings, entry.name, entry.name, tier.resolution);
  }
  const config = modelConfig(settings);
  const models = [];
  const profiles = [];
  const requestSchema = {};
  const published = {};
  const modelResolutions = {};
  for (const model of Object.keys(config.families)) {
    const family = config.families[model];
    const tiers = enabledTiersOf(family);
    modelResolutions[model] = tiersOf(family).map(function (resolution) {
      return { resolution: resolution, duration: family.durations[resolution].label, description: family.descriptions[resolution] || "", enabled: tiers.indexOf(resolution) >= 0 };
    });
    if (!tiers.length) continue;
    const examples = [];
    for (const tier of tiers) {
      const seconds = family.durations[tier].defaultSeconds;
      examples.push({ label: tier + " · " + seconds + "s", facts: { seconds: seconds, resolution: tier, input_images: 0, input_video_seconds: 0, input_audio_seconds: 0 } });
    }
    published[model.toLowerCase()] = true;
    models.push(model);
    profiles.push({ models: [model], schema: usageSchemaFor(tiers), examples: examples });
    const preferred = tiers.indexOf(family.defaultResolution) >= 0 ? family.defaultResolution : tiers[0];
    requestSchema[model] = requestSchemaForFamily({
      defaultResolution: preferred,
      minSeconds: Math.min.apply(null, tiers.map(function (tier) { return family.durations[tier].minSeconds; })),
      maxSeconds: Math.max.apply(null, tiers.map(function (tier) { return family.durations[tier].maxSeconds; })),
      defaultSeconds: family.durations[preferred].defaultSeconds,
    }, tiers);
  }
  for (const key of Object.keys(config.additions)) {
    const addition = config.additions[key];
    if (published[key]) continue;
    published[key] = true;
    models.push(addition.name);
    const fixed = addition.resolution || resolutionFromModelName(addition.upstream, config.rawResolutions);
    const tiers = [fixed].filter(Boolean);
    modelResolutions[addition.name] = [{ resolution: fixed, duration: addition.duration.label, description: addition.description, enabled: true }];
    requestSchema[addition.name] = requestSchemaForFamily(Object.assign({ defaultResolution: fixed }, addition.duration), tiers.length ? tiers : TIERS);
    profiles.push({ models: [addition.name], schema: usageSchemaFor(tiers.length ? tiers : TIERS), examples: [] });
  }
  for (const key of Object.keys(config.disabledDetails)) {
    const entry = config.disabledDetails[key];
    if (!familyKey(entry.name, config.families)) {
      modelResolutions[entry.name] = [{ resolution: entry.resolution, duration: entry.duration.label, description: entry.description, enabled: false }];
    }
  }
  return { models: models, usageProfiles: profiles, requestSchema: requestSchema, modelResolutions: modelResolutions };
}

export const meta = {
  apiVersion: 1,
  key: "meaicc",
  name: "Meaicc",
  description: {
    en: "Meaicc video gateway: one model per family with per-resolution tiers",
    zh: "Meaicc 视频网关：同系列模型按分辨率归集调用",
  },
  version: "1.7.0",
  author: { name: "Meaicc" },
  // Every client model comes from the model configuration, which starts
  // empty; the plugin itself declares none and serves no model until the
  // administrator configures one.
  models: [],
  fetchMode: "per_task",
  baseUrl: "https://api.meaicc.com",
  // A New API gateway serves /v1/videos as a host protocol, so no URL changes.
  upstreams: ["new_api"],
  usageSchema: usageSchemaFor(TIERS),
  usageExamples: [
    { label: "Seedance 2.5 · 720p · 5s", facts: { seconds: 5, resolution: "720p", input_images: 0, input_video_seconds: 0, input_audio_seconds: 0 } },
    { label: "Seedance 2.0 · 480p · 10s", facts: { seconds: 10, resolution: "480p", input_images: 0, input_video_seconds: 0, input_audio_seconds: 0 } },
  ],
  settings: SETTINGS_SCHEMA,
  protocols: [{ name: "openai_responses", supports: ["stream", "sync", "background"] }, "openai_video"],
};

function responsesInput(req) {
  const texts = [];
  const images = [];
  const input = req.input;
  if (typeof input === "string") {
    texts.push(input);
  } else if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === "string") {
        texts.push(item);
        continue;
      }
      if (!isPlainObject(item)) continue;
      const content = item.content === undefined ? [item] : Array.isArray(item.content) ? item.content : [item.content];
      for (const part of content) {
        if (typeof part === "string") {
          texts.push(part);
          continue;
        }
        if (!isPlainObject(part)) continue;
        if (["input_text", "text"].indexOf(part.type) >= 0 && typeof part.text === "string") texts.push(part.text);
        if (["input_image", "image_url"].indexOf(part.type) >= 0) {
          let image = part.image_url;
          if (isPlainObject(image)) image = image.url;
          if (trimmed(image)) images.push(trimmed(image));
        }
      }
    }
  }
  return {
    prompt: texts
      .filter(function (text) {
        return trimmed(text) !== "";
      })
      .join("\n"),
    images: images,
  };
}

function responsesVideoText(ctx) {
  const artifact = ctx && ctx.artifacts && ctx.artifacts.video;
  const url = trimmed(artifact && artifact.url);
  if (!url) throw new Error("video artifact is unavailable");
  const escaped = url.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return '<video controls src="' + escaped + '"></video>';
}

export function buildSubmitRequest(ctx) {
  const req = ctx.requestBody || {};
  if (!trimmed(req.prompt)) throw new Error("field prompt is required");
  const target = resolveTarget(ctx, req);
  referenceMedia(ctx);
  measuredReferenceUsage(ctx);
  const seconds = requestedSeconds(req, target);
  const values = {};
  for (const key of Object.keys(req)) {
    // resolution only selects the upstream model; meaicc never sees it.
    if (key === "resolution") continue;
    values[key] = req[key];
  }
  // Replace URL leaves on an owned deep copy; never mutate host hook inputs.
  const frozen = utils.json.clone(values);
  for (const reference of ctx.referenceMedia || []) {
    if (!reference.path || !reference.path.length || !reference.url) continue;
    let parent = frozen;
    for (let i = 0; i < reference.path.length - 1; i++) parent = parent[reference.path[i]];
    parent[reference.path[reference.path.length - 1]] = reference.url;
  }
  for (const key of Object.keys(values)) delete values[key];
  Object.assign(values, frozen);
  values.model = target.upstream;
  if (values.seconds !== undefined || values.duration === undefined) values.seconds = seconds;
  if (values.duration !== undefined) values.duration = seconds;
  const headers = { Authorization: "Bearer " + ctx.apiKey };
  if ((ctx.files || []).length) {
    const parts = [];
    for (const key of Object.keys(values)) {
      const value = values[key];
      if (value !== undefined && value !== null && !String(value).startsWith("request_file:")) parts.push({ name: key, value: typeof value === "object" ? JSON.stringify(value) : value });
    }
    for (const file of ctx.files) {
      parts.push({ name: file.field, fileRef: file.ref, filename: file.filename });
    }
    return {
      url: ctx.baseUrl + "/v1/videos",
      method: "POST",
      headers: headers,
      bodyType: "multipart",
      parts: parts,
      rewriteModel: target.upstream,
      action: ctx.action,
    };
  }
  headers["Content-Type"] = "application/json";
  return {
    url: ctx.baseUrl + "/v1/videos",
    method: "POST",
    headers: headers,
    body: values,
    rewriteModel: target.upstream,
    action: ctx.action,
  };
}

export function parseSubmitResponse(ctx, resp) {
  const body = resp.body || {};
  const taskId = body.id || body.task_id;
  if (!taskId) throw new Error("task_id is empty");
  return { taskId: taskId, taskData: body };
}

export function extractUsage(ctx) {
  if (ctx.usagePurpose === "billing_ratios") {
    const body = ctx.requestBody || {};
    const target = resolveTarget(ctx, body);
    referenceMedia(ctx);
    return { seconds: requestedSeconds(body, target) };
  }
  const req = ctx.requestBody || {};
  const target = resolveTarget(ctx, req);
  referenceMedia(ctx);
  const facts = Object.assign({ seconds: requestedSeconds(req, target) }, measuredReferenceUsage(ctx));
  if (target.resolution) facts.resolution = target.resolution;
  return facts;
}

// Tiers the host will validate completion facts against, mirroring
// Meta.UsageForModels: the first candidate that publishes a profile wins, and a
// plugin without a matching profile falls back to the declared default. A
// resolution outside this set rejects the whole fact batch during settlement, so
// the completion hook must never emit one.
function completionTiers(config, models) {
  for (const model of models) {
    if (!model) continue;
    const grouped = familyKey(model, config.families);
    if (grouped) {
      const offered = enabledTiersOf(config.families[grouped]);
      if (offered.length) return offered;
      continue;
    }
    const addition = config.additions[foldedModel(model)];
    if (addition) {
      const fixed = normalizeResolution(addition.resolution) || resolutionFromModelName(addition.upstream, config.rawResolutions);
      return fixed ? [fixed] : TIERS;
    }
  }
  return TIERS;
}

export function extractUsageOnComplete(task, taskResult, body) {
  const source = isPlainObject(body) ? body : {};
  const usage = isPlainObject(source.usage) ? source.usage : {};
  const facts = {};
  const rawSeconds = source.seconds !== undefined && source.seconds !== null ? source.seconds : source.duration;
  const seconds = Number(rawSeconds);
  if (Number.isFinite(seconds) && seconds > 0) facts.seconds = Math.min(seconds, MAX_SECONDS);
  const inputImages = usage.input_image_count !== undefined ? usage.input_image_count : usage.input_images;
  const completedInputImages = finiteNonNegative(inputImages, MAX_INPUT_IMAGES);
  if (completedInputImages !== undefined && Number.isInteger(completedInputImages)) facts.input_images = completedInputImages;
  const savedSettings = task && task.settings;
  // Completion facts settle the charge, so they must use the same resolution
  // table the submission was priced with.
  const properties = isPlainObject(task && task.properties) ? task.properties : {};
  const upstreamModel = trimmed(source.model) || trimmed(properties.upstream_model_name);
  const originModel = trimmed(properties.origin_model_name) || upstreamModel;
  const config = modelConfig(savedSettings);
  const tiers = completionTiers(config, [upstreamModel, originModel]);
  const resolution = resolutionFromModelName(upstreamModel, config.rawResolutions) || normalizeResolution(source.resolution) || resolutionFromSize(source.size, tiers);
  const savedRules = referenceRules(savedSettings, task && task.upstreamModel, task && task.model, resolution || (task && task.billingResolution));
  const inputVideoSeconds = finiteNonNegative(usage.input_video_seconds, savedRules.video.totalSeconds);
  if (inputVideoSeconds !== undefined) facts.input_video_seconds = inputVideoSeconds;
  const inputAudioSeconds = finiteNonNegative(usage.input_audio_seconds, savedRules.audio.totalSeconds);
  if (inputAudioSeconds !== undefined) facts.input_audio_seconds = inputAudioSeconds;
  // Dropping only the resolution keeps the delivered seconds billable; emitting
  // an undeclared tier would make the host reject seconds along with it.
  if (resolution && tiers.indexOf(resolution) >= 0) facts.resolution = resolution;
  return facts;
}

export function buildQueryRequest(ctx) {
  return {
    url: ctx.baseUrl + "/v1/videos/" + ctx.taskId,
    method: "GET",
    headers: { Authorization: "Bearer " + ctx.apiKey },
  };
}

export function parseTaskResult(ctx, body) {
  const source = isPlainObject(body) ? body : {};
  const statuses = {
    queued: "QUEUED",
    pending: "QUEUED",
    processing: "IN_PROGRESS",
    in_progress: "IN_PROGRESS",
    completed: "SUCCESS",
    succeeded: "SUCCESS",
    failed: "FAILURE",
    cancelled: "FAILURE",
  };
  const mapped = statuses[trimmed(source.status).toLowerCase()];
  const result = { status: mapped || "UNKNOWN" };
  if (!mapped) result.reason = "unrecognized status: " + trimmed(source.status);
  if (source.progress > 0 && source.progress < 100) result.progress = source.progress + "%";
  if (result.status === "FAILURE") {
    result.reason = source.error && source.error.message ? source.error.message : "task failed";
  }
  return result;
}

export function listArtifacts(task) {
  return task.status === "SUCCESS" ? [{ key: "video", type: "video" }] : [];
}

export function buildContentRequest(ctx) {
  if (ctx.artifactKey !== "video") throw new Error("artifact_not_found");
  return {
    url: ctx.baseUrl + "/v1/videos/" + encodeURIComponent(ctx.upstreamTaskId) + "/content",
    method: ctx.clientRequest.method,
    headers: { Authorization: "Bearer " + ctx.apiKey },
  };
}

export const protocols = {
  openai_responses: {
    decodeRequest: function (ctx) {
      if (!ctx.body || ctx.body.kind !== "json") throw new Error("JSON body required");
      const req = ctx.body.value;
      if (!isPlainObject(req)) throw new Error("request body must be an object");
      const model = trimmed(req.model);
      if (!model) throw new Error("model is required");
      if (req.input !== undefined && typeof req.input !== "string" && !Array.isArray(req.input)) throw new Error("input must be a string or array");
      if (req.images !== undefined && !Array.isArray(req.images)) throw new Error("images must be an array");
      if (req.metadata !== undefined && !isPlainObject(req.metadata)) throw new Error("metadata must be an object");
      const input = responsesInput(req);
      const prompt = input.prompt || trimmed(req.prompt);
      if (!prompt) throw new Error("input is required");
      const images = [];
      for (const image of [req.image, req.input_reference].concat(req.images || [], input.images)) {
        if (trimmed(image) && images.indexOf(trimmed(image)) < 0) images.push(trimmed(image));
      }
      const videos = [];
      for (const video of [req.video, req.video_url].concat(Array.isArray(req.videos) ? req.videos : [])) {
        if (trimmed(video) && videos.indexOf(trimmed(video)) < 0) videos.push(trimmed(video));
      }
      const audios = [];
      for (const audio of [req.audio, req.audio_url].concat(Array.isArray(req.audios) ? req.audios : [])) {
        if (trimmed(audio) && audios.indexOf(trimmed(audio)) < 0) audios.push(trimmed(audio));
      }
      const requestBody = { model: model, prompt: prompt };
      if (images.length) requestBody.input_reference = images[0];
      if (images.length) requestBody.images = images;
      if (videos.length) requestBody.videos = videos;
      if (audios.length) requestBody.audios = audios;
      if (Object.prototype.hasOwnProperty.call(req, "seconds")) requestBody.seconds = req.seconds;
      else if (Object.prototype.hasOwnProperty.call(req, "duration")) requestBody.seconds = req.duration;
      if (Object.prototype.hasOwnProperty.call(req, "resolution")) requestBody.resolution = req.resolution;
      if (Object.prototype.hasOwnProperty.call(req, "size")) requestBody.size = req.size;
      if (Object.prototype.hasOwnProperty.call(req, "metadata")) requestBody.metadata = req.metadata;
      const target = resolveTarget({ model: model, upstreamModel: model, settings: ctx.settings }, requestBody);
      referenceMedia({ model: model, settings: ctx.settings, requestBody: requestBody, files: [] });
      return {
        kind: "submit",
        model: model,
        action: images.length ? "image_to_video" : "text_to_video",
        requestBody: requestBody,
      };
    },
    renderEvents: function (ctx, task, previousState) {
      const status = String(task.status || "UNKNOWN").toUpperCase();
      const value = Number(String(task.progress || "").replace("%", ""));
      const progress = Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
      const state = { status: status, progress: progress };
      if (status === "SUCCESS") {
        const text = responsesVideoText(ctx);
        const events = previousState && previousState.status === status ? [] : [{ type: "output", data: text }];
        return { events: events, state: state, done: true };
      }
      if (status === "FAILURE")
        return { events: [{ type: "error", code: "task_failed", message: task.fail_reason || "task failed" }], state: state, done: true };
      if (previousState && previousState.status === status && previousState.progress === progress) return { events: [], state: state, done: false };
      const event = { type: "progress", message: status.toLowerCase() };
      if (progress !== null) event.progress = progress;
      return { events: [event], state: state, done: false };
    },
    renderFinal: function (ctx, _task) {
      return {
        output: [
          {
            type: "message",
            status: "completed",
            role: "assistant",
            content: [{ type: "output_text", text: responsesVideoText(ctx), annotations: [], logprobs: [] }],
          },
        ],
        metadata: { vendor: "meaicc" },
      };
    },
  },
};

const legacyRenderers = {
  openai_video: function (task) {
    const statuses = {
      NOT_START: "queued",
      SUBMITTED: "queued",
      QUEUED: "queued",
      IN_PROGRESS: "in_progress",
      SUCCESS: "completed",
      FAILURE: "failed",
    };
    const output = {
      id: task.task_id,
      object: "video",
      model: (task.properties || {}).origin_model_name || "",
      status: statuses[task.status] || "unknown",
      progress: Number(String(task.progress || "0").replace("%", "")),
      created_at: Number(task.created_at || 0),
    };
    const completedAt = Number(task.finished_at || task.updated_at || 0);
    if (completedAt > 0) output.completed_at = completedAt;
    if (task.status === "FAILURE") {
      output.error = { code: "video_generation_failed", message: "The video generation task failed." };
    }
    return output;
  },
};

protocols.openai_video = {
  decodeRequest: function (ctx) {
    if (!ctx.body || (ctx.body.kind !== "json" && ctx.body.kind !== "multipart")) throw new Error("JSON or multipart body required");
    if (ctx.body.kind === "json") {
      if (!isPlainObject(ctx.body.value)) throw new Error("JSON object required");
      const req = ctx.body.value;
      const seconds = req.seconds === undefined ? req.duration : req.seconds;
      if (seconds !== undefined && (!Number.isFinite(Number(seconds)) || Number(seconds) <= 0 || Number(seconds) > MAX_SECONDS))
        throw new Error("seconds must be between 1 and " + MAX_SECONDS);
      const target = resolveTarget({ model: ctx.model, upstreamModel: ctx.upstreamModel, settings: ctx.settings }, req);
      referenceMedia({ model: ctx.model, settings: ctx.settings, requestBody: req, files: [] });
      return {
        kind: "submit",
        model: ctx.model,
        action: req.input_reference || req.image || req.images ? "image_to_video" : "text_to_video",
        requestBody: Object.assign({}, req, { model: ctx.model }),
      };
    }
    const first = function (name) {
      const values = (ctx.body.fields || {})[name] || [];
      if (values.length > 1) throw new Error(name + " must be provided once");
      return values[0];
    };
    const req = {};
    const fields = ctx.body.fields || {};
    for (const name of Object.keys(fields)) {
      req[name] = first(name);
    }
    for (const name of ["images", "videos", "audios", "media", "enabled_images"]) {
      if (req[name] === undefined) continue;
      try { req[name] = JSON.parse(req[name]); } catch (e) { throw new Error(name + " must be a JSON array string"); }
      if (!Array.isArray(req[name])) throw new Error(name + " must be a JSON array string");
    }
    let hasInputReferenceFile = false;
    for (const file of ctx.body.files || []) {
      if (["input_reference", "images", "image", "videos", "video", "audios", "audio"].indexOf(file.field) < 0) throw new Error("unexpected file field: " + file.field);
      if (file.field === "input_reference") {
        if (hasInputReferenceFile) throw new Error("input_reference must be provided once");
        hasInputReferenceFile = true;
      }
    }
    if (hasInputReferenceFile && req.input_reference === undefined) req.input_reference = "request_file:input_reference";
    if (req.metadata !== undefined) {
      let parsed;
      try {
        parsed = JSON.parse(req.metadata);
      } catch (e) {
        throw new Error("metadata must be a JSON object string");
      }
      if (!isPlainObject(parsed)) throw new Error("metadata must be a JSON object string");
      req.metadata = parsed;
    }
    const target = resolveTarget({ model: ctx.model, upstreamModel: ctx.model, settings: ctx.settings }, req);
    referenceMedia({ model: ctx.model, settings: ctx.settings, requestBody: req, files: ctx.body.files || [] });
    if (req.seconds !== undefined) req.seconds = Number(req.seconds);
    else if (req.duration !== undefined) req.seconds = Number(req.duration);
    const seconds = req.seconds === undefined ? req.duration : req.seconds;
    if (seconds !== undefined && (!Number.isFinite(Number(seconds)) || Number(seconds) <= 0 || Number(seconds) > MAX_SECONDS))
      throw new Error("seconds must be between 1 and " + MAX_SECONDS);
    return {
      kind: "submit",
      model: ctx.model,
      action: hasInputReferenceFile || req.input_reference || req.image || (Array.isArray(req.images) && req.images.length > 0) ? "image_to_video" : "text_to_video",
      requestBody: Object.assign({}, req, { model: ctx.model }),
    };
  },
  render: function (ctx, task) {
    if (task.data && isPlainObject(task.data)) return task.data;
    return legacyRenderers.openai_video(task);
  },
};
