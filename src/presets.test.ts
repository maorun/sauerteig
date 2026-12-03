import { describe, expect, it } from 'vitest';
import type { TrackerInputs } from './calc';
import {
  addCustomPreset,
  BUILTIN_PRESETS,
  getAllPresets,
  isBuiltinPresetId,
  MAX_CUSTOM_PRESETS,
  MAX_PRESET_NAME_LEN,
  parseCustomPresets,
  removeCustomPreset,
  serializeCustomPresets,
  type TrackerPreset,
} from './presets';

const sampleInputs: TrackerInputs = {
  ratio: { flour: 5, water: 5, starter: 1 },
  tempC: 21,
  targetTempC: 21,
  leadHours: 0,
  totalG: 220,
  goal: 'peak',
};

describe('presets', () => {
  it('provides builtin presets and clones them in getAllPresets', () => {
    expect(BUILTIN_PRESETS.map((p) => p.id)).toEqual(['builtin-bake-220', 'builtin-asg-2d', 'builtin-asg-4d']);
    expect(isBuiltinPresetId('builtin-bake-220')).toBe(true);
    expect(isBuiltinPresetId('custom-1')).toBe(false);

    const all = getAllPresets([]);
    expect(all).toHaveLength(3);
    all[0].inputs.ratio.flour = 999;
    expect(BUILTIN_PRESETS[0].inputs.ratio.flour).toBe(5);
  });

  it('adds and removes custom presets without mutating the source array', () => {
    const start: TrackerPreset[] = [];
    const added = addCustomPreset(start, '  Mein Brot  ', 'rye-whole', sampleInputs, 'custom-1');
    expect(start).toHaveLength(0);
    expect(added).toHaveLength(1);
    expect(added[0]).toEqual({
      id: 'custom-1',
      name: 'Mein Brot',
      flour: 'rye-whole',
      inputs: sampleInputs,
      builtin: false,
    });

    const removed = removeCustomPreset(added, 'custom-1');
    expect(added).toHaveLength(1);
    expect(removed).toHaveLength(0);
  });

  it('round-trips custom presets through serializeCustomPresets and parseCustomPresets', () => {
    const custom = addCustomPreset([], 'Kühlschrank Test', 'wheat-white', { ...sampleInputs, targetTempC: 5, leadHours: 1.5, goal: 'end' }, 'c-1');
    const serialized = serializeCustomPresets([...BUILTIN_PRESETS, ...custom]);
    const parsed = parseCustomPresets(serialized);
    expect(parsed).toEqual(custom);
  });

  it('enforces capacity and rejects invalid arguments in addCustomPreset', () => {
    let list: TrackerPreset[] = [];
    for (let i = 0; i < MAX_CUSTOM_PRESETS; i++) {
      list = addCustomPreset(list, `Preset ${i}`, 'rye-whole', sampleInputs, `id-${i}`);
    }
    expect(() => addCustomPreset(list, 'Overflow', 'rye-whole', sampleInputs, 'id-overflow')).toThrow(RangeError);
    expect(() => addCustomPreset([], '   ', 'rye-whole', sampleInputs, 'c-1')).toThrow(RangeError);
    expect(() => addCustomPreset([], 'x'.repeat(MAX_PRESET_NAME_LEN + 1), 'rye-whole', sampleInputs, 'c-1')).toThrow(RangeError);
    expect(() => addCustomPreset([], 'Builtin collision', 'rye-whole', sampleInputs, 'builtin-bake-220')).toThrow(RangeError);
    expect(() => addCustomPreset(list.slice(0, 1), 'Duplicate id', 'rye-whole', sampleInputs, 'id-0')).toThrow(RangeError);
    expect(() => addCustomPreset([], 'Bad flour', 'bad' as never, sampleInputs, 'c-1')).toThrow(RangeError);
    expect(() => addCustomPreset([], 'Bad inputs', 'rye-whole', { ...sampleInputs, totalG: 0 }, 'c-1')).toThrow(RangeError);
  });

  it('rejects corrupt, duplicate, builtin-colliding, or out-of-range stored presets', () => {
    const validRawItem = {
      id: 'c-1',
      name: 'Brot',
      flour: 'rye-whole',
      inputs: { flour: 5, water: 5, starter: 1, tempC: 20, targetTempC: 20, leadHours: 0, totalG: 220, goal: 'peak' },
    };
    expect(parseCustomPresets(null)).toBeNull();
    expect(parseCustomPresets('not json')).toBeNull();
    expect(parseCustomPresets('{}')).toBeNull();
    expect(parseCustomPresets(JSON.stringify(Array.from({ length: MAX_CUSTOM_PRESETS + 1 }, (_, i) => ({ ...validRawItem, id: `id-${i}` }))))).toBeNull();
    expect(parseCustomPresets(JSON.stringify([validRawItem, validRawItem]))).toBeNull();
    expect(parseCustomPresets(JSON.stringify([{ ...validRawItem, id: 'builtin-asg-2d' }]))).toBeNull();
    expect(parseCustomPresets(JSON.stringify([{ ...validRawItem, id: '   ' }]))).toBeNull();
    expect(parseCustomPresets(JSON.stringify([{ ...validRawItem, name: '   ' }]))).toBeNull();
    expect(parseCustomPresets(JSON.stringify([{ ...validRawItem, name: 'x'.repeat(MAX_PRESET_NAME_LEN + 1) }]))).toBeNull();
    expect(parseCustomPresets(JSON.stringify([{ ...validRawItem, flour: 'oats' }]))).toBeNull();
    expect(parseCustomPresets(JSON.stringify([{ ...validRawItem, inputs: { ...validRawItem.inputs, totalG: 0 } }]))).toBeNull();
    expect(parseCustomPresets(JSON.stringify([{ ...validRawItem, builtin: true }]))?.[0].builtin).toBe(false);
  });
});
