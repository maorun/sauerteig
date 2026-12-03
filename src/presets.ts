import {
  isFlourType,
  parseTrackerInputsObject,
  type FlourType,
  type TrackerInputs,
} from './calc';

export const MAX_CUSTOM_PRESETS = 12;
export const MAX_PRESET_NAME_LEN = 40;
export const MAX_PRESET_ID_LEN = 64;

export interface TrackerPreset {
  id: string;
  name: string;
  flour: FlourType;
  inputs: TrackerInputs;
  builtin?: boolean;
}

export const BUILTIN_PRESETS: readonly TrackerPreset[] = [
  {
    id: 'builtin-bake-220',
    name: 'Back-Sauerteig 220 g (1:5:5 · 20 °C)',
    flour: 'rye-whole',
    inputs: { ratio: { flour: 5, water: 5, starter: 1 }, tempC: 20, targetTempC: 20, leadHours: 0, totalG: 220, goal: 'peak' },
    builtin: true,
  },
  {
    id: 'builtin-asg-2d',
    name: 'ASG 2 Tage (1:1:1 · 30 g · 20→5 °C)',
    flour: 'rye-whole',
    inputs: { ratio: { flour: 1, water: 1, starter: 1 }, tempC: 20, targetTempC: 5, leadHours: 1.5, totalG: 30, goal: 'end' },
    builtin: true,
  },
  {
    id: 'builtin-asg-4d',
    name: 'ASG 4 Tage (1:2:2 · 50 g · 20→5 °C)',
    flour: 'rye-whole',
    inputs: { ratio: { flour: 2, water: 2, starter: 1 }, tempC: 20, targetTempC: 5, leadHours: 1.5, totalG: 50, goal: 'end' },
    builtin: true,
  },
];

const BUILTIN_IDS = new Set(BUILTIN_PRESETS.map((p) => p.id));

export function isBuiltinPresetId(id: string): boolean {
  return BUILTIN_IDS.has(id);
}

export function clonePreset(p: TrackerPreset): TrackerPreset {
  return {
    id: p.id,
    name: p.name,
    flour: p.flour,
    inputs: { ...p.inputs, ratio: { ...p.inputs.ratio } },
    builtin: Boolean(p.builtin),
  };
}

export function getAllPresets(custom: readonly TrackerPreset[]): TrackerPreset[] {
  return [...BUILTIN_PRESETS.map(clonePreset), ...custom.map(clonePreset)];
}

function toFlatInputs(inputs: TrackerInputs): Record<string, unknown> {
  const { ratio, tempC, targetTempC, leadHours, totalG, goal } = inputs;
  return {
    flour: ratio.flour,
    water: ratio.water,
    starter: ratio.starter,
    tempC,
    targetTempC,
    leadHours,
    totalG,
    goal,
  };
}

/** Parses stored custom presets JSON. Returns null for missing, corrupt, or invalid entries. */
export function parseCustomPresets(raw: string | null): TrackerPreset[] | null {
  if (raw === null) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(data) || data.length > MAX_CUSTOM_PRESETS) return null;
  const seenIds = new Set<string>();
  const result: TrackerPreset[] = [];
  for (const item of data) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
    const { id, name, flour, inputs } = item as Record<string, unknown>;
    if (typeof id !== 'string') return null;
    const trimmedId = id.trim();
    if (trimmedId.length === 0 || trimmedId.length > MAX_PRESET_ID_LEN || isBuiltinPresetId(trimmedId) || seenIds.has(trimmedId)) {
      return null;
    }
    if (typeof name !== 'string') return null;
    const trimmedName = name.trim();
    if (trimmedName.length === 0 || trimmedName.length > MAX_PRESET_NAME_LEN) return null;
    if (!isFlourType(flour)) return null;
    const parsedInputs = parseTrackerInputsObject(inputs);
    if (!parsedInputs) return null;
    seenIds.add(trimmedId);
    result.push({ id: trimmedId, name: trimmedName, flour, inputs: parsedInputs, builtin: false });
  }
  return result;
}

export function serializeCustomPresets(presets: readonly TrackerPreset[]): string {
  const custom = presets.filter((p) => !p.builtin);
  return JSON.stringify(
    custom.map((p) => ({
      id: p.id,
      name: p.name,
      flour: p.flour,
      inputs: toFlatInputs(p.inputs),
    })),
  );
}

/** Validates and appends a custom preset without mutating the existing list. */
export function addCustomPreset(
  existing: readonly TrackerPreset[],
  name: string,
  flour: FlourType,
  inputs: TrackerInputs,
  id: string,
): TrackerPreset[] {
  if (existing.length >= MAX_CUSTOM_PRESETS) {
    throw new RangeError(`cannot store more than ${MAX_CUSTOM_PRESETS} custom presets`);
  }
  const trimmedName = name.trim();
  if (trimmedName.length === 0 || trimmedName.length > MAX_PRESET_NAME_LEN) {
    throw new RangeError(`preset name must be between 1 and ${MAX_PRESET_NAME_LEN} characters`);
  }
  const trimmedId = id.trim();
  if (
    trimmedId.length === 0 ||
    trimmedId.length > MAX_PRESET_ID_LEN ||
    isBuiltinPresetId(trimmedId) ||
    existing.some((p) => p.id === trimmedId)
  ) {
    throw new RangeError('preset id must be unique and non-empty');
  }
  if (!isFlourType(flour)) {
    throw new RangeError(`unknown flour type: ${String(flour)}`);
  }
  const validatedInputs = parseTrackerInputsObject(toFlatInputs(inputs));
  if (!validatedInputs) {
    throw new RangeError('invalid tracker inputs for preset');
  }
  return [...existing.map(clonePreset), { id: trimmedId, name: trimmedName, flour, inputs: validatedInputs, builtin: false }];
}

/** Returns a new list without the preset matching `id`, leaving the input array untouched. */
export function removeCustomPreset(existing: readonly TrackerPreset[], id: string): TrackerPreset[] {
  return existing.filter((p) => p.id !== id).map(clonePreset);
}
