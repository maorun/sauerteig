import { describe, expect, it } from 'vitest';
import {
  calcCombinedSchedule,
  calcFridgePlan,
  buildTrackerInputsFromFridge,
  FRIDGE_TRANSFER_START_TEMP_C,
  FRIDGE_TRANSFER_TARGET_TEMP_C,
  FRIDGE_DURATIONS,
  FRIDGE_OPTIONS,
  isFridgeDuration,
  buildSchedule,
  getDeadlineStatus,
  getGoalProgress,
  isTrackerGoal,
  checkStarterSupply,
  parseInventoryGrams,
  parseStarterInventory,
  buildInventoryAfterFeed,
  serializeStarterInventory,
  parseTrackerInputs,
  parseTrackerInputsObject,
  serializeTrackerInputs,
  MAX_TOTAL_G,
  MIN_TEMP_C,
  MAX_TEMP_C,
  MAX_INVENTORY_G,
  calcTargetOptions,
  MIN_STARTER_SHARE,
  MAX_STARTER_SHARE,
  starterShareForPeak,
  TARGET_TEMPS_C,
  calcAmounts,
  DEFAULT_FLOUR,
  FLOUR_LABELS,
  FLOUR_SPEED,
  FLOUR_TYPES,
  flourSpeedFactor,
  isFlourType,
  type FlourType,
  COLD_TEMP_STEP_C,
  COLD_TEMP_THRESHOLD_C,
  calcTiming,
  doublingTimeHours,
  getPhase,
  MAX_RATIO_PART,
  parseRatioParts,
  splitHours,
  addFeedingEntry,
  removeFeedingEntry,
  feedingIntervals,
  formatFeedingSummary,
  parseFeedingLog,
  serializeFeedingLog,
  MAX_FEEDING_LOG,
  type FeedingEntry,
} from './calc';

describe('calcAmounts', () => {
  it('splits 1:1:1 equally (regression)', () => {
    expect(calcAmounts({ flour: 1, water: 1, starter: 1 }, 300)).toEqual({
      flour: 100,
      water: 100,
      starter: 100,
    });
  });

  it('handles varied ratio 5:5:1 (hydration 100 %)', () => {
    const a = calcAmounts({ flour: 5, water: 5, starter: 1 }, 220);
    expect(a.flour).toBe(100);
    expect(a.water).toBe(100);
    expect(a.starter).toBe(20);
  });

  it('handles high hydration 1:2:1', () => {
    const a = calcAmounts({ flour: 1, water: 2, starter: 1 }, 200);
    expect(a).toEqual({ flour: 50, water: 100, starter: 50 });
  });

  it('rounds a fractional total once', () => {
    const a = calcAmounts({ flour: 1, water: 1, starter: 1 }, 100.4);
    expect(a.flour + a.water + a.starter).toBe(100);
  });

  it('sums to the requested total after rounding', () => {
    const a = calcAmounts({ flour: 1, water: 1, starter: 1 }, 100);
    expect(a.flour + a.water + a.starter).toBe(100);
  });

  it('rejects invalid input', () => {
    expect(() => calcAmounts({ flour: 0, water: 1, starter: 1 }, 100)).toThrow();
    expect(() => calcAmounts({ flour: 1, water: -1, starter: 1 }, 100)).toThrow();
    expect(() => calcAmounts({ flour: 1, water: 1, starter: 1 }, 0)).toThrow();
    expect(() => calcAmounts({ flour: 1, water: 1, starter: NaN }, 10)).toThrow();
  });
});

describe('parseRatioParts', () => {
  it('parses three separate number strings', () => {
    expect(parseRatioParts('1', '2', '1')).toEqual({ flour: 1, water: 2, starter: 1 });
    expect(parseRatioParts(' 5 ', '5', '1')).toEqual({ flour: 5, water: 5, starter: 1 });
    expect(parseRatioParts('1', '1,5', '0.28')).toEqual({ flour: 1, water: 1.5, starter: 0.28 });
  });
  it('returns null for an empty, non-numeric or non-positive part', () => {
    expect(parseRatioParts('1', '', '1')).toBeNull();
    expect(parseRatioParts('1', '   ', '1')).toBeNull();
    expect(parseRatioParts('a', 'b', 'c')).toBeNull();
    expect(parseRatioParts('1', '0', '1')).toBeNull();
    expect(parseRatioParts('1', '1', '-1')).toBeNull();
    expect(parseRatioParts('1', '1', String(MAX_RATIO_PART + 1))).toBeNull();
    expect(parseRatioParts('1', '1', '1e308')).toBeNull();
    expect(parseRatioParts('1', '1', String(MAX_RATIO_PART))).not.toBeNull();
  });
  it('gives a ratio that yields the expected amounts and a slower peak for less starter', () => {
    const ratio = parseRatioParts('1', '1', '0.28')!;
    expect(calcAmounts(ratio, 228)).toEqual({ flour: 100, water: 100, starter: 28 });
    expect(calcTiming(ratio, 24).peakHours).toBeGreaterThan(calcTiming({ flour: 1, water: 1, starter: 1 }, 24).peakHours);
  });
});

describe('doublingTimeHours', () => {
  it('is the reference value at 24 °C', () => {
    expect(doublingTimeHours(24)).toBeCloseTo(3.5, 5);
  });
  it('halves per +7 °C and doubles per -7 °C', () => {
    expect(doublingTimeHours(31)).toBeCloseTo(1.75, 5);
    expect(doublingTimeHours(17)).toBeCloseTo(7, 5);
  });
  it('slows down much faster below the cold threshold (9 °C)', () => {
    expect(doublingTimeHours(COLD_TEMP_THRESHOLD_C)).toBeCloseTo(3.5 * Math.pow(2, (24 - COLD_TEMP_THRESHOLD_C) / 7), 5);
    const atCold = doublingTimeHours(COLD_TEMP_THRESHOLD_C);
    expect(doublingTimeHours(COLD_TEMP_THRESHOLD_C - COLD_TEMP_STEP_C)).toBeCloseTo(atCold * 2, 5);
  });
  it('is slow at low temperature', () => {
    expect(doublingTimeHours(4)).toBeGreaterThan(20);
  });
  it('clamps temperatures outside 4..38 °C', () => {
    expect(doublingTimeHours(-10)).toBe(doublingTimeHours(4));
    expect(doublingTimeHours(60)).toBe(doublingTimeHours(38));
  });
});

