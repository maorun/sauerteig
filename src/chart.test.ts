import { describe, expect, it } from 'vitest';
import { calcTiming } from './calc';
import { buildChartData, estimateActivity, renderChartSvg, tempAtHours } from './chart';

const ratio = { flour: 1, water: 1, starter: 1 };

describe('estimateActivity', () => {
  const timing = calcTiming(ratio, 20, 'rye-whole');

  it('starts at 0, peaks at 1.0, and drops to 0 by rescueEndHours', () => {
    expect(estimateActivity(0, timing)).toBe(0);
    expect(estimateActivity(-1, timing)).toBe(0);
    expect(estimateActivity(timing.peakHours, timing)).toBe(1);
    expect(estimateActivity(timing.refreshStartHours, timing)).toBeCloseTo(0.25, 6);
    expect(estimateActivity(timing.windowEndHours, timing)).toBeCloseTo(0.15, 6);
    expect(estimateActivity(timing.rescueEndHours, timing)).toBe(0);
    expect(estimateActivity(timing.rescueEndHours + 2, timing)).toBe(0);
  });
});

describe('tempAtHours', () => {
  it('holds startTempC during leadHours and decays exponentially afterward', () => {
    expect(tempAtHours(-1, 20, 6, 2)).toBe(20);
    expect(tempAtHours(0, 20, 6, 2)).toBe(20);
    expect(tempAtHours(2, 20, 6, 2)).toBe(20);
    const mid = tempAtHours(2.8, 20, 6, 2);
    expect(mid).toBeLessThan(20);
    expect(mid).toBeGreaterThan(6);
    expect(tempAtHours(20, 20, 6, 2)).toBeCloseTo(6, 4);
  });

  it('starts cooling immediately when leadHours is 0 and warms when targetTempC > startTempC', () => {
    expect(tempAtHours(0.8, 20, 6, 0)).toBeLessThan(20);
    const warmed = tempAtHours(0.8, 6, 24, 0);
    expect(warmed).toBeGreaterThan(6);
    expect(warmed).toBeLessThan(24);
    expect(tempAtHours(5, 24, 24, 0)).toBe(24);
  });
});

describe('buildChartData and renderChartSvg', () => {
  it('includes exact milestone points and renders positioned bands, paths, and now marker', () => {
    const timing = calcTiming(ratio, 20, 'rye-whole', { targetTempC: 6, leadHours: 2 });
    const elapsed = timing.peakHours * 0.5;
    const data = buildChartData(timing, 20, 6, 2, elapsed);
    expect(data.points[0].hours).toBe(0);
    expect(data.points[data.points.length - 1].hours).toBeCloseTo(timing.rescueEndHours, 6);
    expect(data.points.some((p) => Math.abs(p.hours - timing.peakHours) < 1e-6 && p.activity === 1)).toBe(true);
    expect(data.points.some((p) => Math.abs(p.hours - 2) < 1e-6 && p.tempC === 20)).toBe(true);
    expect(data.minTempC).toBe(5);
    expect(data.maxTempC).toBe(21);

    const svg = renderChartSvg(data);
    const warnMatch = svg.match(/<rect x="([^"]+)" y="16" width="([^"]+)" height="112" class="chart-band-warn"/);
    const errMatch = svg.match(/<rect x="([^"]+)" y="16" width="([^"]+)" height="112" class="chart-band-err"/);
    expect(warnMatch).not.toBeNull();
    expect(errMatch).not.toBeNull();
    const warnX = Number(warnMatch![1]);
    const warnW = Number(warnMatch![2]);
    const errX = Number(errMatch![1]);
    const errW = Number(errMatch![2]);
    expect(warnW).toBeGreaterThan(0);
    expect(errW).toBeGreaterThan(0);
    expect(errX).toBeCloseTo(warnX + warnW, 0);

    const nowMatch = svg.match(/<line x1="([^"]+)" y1="16" x2="([^"]+)" y2="234" class="chart-now"/);
    expect(nowMatch).not.toBeNull();
    const expectedNowX = 42 + (elapsed / data.maxHours) * (560 - 42 - 14);
    expect(Number(nowMatch![1])).toBeCloseTo(expectedNowX, 1);

    expect(svg).toContain('class="chart-line-act"');
    expect(svg).toContain('class="chart-line-temp"');
  });

  it('omits the lead marker when leadHours is 0 or >= maxHours, and omits now marker out of range', () => {
    const timing = calcTiming(ratio, 24, 'wheat-white');
    const zeroLead = renderChartSvg(buildChartData(timing, 24, 24, 0, -1));
    const overLead = renderChartSvg(buildChartData(timing, 24, 6, timing.rescueEndHours + 2, timing.rescueEndHours + 1));
    const noneNow = renderChartSvg(buildChartData(timing, 24, 24, 0, null));

    expect(zeroLead).not.toContain('class="chart-now"');
    expect(zeroLead).not.toContain('y1="156"');
    expect(overLead).not.toContain('class="chart-now"');
    expect(overLead).not.toContain('y1="156"');
    expect(noneNow).not.toContain('class="chart-now"');
  });
});