/** Starter-dilution factor of calcTiming, derived independently of hydration. */
function starterScaled(r: { flour: number; water: number; starter: number }): number {
  const fraction = r.starter / (r.flour + r.water + r.starter);
  return (Math.log2(1 / fraction) + 1) / (Math.log2(3) + 1);
}

describe('calcTiming', () => {
  const r111 = { flour: 1, water: 1, starter: 1 };

  it('gives about 5.5 h to peak for 1:1:1 at 24 °C', () => {
    const t = calcTiming(r111, 24);
    expect(t.peakHours).toBeCloseTo(3.5 * Math.log2(3), 5);
    expect(t.doublingHours).toBeLessThan(t.peakHours);
  });

  it('is faster with more starter (1:1:5 vs 1:1:1)', () => {
    expect(calcTiming({ flour: 1, water: 1, starter: 5 }, 24).peakHours).toBeLessThan(
      calcTiming(r111, 24).peakHours,
    );
  });

  it('is slower with less starter (10:10:1)', () => {
    expect(calcTiming({ flour: 10, water: 10, starter: 1 }, 24).peakHours).toBeGreaterThan(
      calcTiming(r111, 24).peakHours,
    );
  });

  it('is much slower at low temperature', () => {
    const cold = calcTiming(r111, 9).peakHours;
    expect(cold).toBeGreaterThan(calcTiming(r111, 24).peakHours * 2);
  });

  it('takes 2 to 4 days for rye-whole 1:1:1 at 7 °C in the fridge (regression)', () => {
    const t = calcTiming(r111, 7, 'rye-whole');
    expect(t.peakHours).toBeGreaterThanOrEqual(48);
    expect(t.peakHours).toBeLessThanOrEqual(96);
  });

  it('accounts for continuous cooling from startTempC to targetTempC', () => {
    const warm = calcTiming(r111, 20, 'rye-whole');
    const cold = calcTiming(r111, 6, 'rye-whole');
    const cooled = calcTiming(r111, 20, 'rye-whole', { targetTempC: 6, leadHours: 0 });
    expect(cooled.doublingHours).toBeGreaterThan(warm.doublingHours);
    expect(cooled.doublingHours).toBeLessThan(cold.doublingHours);
    expect(cooled.peakHours).toBeGreaterThan(warm.peakHours);
    expect(cooled.peakHours).toBeLessThan(cold.peakHours);
    expect(cooled.refreshStartHours).toBeGreaterThan(cooled.peakHours);
    expect(cooled.windowEndHours).toBeGreaterThan(cooled.refreshStartHours);
    expect(cooled.rescueEndHours).toBeGreaterThan(cooled.windowEndHours);
  });

  it('accelerates peak when ambient leadHours precede cooling', () => {
    const noLead = calcTiming(r111, 20, 'rye-whole', { targetTempC: 6, leadHours: 0 });
    const withLead = calcTiming(r111, 20, 'rye-whole', { targetTempC: 6, leadHours: 2 });
    expect(withLead.doublingHours).toBeLessThan(noLead.doublingHours);
    expect(withLead.peakHours).toBeLessThan(noLead.peakHours);
    expect(withLead.refreshStartHours).toBeLessThan(noLead.refreshStartHours);
    expect(withLead.windowEndHours).toBeLessThan(noLead.windowEndHours);
    expect(withLead.rescueEndHours).toBeLessThan(noLead.rescueEndHours);
  });

  it('handles continuous warming and milestones reached during leadHours', () => {
    const warm = calcTiming(r111, 24, 'wheat-white');
    const cold = calcTiming(r111, 6, 'wheat-white');
    const warmed = calcTiming(r111, 6, 'wheat-white', { targetTempC: 24, leadHours: 0 });
    expect(warmed.doublingHours).toBeGreaterThan(warm.doublingHours);
    expect(warmed.peakHours).toBeGreaterThan(warm.peakHours);
    expect(warmed.peakHours).toBeLessThan(cold.peakHours);
    expect(warmed.rescueEndHours).toBeGreaterThan(warmed.windowEndHours);

    const leadPeak = calcTiming(r111, 24, 'wheat-white', { targetTempC: 6, leadHours: 10 });
    expect(leadPeak.doublingHours).toBeCloseTo(warm.doublingHours, 6);
    expect(leadPeak.peakHours).toBeCloseTo(warm.peakHours, 6);
    expect(leadPeak.refreshStartHours).toBeGreaterThan(leadPeak.peakHours);
    expect(leadPeak.windowEndHours).toBeGreaterThan(leadPeak.refreshStartHours);
    expect(leadPeak.rescueEndHours).toBeGreaterThan(leadPeak.windowEndHours);
  });

  it('rejects invalid cooling options and non-finite start temperature', () => {
    expect(() => calcTiming(r111, NaN, 'wheat-white', { targetTempC: 6 })).toThrow(RangeError);
    expect(() => calcTiming(r111, 20, 'wheat-white', { targetTempC: NaN })).toThrow(RangeError);
    expect(() => calcTiming(r111, 20, 'wheat-white', { targetTempC: 6, leadHours: -1 })).toThrow(RangeError);
    expect(() => calcTiming(r111, 20, 'wheat-white', { targetTempC: 6, leadHours: 49 })).toThrow(RangeError);
  });

  it('is faster with high hydration, slower with low hydration', () => {
    const base = calcTiming(r111, 24).peakHours;
    expect(calcTiming({ flour: 1, water: 2, starter: 1 }, 24).peakHours).toBeLessThan(base);
    expect(calcTiming({ flour: 2, water: 1, starter: 1 }, 24).peakHours).toBeGreaterThan(base);
  });

  it('bounds the hydration effect to the factors 0.75 and 1.75 and slows 50 % hydration to 1.5x', () => {
    // Same starter fraction (1/3) keeps starterFactor at 1, so only hydration differs.
    const base = calcTiming(r111, 24).peakHours;
    expect(calcTiming({ flour: 1, water: 1000, starter: 500.5 }, 24).peakHours / base).toBeCloseTo(
      starterScaled({ flour: 1, water: 1000, starter: 500.5 }) * 0.75,
      5,
    );
    expect(calcTiming({ flour: 1000, water: 1, starter: 500.5 }, 24).peakHours / base).toBeCloseTo(
      starterScaled({ flour: 1000, water: 1, starter: 500.5 }) * 1.75,
      5,
    );
    expect(calcTiming({ flour: 2, water: 1, starter: 1.5 }, 24).peakHours / base).toBeCloseTo(1.5, 5);
  });

  it('gives exact values at the temperature limits', () => {
    const baseAtThreshold = 3.5 * 2 ** ((24 - COLD_TEMP_THRESHOLD_C) / 7);
    const doublingAt4 = baseAtThreshold * 2 ** ((COLD_TEMP_THRESHOLD_C - 4) / COLD_TEMP_STEP_C);
    expect(calcTiming(r111, 4).peakHours).toBeCloseTo(doublingAt4 * Math.log2(3), 5);
    expect(calcTiming(r111, 38).peakHours).toBeCloseTo(3.5 * 2 ** (-14 / 7) * Math.log2(3), 5);
  });

  it('storage window ends after peak', () => {
    const t = calcTiming(r111, 24);
    expect(t.windowEndHours).toBeGreaterThan(t.peakHours);
  });

  it('starts the refresh window after a decline as long as the rise and keeps it short', () => {
    const t = calcTiming(r111, 24);
    expect(t.refreshStartHours).toBeCloseTo(2 * t.peakHours, 10);
    expect(t.windowEndHours).toBeCloseTo(2.2 * t.peakHours, 10);
  });

  it('adds a rescue window of one doubling at the ambient temperature after the deadline', () => {
    for (const temp of [10, 18, 24, 30]) {
      const t = calcTiming(r111, temp);
      expect(t.rescueEndHours - t.windowEndHours).toBeCloseTo(doublingTimeHours(temp), 10);
    }
    expect(calcTiming(r111, 24).rescueEndHours - calcTiming(r111, 24).windowEndHours).toBeCloseTo(3.5, 10);
  });

  it('makes the rescue window depend on the temperature only, not on flour or ratio', () => {
    const rescue = (t: ReturnType<typeof calcTiming>) => t.rescueEndHours - t.windowEndHours;
    const base = rescue(calcTiming(r111, 22));
    expect(rescue(calcTiming({ flour: 5, water: 5, starter: 1 }, 22, 'rye-whole'))).toBeCloseTo(base, 10);
    expect(rescue(calcTiming(r111, 28))).toBeLessThan(base);
  });
});

describe('buildSchedule', () => {
  it('computes peak and storage window dates', () => {
    const start = new Date('2026-01-01T08:00:00Z');
    const s = buildSchedule(start, { peakHours: 6, doublingHours: 4.8, refreshStartHours: 8, windowEndHours: 9, rescueEndHours: 12 });
    expect(s.start).toEqual(start);
    expect(s.peak.toISOString()).toBe('2026-01-01T14:00:00.000Z');
    expect(s.refreshStart.toISOString()).toBe('2026-01-01T16:00:00.000Z');
    expect(s.windowEnd.toISOString()).toBe('2026-01-01T17:00:00.000Z');
    expect(s.rescueEnd.toISOString()).toBe('2026-01-01T20:00:00.000Z');
    expect(s.doubling.toISOString()).toBe('2026-01-01T12:48:00.000Z');
  });
});

describe('getPhase', () => {
  const timing = { peakHours: 6, doublingHours: 4.8, refreshStartHours: 12, windowEndHours: 13.2, rescueEndHours: 16 };
  it('walks through the phases', () => {
    expect(getPhase(0, timing).name).toBe('lag');
    expect(getPhase(2, timing).name).toBe('growth');
    expect(getPhase(6, timing).name).toBe('peak');
    expect(getPhase(8, timing).name).toBe('decline');
    expect(getPhase(12.5, timing).name).toBe('refresh');
    expect(getPhase(14, timing).name).toBe('rescue');
    expect(getPhase(17, timing).name).toBe('over');
  });
  it('switches phases exactly at the boundaries', () => {
    // doubling*0.25 = 1.2 h, peak band = 0.6 h, refresh 12..13.2 h, rescue until 16 h
    expect(getPhase(1.19, timing).name).toBe('lag');
    expect(getPhase(1.2, timing).name).toBe('growth');
    expect(getPhase(5.39, timing).name).toBe('growth');
    expect(getPhase(5.4, timing).name).toBe('peak');
    expect(getPhase(6.6, timing).name).toBe('peak');
    expect(getPhase(6.61, timing).name).toBe('decline');
    expect(getPhase(11.99, timing).name).toBe('decline');
    expect(getPhase(12, timing).name).toBe('refresh');
    expect(getPhase(13.2, timing).name).toBe('refresh');
    expect(getPhase(13.21, timing).name).toBe('rescue');
    expect(getPhase(16, timing).name).toBe('rescue');
    expect(getPhase(16.01, timing).name).toBe('over');
  });
  it('reports progress 0..1 and clamps', () => {
    expect(getPhase(-1, timing).progress).toBe(0);
    expect(getPhase(3, timing).progress).toBeCloseTo(0.5, 5);
    expect(getPhase(20, timing).progress).toBe(1);
  });
});

describe('splitHours', () => {
  it('formats hours and minutes', () => {
    expect(splitHours(5.5)).toEqual({ hours: 5, minutes: 30 });
    expect(splitHours(1.999)).toEqual({ hours: 2, minutes: 0 });
    expect(splitHours(0)).toEqual({ hours: 0, minutes: 0 });
  });
});

describe('calcTargetOptions', () => {
  const start = new Date('2026-01-01T08:00:00Z');
  const at = (h: number) => new Date(start.getTime() + h * 3_600_000);

  it('throws for a target that is not after the start', () => {
    expect(() => calcTargetOptions(start, start, 150)).toThrow(RangeError);
    expect(() => calcTargetOptions(at(-1), start, 150)).toThrow(RangeError);
  });

  it.each([4, 8, 12, 24])('round-trips %i h through calcTiming (regression)', (h) => {
    const options = calcTargetOptions(at(h), start, 200);
    expect(options.length).toBeGreaterThan(0);
    for (const o of options) {
      expect(calcTiming(o.ratio, o.tempC).peakHours).toBeCloseTo(h, 6);
      expect(o.starterShare).toBeGreaterThanOrEqual(MIN_STARTER_SHARE);
      expect(o.starterShare).toBeLessThanOrEqual(MAX_STARTER_SHARE);
      expect(o.amounts.flour + o.amounts.water + o.amounts.starter).toBe(200);
    }
  });

  it('needs less starter at warmer temperatures', () => {
    const options = calcTargetOptions(at(12), start, 300);
    for (let i = 1; i < options.length; i++) {
      expect(options[i].starterShare).toBeLessThan(options[i - 1].starterShare);
    }
  });

  it('filters extreme ratios', () => {
    // 4 h at 18 °C needs more starter than the upper bound allows.
    const temps = calcTargetOptions(at(4), start, 200).map((o) => o.tempC);
    expect(temps).not.toContain(18);
    // 24 h at 28 °C needs less starter than the lower bound allows.
    expect(calcTargetOptions(at(24), start, 200).map((o) => o.tempC)).not.toContain(28);
    // Very short target: no option at all.
    expect(calcTargetOptions(at(0.5), start, 200)).toEqual([]);
  });

  it.each([
    ['upper', 3, 3 - 1e-6, 3 + 1e-6],
    ['lower', 0.05, 0.05 + 1e-6, 0.05 - 1e-6],
  ])('applies the %s starter share bound', (_name, _bound, inside, outside) => {
    const hours = (s: number) => calcTiming({ flour: 1, water: 1, starter: s }, 24).peakHours;
    expect(calcTargetOptions(at(hours(inside)), start, 1000, [24])).toHaveLength(1);
    expect(calcTargetOptions(at(hours(outside)), start, 1000, [24])).toHaveLength(0);
  });

  it('skips options whose amounts round to zero grams', () => {
    // 2 g split as 1 g flour, 1 g water and 0 g starter: every option is dropped.
    expect(calcTargetOptions(at(8), start, 2)).toEqual([]);
    expect(calcTargetOptions(at(8), start, 200).length).toBeGreaterThan(0);
  });

  it.each([0.1, 0.5, 1, 2.5])('inverts the formula at every temperature for s = %f', (s) => {
    for (const t of TARGET_TEMPS_C) {
      const peak = calcTiming({ flour: 1, water: 1, starter: s }, t).peakHours;
      expect(starterShareForPeak(peak, t)).toBeCloseTo(s, 9);
    }
  });

  it('returns null for impossible durations', () => {
    expect(starterShareForPeak(0, 22)).toBeNull();
    expect(starterShareForPeak(Number.NaN, 22)).toBeNull();
    // Shorter than a pure-starter refill can take: share would be infinite.
    expect(starterShareForPeak(0.1, 22)).toBeNull();
  });
});

describe('flour types', () => {
  const ratio = { flour: 1, water: 1, starter: 1 };

  it('defines the speed factor of each flour type', () => {
    expect(FLOUR_SPEED).toEqual({
      'rye-whole': 0.65,
      rye: 0.75,
      'wheat-whole': 0.78,
      spelt: 0.9,
      'wheat-white': 1,
    });
    for (const f of FLOUR_TYPES) {
      expect(flourSpeedFactor(f)).toBe(FLOUR_SPEED[f]);
      expect(FLOUR_LABELS[f]).not.toBe('');
    }
  });

  it('uses wheat 550 as baseline and default', () => {
    expect(DEFAULT_FLOUR).toBe('wheat-white');
    expect(flourSpeedFactor()).toBe(1);
    expect(calcTiming(ratio, 24, 'wheat-white')).toEqual(calcTiming(ratio, 24));
  });

  it('validates flour types', () => {
    expect(isFlourType('rye-whole')).toBe(true);
    expect(isFlourType('toString')).toBe(false);
    expect(isFlourType(undefined)).toBe(false);
    expect(() => flourSpeedFactor('corn' as FlourType)).toThrow(RangeError);
  });

  it.each(FLOUR_TYPES)('scales peak and window of %s by its speed factor', (f) => {
    const base = calcTiming(ratio, 24);
    const t = calcTiming(ratio, 24, f);
    expect(t.peakHours).toBeCloseTo(base.peakHours * FLOUR_SPEED[f], 9);
    expect(t.doublingHours).toBeCloseTo(base.doublingHours * FLOUR_SPEED[f], 9);
    expect(t.windowEndHours).toBeCloseTo(base.windowEndHours * FLOUR_SPEED[f], 9);
  });

  it('orders the flours from fastest to slowest', () => {
    const peaks = FLOUR_TYPES.map((f) => calcTiming(ratio, 24, f).peakHours);
    for (let i = 1; i < peaks.length; i++) expect(peaks[i]).toBeGreaterThan(peaks[i - 1]);
  });

  it('lets rye whole grain peak at least 20 % earlier than white wheat', () => {
    const rye = calcTiming(ratio, 24, 'rye-whole').peakHours;
    const wheat = calcTiming(ratio, 24, 'wheat-white').peakHours;
    expect(rye).toBeLessThan(wheat * 0.8);
  });

  describe('target time round trip', () => {
    const start = new Date('2026-03-01T08:00:00Z');
    const at = (h: number) => new Date(start.getTime() + h * 3_600_000);

    it.each(FLOUR_TYPES)('reproduces the target duration with %s', (f) => {
      const options = calcTargetOptions(at(10), start, 1000, [20, 24], f);
      expect(options.length).toBeGreaterThan(0);
      for (const o of options) {
        expect(o.flour).toBe(f);
        expect(calcTiming(o.ratio, o.tempC, f).peakHours).toBeCloseTo(10, 6);
      }
    });

    it('needs more starter with slower flour for the same target', () => {
      const share = (f: FlourType) => calcTargetOptions(at(8), start, 1000, [24], f)[0].starterShare;
      expect(share('rye-whole')).toBeLessThan(share('wheat-white'));
    });

    it('inverts starterShareForPeak per flour', () => {
      for (const f of FLOUR_TYPES) {
        const s = starterShareForPeak(8, 22, f);
        expect(s).not.toBeNull();
        expect(calcTiming({ flour: 1, water: 1, starter: s as number }, 22, f).peakHours).toBeCloseTo(8, 9);
      }
    });

    it('defaults to wheat 550 like before', () => {
      expect(calcTargetOptions(at(10), start, 1000)).toEqual(
        calcTargetOptions(at(10), start, 1000, TARGET_TEMPS_C, 'wheat-white'),
      );
    });
  });
});

describe('starter inventory', () => {
  const inv = { grams: 120, flour: 'rye' as FlourType, refreshedAt: '2026-11-20T08:00:00.000Z' };

  it('round-trips through serialization', () => {
    expect(parseStarterInventory(serializeStarterInventory(inv))).toEqual(inv);
  });
  it('rejects missing, corrupt and invalid data', () => {
    expect(parseStarterInventory(null)).toBeNull();
    expect(parseStarterInventory('not json')).toBeNull();
    expect(parseStarterInventory('42')).toBeNull();
    expect(parseStarterInventory(JSON.stringify({ ...inv, grams: -1 }))).toBeNull();
    expect(parseStarterInventory(JSON.stringify({ ...inv, grams: MAX_INVENTORY_G + 1 }))).toBeNull();
    expect(parseStarterInventory(JSON.stringify({ ...inv, grams: '120' }))).toBeNull();
    expect(parseStarterInventory(JSON.stringify({ ...inv, flour: 'corn' }))).toBeNull();
    expect(parseStarterInventory(JSON.stringify({ ...inv, refreshedAt: 'yesterday' }))).toBeNull();
  });
  it('rejects arrays and a missing timestamp field', () => {
    expect(parseStarterInventory('[]')).toBeNull();
    expect(parseStarterInventory(JSON.stringify({ grams: 1, flour: 'rye' }))).toBeNull();
  });
  it('keeps an unset timestamp as null', () => {
    const unset = { ...inv, refreshedAt: null };
    expect(parseStarterInventory(serializeStarterInventory(unset))).toEqual(unset);
  });
  it('round-trips each flour type', () => {
    for (const flour of FLOUR_TYPES) {
      expect(parseStarterInventory(serializeStarterInventory({ ...inv, flour }))?.flour).toBe(flour);
    }
  });
  it('parses gram input within bounds only', () => {
    expect(parseInventoryGrams('12,5')).toBe(12.5);
    expect(parseInventoryGrams('0')).toBe(0);
    expect(parseInventoryGrams('')).toBeNull();
    expect(parseInventoryGrams('abc')).toBeNull();
    expect(parseInventoryGrams('-1')).toBeNull();
    expect(parseInventoryGrams(String(MAX_INVENTORY_G + 1))).toBeNull();
  });
  it('rejects hex, exponent and non-finite gram input', () => {
    for (const bad of ['0x10', '1e3', 'Infinity', NaN, Infinity, null, undefined]) {
      expect(parseInventoryGrams(bad)).toBeNull();
    }
    expect(parseInventoryGrams(25)).toBe(25);
  });
  it('accepts a leading dot in gram input', () => {
    expect(parseInventoryGrams('.5')).toBe(0.5);
  });
  it('rejects inherited flour names and invalid timestamps', () => {
    for (const flour of ['toString', '__proto__', 'constructor']) {
      expect(parseStarterInventory(JSON.stringify({ ...inv, flour }))).toBeNull();
    }
    expect(parseStarterInventory(JSON.stringify({ ...inv, refreshedAt: 5 }))).toBeNull();
    expect(parseStarterInventory(JSON.stringify({ ...inv, refreshedAt: '2026-13-45T99:99:99.000Z' }))).toBeNull();
  });
  it('rejects a loose timestamp string', () => {
    expect(parseStarterInventory(JSON.stringify({ ...inv, refreshedAt: '1' }))).toBeNull();
    expect(parseStarterInventory(JSON.stringify({ ...inv, refreshedAt: 'Nov 20 2026' }))).toBeNull();
  });
  it('accepts an empty stock of 0 g', () => {
    expect(parseStarterInventory(serializeStarterInventory({ ...inv, grams: 0 }))?.grams).toBe(0);
  });
  it('warns when the supply is below the needed starter', () => {
    expect(checkStarterSupply(20, 50)).toEqual({ sufficient: false, shortfall: 30 });
    expect(checkStarterSupply(49.5, 50)).toEqual({ sufficient: false, shortfall: 1 });
  });
  it('accepts an equal or larger supply', () => {
    expect(checkStarterSupply(50, 50)).toEqual({ sufficient: true, shortfall: 0 });
    expect(checkStarterSupply(80, 50)).toEqual({ sufficient: true, shortfall: 0 });
  });
  it('builds updated inventory after feeding and rejects invalid inputs', () => {
    const fed = new Date('2026-12-03T18:00:00Z');
    expect(buildInventoryAfterFeed(220.4, 'rye-whole', fed)).toEqual({
      grams: 220,
      flour: 'rye-whole',
      refreshedAt: '2026-12-03T18:00:00.000Z',
    });
    expect(() => buildInventoryAfterFeed(0, 'rye-whole', fed)).toThrow(RangeError);
    expect(() => buildInventoryAfterFeed(MAX_TOTAL_G + 1, 'rye-whole', fed)).toThrow(RangeError);
    expect(() => buildInventoryAfterFeed(100, 'invalid' as never, fed)).toThrow(RangeError);
    expect(() => buildInventoryAfterFeed(100, 'rye-whole', new Date(NaN))).toThrow(RangeError);
  });
});

describe('getDeadlineStatus', () => {
  const timing = { doublingHours: 4, peakHours: 8, refreshStartHours: 16, windowEndHours: 18, rescueEndHours: 21 };
  it('is ok before the peak and reports the time to the deadline', () => {
    expect(getDeadlineStatus(2, timing)).toEqual({ level: 'ok', hoursLeft: 16, rescueHoursLeft: 19 });
  });
  it('warns in the decline after the peak', () => {
    expect(getDeadlineStatus(9, timing)).toEqual({ level: 'soon', hoursLeft: 9, rescueHoursLeft: 12 });
  });
  it('turns urgent only in the refresh window', () => {
    expect(getDeadlineStatus(15, timing).level).toBe('soon');
    expect(getDeadlineStatus(17, timing).level).toBe('urgent');
    expect(getDeadlineStatus(18, timing)).toEqual({ level: 'urgent', hoursLeft: 0, rescueHoursLeft: 3 });
  });
  it('is overdue only in the rescue window', () => {
    expect(getDeadlineStatus(19, timing)).toEqual({ level: 'overdue', hoursLeft: -1, rescueHoursLeft: 2 });
    expect(getDeadlineStatus(21, timing).level).toBe('overdue');
  });
  it('is lost after the rescue window', () => {
    expect(getDeadlineStatus(22, timing)).toEqual({ level: 'lost', hoursLeft: -4, rescueHoursLeft: -1 });
  });
  it('switches level exactly at the boundaries', () => {
    expect(getDeadlineStatus(7.99, timing).level).toBe('ok');
    expect(getDeadlineStatus(8, timing).level).toBe('soon');
    expect(getDeadlineStatus(15.99, timing).level).toBe('soon');
    expect(getDeadlineStatus(16, timing).level).toBe('urgent');
    expect(getDeadlineStatus(18.01, timing).level).toBe('overdue');
    expect(getDeadlineStatus(21.01, timing).level).toBe('lost');
    expect(getDeadlineStatus(-2, timing)).toEqual({ level: 'ok', hoursLeft: 20, rescueHoursLeft: 23 });
  });
});

describe('fridge storage plan', () => {
  const fed = new Date('2026-11-22T10:00:00Z');
  it('offers the durations 2 days, 2-3 days, 4 days and 1 week', () => {
    expect(FRIDGE_DURATIONS).toEqual(['twoDays', 'short', 'fourDays', 'week']);
    expect(isFridgeDuration('twoDays')).toBe(true);
    expect(isFridgeDuration('fourDays')).toBe(true);
    expect(isFridgeDuration('week')).toBe(true);
    expect(isFridgeDuration('month')).toBe(false);
    expect(isFridgeDuration('toString')).toBe(false);
  });
  it('recommends a richer ratio for the longer storage', () => {
    const twoDays = FRIDGE_OPTIONS.twoDays.ratio;
    const short = FRIDGE_OPTIONS.short.ratio;
    const week = FRIDGE_OPTIONS.week.ratio;
    expect(twoDays.starter / (twoDays.flour + twoDays.water + twoDays.starter)).toBeGreaterThan(
      short.starter / (short.flour + short.water + short.starter),
    );
    expect(short.starter / (short.flour + short.water + short.starter)).toBeGreaterThan(
      week.starter / (week.flour + week.water + week.starter),
    );
  });
  it('plans the 2-day storage with 1:1:1 and re-feed after 2 days', () => {
    const plan = calcFridgePlan('twoDays', fed, 30);
    expect(plan.ratio).toEqual({ flour: 1, water: 1, starter: 1 });
    expect(plan.amounts).toEqual({ flour: 10, water: 10, starter: 10 });
    expect(plan.leadHours).toBe(1.5);
    expect(plan.coolAt.toISOString()).toBe('2026-11-22T11:30:00.000Z');
    expect(plan.nextFeed.toISOString()).toBe('2026-11-24T10:00:00.000Z');
  });
  it('plans the short storage with the re-feed after 3 days', () => {
    const plan = calcFridgePlan('short', fed, 150);
    expect(plan.ratio).toEqual({ flour: 2, water: 2, starter: 1 });
    expect(plan.amounts).toEqual({ flour: 60, water: 60, starter: 30 });
    expect(plan.leadHours).toBe(1.5);
    expect(plan.coolAt.toISOString()).toBe('2026-11-22T11:30:00.000Z');
    expect(plan.nextFeed.toISOString()).toBe('2026-11-25T10:00:00.000Z');
  });
  it('plans the 4-day storage with 1:2:2 and re-feed after 4 days', () => {
    const plan = calcFridgePlan('fourDays', fed, 50);
    expect(plan.ratio).toEqual({ flour: 2, water: 2, starter: 1 });
    expect(plan.amounts).toEqual({ flour: 20, water: 20, starter: 10 });
    expect(plan.leadHours).toBe(1.5);
    expect(plan.coolAt.toISOString()).toBe('2026-11-22T11:30:00.000Z');
    expect(plan.nextFeed.toISOString()).toBe('2026-11-26T10:00:00.000Z');
  });
  it('plans the week storage with the re-feed after 7 days', () => {
    const plan = calcFridgePlan('week', fed, 110);
    expect(plan.ratio).toEqual({ flour: 5, water: 5, starter: 1 });
    expect(plan.amounts).toEqual({ flour: 50, water: 50, starter: 10 });
    expect(plan.leadHours).toBe(1);
    expect(plan.coolAt.toISOString()).toBe('2026-11-22T11:00:00.000Z');
    expect(plan.nextFeed.toISOString()).toBe('2026-11-29T10:00:00.000Z');
  });
  it('keeps the amounts adding up to the total', () => {
    const a = calcFridgePlan('week', fed, 101).amounts;
    expect(a.flour + a.water + a.starter).toBe(101);
  });
  it('does not change the shared option table through the result', () => {
    calcFridgePlan('short', fed, 150).ratio.flour = 99;
    expect(FRIDGE_OPTIONS.short.ratio.flour).toBe(2);
  });
  it('rejects invalid input', () => {
    expect(() => calcFridgePlan('month' as never, fed, 150)).toThrow(RangeError);
    expect(() => calcFridgePlan('short', new Date(NaN), 150)).toThrow(RangeError);
    expect(() => calcFridgePlan('short', fed, 0)).toThrow(RangeError);
  });
  it('builds tracker inputs from a fridge plan without mutating the plan ratio', () => {
    const plan = calcFridgePlan('fourDays', fed, 50);
    const inputs = buildTrackerInputsFromFridge(plan, 50);
    expect(inputs).toEqual({
      ratio: { flour: 2, water: 2, starter: 1 },
      tempC: FRIDGE_TRANSFER_START_TEMP_C,
      targetTempC: FRIDGE_TRANSFER_TARGET_TEMP_C,
      leadHours: 1.5,
      totalG: 50,
      goal: 'end',
    });
    inputs.ratio.flour = 99;
    expect(plan.ratio.flour).toBe(2);
    expect(() => buildTrackerInputsFromFridge(plan, 0)).toThrow(RangeError);
    expect(() => buildTrackerInputsFromFridge(plan, MAX_TOTAL_G + 1)).toThrow(RangeError);
    expect(() => buildTrackerInputsFromFridge(plan, NaN)).toThrow(RangeError);
  });
});

describe('calcCombinedSchedule', () => {
  const start = new Date('2026-11-22T08:00:00Z');
  const schedule = buildSchedule(start, { peakHours: 6, doublingHours: 4.8, refreshStartHours: 8, windowEndHours: 9, rescueEndHours: 12 });
  it('moves from the peak at ambient temperature to the fridge at the window end', () => {
    const c = calcCombinedSchedule(schedule, 'short');
    expect(c.peak.toISOString()).toBe('2026-11-22T14:00:00.000Z');
    expect(c.transfer.toISOString()).toBe('2026-11-22T17:00:00.000Z');
    expect(c.ambientStableHours).toBe(3);
    expect(c.duration).toBe('short');
    expect(calcCombinedSchedule(schedule, 'week').duration).toBe('week');
  });
  it('ends the chilled storage after the days of the fridge option, counted from the transfer', () => {
    expect(calcCombinedSchedule(schedule, 'short').fridgeEnd.toISOString()).toBe('2026-11-25T17:00:00.000Z');
    expect(calcCombinedSchedule(schedule, 'week').fridgeEnd.toISOString()).toBe('2026-11-29T17:00:00.000Z');
  });
  it('follows the ambient temperature through calcTiming', () => {
    const ratio = { flour: 1, water: 1, starter: 1 };
    const cold = calcCombinedSchedule(buildSchedule(start, calcTiming(ratio, 20)), 'short');
    const warm = calcCombinedSchedule(buildSchedule(start, calcTiming(ratio, 28)), 'short');
    expect(cold.transfer.getTime()).toBeGreaterThan(warm.transfer.getTime());
    expect(cold.ambientStableHours).toBeGreaterThan(warm.ambientStableHours);
  });
  it('rejects invalid input', () => {
    expect(() => calcCombinedSchedule(schedule, 'month' as never)).toThrow(RangeError);
    expect(() => calcCombinedSchedule({ ...schedule, peak: new Date(NaN) }, 'short')).toThrow(RangeError);
    expect(() => calcCombinedSchedule({ ...schedule, windowEnd: new Date('2026-11-22T13:00:00Z') }, 'short')).toThrow(RangeError);
  });
});

describe('parseTrackerInputs', () => {
  const valid = { flour: 1, water: 1, starter: 5, tempC: 20, totalG: 150 };
  const raw = (patch: Record<string, unknown> = {}): string => JSON.stringify({ ...valid, ...patch });
  it('accepts valid stored values and defaults missing targetTempC, leadHours, and goal', () => {
    expect(parseTrackerInputs(raw())).toEqual({
      ratio: { flour: 1, water: 1, starter: 5 },
      tempC: 20,
      targetTempC: 20,
      leadHours: 0,
      totalG: 150,
      goal: 'peak',
    });
    expect(parseTrackerInputsObject(valid)).toEqual({
      ratio: { flour: 1, water: 1, starter: 5 },
      tempC: 20,
      targetTempC: 20,
      leadHours: 0,
      totalG: 150,
      goal: 'peak',
    });
    expect(parseTrackerInputsObject(null)).toBeNull();
    expect(parseTrackerInputsObject([])).toBeNull();
  });
  it('round-trips through serializeTrackerInputs', () => {
    const inputs = { ratio: { flour: 1, water: 2.5, starter: 0.05 }, tempC: 22.5, targetTempC: 6, leadHours: 2, totalG: 320, goal: 'end' as const };
    expect(parseTrackerInputs(serializeTrackerInputs(inputs))).toEqual(inputs);
  });
  it('accepts the limits', () => {
    expect(parseTrackerInputs(raw({ tempC: MIN_TEMP_C }))?.tempC).toBe(MIN_TEMP_C);
    expect(parseTrackerInputs(raw({ tempC: MAX_TEMP_C }))?.tempC).toBe(MAX_TEMP_C);
    expect(parseTrackerInputs(raw({ targetTempC: MIN_TEMP_C }))?.targetTempC).toBe(MIN_TEMP_C);
    expect(parseTrackerInputs(raw({ leadHours: 48 }))?.leadHours).toBe(48);
    expect(parseTrackerInputs(raw({ starter: MAX_RATIO_PART }))?.ratio.starter).toBe(MAX_RATIO_PART);
    expect(parseTrackerInputs(raw({ totalG: MAX_TOTAL_G }))?.totalG).toBe(MAX_TOTAL_G);
  });
  it('rejects missing, empty and corrupt data', () => {
    expect(parseTrackerInputs(null)).toBeNull();
    expect(parseTrackerInputs('')).toBeNull();
    expect(parseTrackerInputs('not json')).toBeNull();
    expect(parseTrackerInputs('null')).toBeNull();
    expect(parseTrackerInputs('[]')).toBeNull();
    expect(parseTrackerInputs('{}')).toBeNull();
  });
  it('rejects non-numeric values', () => {
    for (const key of [...Object.keys(valid), 'targetTempC', 'leadHours']) {
      expect(parseTrackerInputs(raw({ [key]: '5' }))).toBeNull();
      expect(parseTrackerInputs(raw({ [key]: '' }))).toBeNull();
      expect(parseTrackerInputs(raw({ [key]: null }))).toBeNull();
      expect(parseTrackerInputs(raw({ [key]: 'abc' }))).toBeNull();
    }
  });
  it('rejects out-of-range values', () => {
    expect(parseTrackerInputs(raw({ flour: 0 }))).toBeNull();
    expect(parseTrackerInputs(raw({ water: -1 }))).toBeNull();
    expect(parseTrackerInputs(raw({ starter: MAX_RATIO_PART + 1 }))).toBeNull();
    expect(parseTrackerInputs(raw({ tempC: MIN_TEMP_C - 0.5 }))).toBeNull();
    expect(parseTrackerInputs(raw({ tempC: MAX_TEMP_C + 0.5 }))).toBeNull();
    expect(parseTrackerInputs(raw({ targetTempC: MIN_TEMP_C - 0.5 }))).toBeNull();
    expect(parseTrackerInputs(raw({ leadHours: -0.5 }))).toBeNull();
    expect(parseTrackerInputs(raw({ leadHours: 49 }))).toBeNull();
    expect(parseTrackerInputs(raw({ goal: 'other' }))).toBeNull();
    expect(parseTrackerInputs(raw({ goal: null }))).toBeNull();
    expect(parseTrackerInputs(raw({ totalG: 0 }))).toBeNull();
    expect(parseTrackerInputs(raw({ totalG: MAX_TOTAL_G + 1 }))).toBeNull();
    expect(parseTrackerInputs('{"flour":1,"water":1,"starter":1e999,"tempC":20,"totalG":150}')).toBeNull();
  });
});

describe('tracker goal progress', () => {
  const timing = calcTiming({ flour: 1, water: 1, starter: 1 }, 24, 'wheat-white');
  it('validates TrackerGoal values', () => {
    expect(isTrackerGoal('peak')).toBe(true);
    expect(isTrackerGoal('end')).toBe(true);
    expect(isTrackerGoal('other')).toBe(false);
    expect(isTrackerGoal(null)).toBe(false);
  });
  it('computes progress toward peakHours or windowEndHours clamped to 0..1', () => {
    expect(getGoalProgress(-1, timing, 'peak')).toBe(0);
    expect(getGoalProgress(timing.peakHours * 0.5, timing, 'peak')).toBeCloseTo(0.5, 6);
    expect(getGoalProgress(timing.peakHours, timing, 'peak')).toBe(1);
    expect(getGoalProgress(timing.peakHours, timing, 'end')).toBeLessThan(1);
    expect(getGoalProgress(timing.windowEndHours * 0.5, timing, 'end')).toBeCloseTo(0.5, 6);
    expect(getGoalProgress(timing.windowEndHours, timing, 'end')).toBe(1);
    expect(getGoalProgress(timing.rescueEndHours, timing, 'end')).toBe(1);
  });
});

describe('feeding log', () => {
  const entry = (i: number): FeedingEntry => ({
    at: new Date(Date.UTC(2026, 0, 1, i)).toISOString(),
    ratio: { flour: 1, water: 1, starter: 1 },
    tempC: 24,
    flour: 'wheat-white',
  });

  it('adds entries oldest first without changing the input', () => {
    const log: FeedingEntry[] = [];
    const next = addFeedingEntry(addFeedingEntry(log, entry(0)), entry(1));
    expect(next.map((e) => e.at)).toEqual([entry(0).at, entry(1).at]);
    expect(log).toEqual([]);
  });

  it('keeps entries sorted chronologically when adding a past feeding', () => {
    const log = addFeedingEntry([], entry(3));
    const next = addFeedingEntry(log, entry(1));
    expect(next.map((e) => e.at)).toEqual([entry(1).at, entry(3).at]);
  });

  it('removes an entry by index without mutating the input and ignores out-of-range indices', () => {
    const log = [entry(0), entry(1), entry(2)];
    const removed = removeFeedingEntry(log, 1);
    expect(removed.map((e) => e.at)).toEqual([entry(0).at, entry(2).at]);
    expect(log).toHaveLength(3);
    expect(removeFeedingEntry(log, -1)).toEqual(log);
    expect(removeFeedingEntry(log, 3)).toEqual(log);
    expect(removeFeedingEntry(log, 1.5)).toEqual(log);
  });

  it('drops the oldest entry after 20 entries', () => {
    let log: FeedingEntry[] = [];
    for (let i = 0; i < MAX_FEEDING_LOG + 1; i++) log = addFeedingEntry(log, entry(i));
    expect(log).toHaveLength(MAX_FEEDING_LOG);
    expect(log[0].at).toBe(entry(1).at);
    expect(log[MAX_FEEDING_LOG - 1].at).toBe(entry(MAX_FEEDING_LOG).at);
  });

  it('rejects an invalid entry', () => {
    expect(() => addFeedingEntry([], { ...entry(0), tempC: 99 })).toThrow(RangeError);
    expect(() => addFeedingEntry([], { ...entry(0), at: 'yesterday' })).toThrow(RangeError);
  });

  it('round-trips the stored log', () => {
    const log = [entry(0), { ...entry(3), targetTempC: 6, leadHours: 2 }];
    expect(parseFeedingLog(serializeFeedingLog(log))).toEqual(log);
  });

  it('rejects out-of-range or non-number targetTempC or leadHours and accepts boundaries', () => {
    const minEntry = { ...entry(0), targetTempC: 4, leadHours: 0 };
    const maxEntry = { ...entry(0), targetTempC: 38, leadHours: 48 };
    expect(parseFeedingLog(serializeFeedingLog([minEntry, maxEntry]))).toEqual([minEntry, maxEntry]);

    expect(() => addFeedingEntry([], { ...entry(0), targetTempC: 99 })).toThrow(RangeError);
    expect(() => addFeedingEntry([], { ...entry(0), leadHours: -1 })).toThrow(RangeError);
    expect(parseFeedingLog(JSON.stringify([{ ...entry(0), targetTempC: 1 }]))).toBeNull();
    expect(parseFeedingLog(JSON.stringify([{ ...entry(0), targetTempC: '6' }]))).toBeNull();
    expect(parseFeedingLog(JSON.stringify([{ ...entry(0), targetTempC: null }]))).toBeNull();
    expect(parseFeedingLog(JSON.stringify([{ ...entry(0), leadHours: 99 }]))).toBeNull();
    expect(parseFeedingLog(JSON.stringify([{ ...entry(0), leadHours: '2' }]))).toBeNull();
    expect(parseFeedingLog(JSON.stringify([{ ...entry(0), leadHours: null }]))).toBeNull();
  });

  it('formats feeding summary with optional targetTempC and leadHours branches', () => {
    const fmt = {
      formatDateTime: () => 'Mi, 09.12., 10:00',
      formatNum: (n: number) => String(n).replace('.', ','),
      formatDuration: (h: number) => `${h} h 00 min`,
    };
    expect(formatFeedingSummary(entry(0), fmt)).toBe('Mi, 09.12., 10:00 – 1 : 1 : 1, 24 °C, Weizenmehl (Type 550)');
    expect(formatFeedingSummary({ ...entry(0), targetTempC: 24, leadHours: 0 }, fmt)).toBe(
      'Mi, 09.12., 10:00 – 1 : 1 : 1, 24 °C, Weizenmehl (Type 550)',
    );
    expect(formatFeedingSummary({ ...entry(0), targetTempC: 6, leadHours: 2 }, fmt)).toBe(
      'Mi, 09.12., 10:00 – 1 : 1 : 1, 24 → 6 °C, 2 h 00 min Anspringzeit, Weizenmehl (Type 550)',
    );
  });

  it('accepts exactly 20 stored entries', () => {
    const full = Array.from({ length: MAX_FEEDING_LOG }, (_, i) => entry(i));
    expect(parseFeedingLog(JSON.stringify(full))).toHaveLength(MAX_FEEDING_LOG);
  });

  it('round-trips each flour type', () => {
    const log = FLOUR_TYPES.map((flour, i) => ({ ...entry(i), flour }));
    expect(parseFeedingLog(serializeFeedingLog(log))).toEqual(log);
  });

  it('rejects corrupt stored data', () => {
    const good = entry(0);
    expect(parseFeedingLog(null)).toBeNull();
    expect(parseFeedingLog('{oops')).toBeNull();
    expect(parseFeedingLog('{}')).toBeNull();
    expect(parseFeedingLog(JSON.stringify([{ ...good, flour: 'corn' }]))).toBeNull();
    expect(parseFeedingLog(JSON.stringify([{ ...good, at: 'Jan 1 2026' }]))).toBeNull();
    expect(parseFeedingLog(JSON.stringify([{ ...good, tempC: 'warm' }]))).toBeNull();
    expect(parseFeedingLog(JSON.stringify([{ ...good, ratio: { flour: 1, water: 0, starter: 1 } }]))).toBeNull();
    expect(parseFeedingLog(JSON.stringify([good, null]))).toBeNull();
    const tooMany = Array.from({ length: MAX_FEEDING_LOG + 1 }, (_, i) => entry(i));
    expect(parseFeedingLog(JSON.stringify(tooMany))).toBeNull();
  });

  it('gives the hours since the previous entry', () => {
    expect(feedingIntervals([entry(0), entry(3), entry(4)])).toEqual([null, 3, 1]);
    expect(feedingIntervals([])).toEqual([]);
    expect(feedingIntervals([entry(5), entry(3)])).toEqual([null, 0]);
  });
});
