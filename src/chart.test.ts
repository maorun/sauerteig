import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { calcTiming } from './calc';
import {
  buildChartData,
  buildLastFeedingChartData,
  clientXToSvgX,
  estimateActivity,
  activityToSvgY,
  hoursToSvgX,
  renderChartHover,
  renderChartSvg,
  sampleChartAt,
  svgXToHours,
  tempAtHours,
} from './chart';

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

  it('formats Peak in hours and minutes matching the schedule for 10:10:1', () => {
    const timing = calcTiming({ flour: 10, water: 10, starter: 1 }, 24, 'wheat-white');
    const svg = renderChartSvg(buildChartData(timing, 24, 24, 0, 0));
    expect(svg).toContain('Peak (11 h 34 min)');
  });
});

describe('chart hover mapping', () => {
  const timing = calcTiming(ratio, 20, 'rye-whole', { targetTempC: 6, leadHours: 2 });
  const data = buildChartData(timing, 20, 6, 2, null);

  it('maps client pixels to viewBox units and guards an empty rect', () => {
    expect(clientXToSvgX(150, 50, 280)).toBeCloseTo(200, 6);
    expect(clientXToSvgX(50, 50, 280)).toBe(0);
    expect(clientXToSvgX(10, 0, 0)).toBe(0);
  });

  it('maps SVG x to hours and clamps to the plot area', () => {
    expect(svgXToHours(42, 10)).toBe(0);
    expect(svgXToHours(560 - 14, 10)).toBe(10);
    expect(svgXToHours(0, 10)).toBe(0);
    expect(svgXToHours(999, 10)).toBe(10);
    expect(svgXToHours(42 + (560 - 56) / 2, 10)).toBeCloseTo(5, 6);
  });

  it('maps activity to SVG y inside the activity band and clamps', () => {
    expect(activityToSvgY(0)).toBe(128);
    expect(activityToSvgY(1)).toBe(16);
    expect(activityToSvgY(-1)).toBe(128);
    expect(activityToSvgY(2)).toBe(16);
  });

  it('maps hours to SVG x and round-trips with svgXToHours', () => {
    expect(hoursToSvgX(0, 10)).toBe(42);
    expect(hoursToSvgX(10, 10)).toBe(560 - 14);
    expect(hoursToSvgX(-3, 10)).toBe(42);
    expect(hoursToSvgX(99, 10)).toBe(560 - 14);
    expect(svgXToHours(hoursToSvgX(3.7, 10), 10)).toBeCloseTo(3.7, 6);
  });

  it('interpolates activity and temperature on the curve and clamps outside the range', () => {
    const peak = sampleChartAt(data, timing.peakHours);
    expect(peak.activity).toBeCloseTo(1, 6);
    expect(sampleChartAt(data, 1).tempC).toBe(20);
    const a = data.points[10];
    const b = data.points[11];
    const mid = sampleChartAt(data, (a.hours + b.hours) / 2);
    expect(mid.activity).toBeCloseTo((a.activity + b.activity) / 2, 6);
    expect(mid.tempC).toBeCloseTo((a.tempC + b.tempC) / 2, 6);
    expect(sampleChartAt(data, -5).hours).toBe(0);
    expect(sampleChartAt(data, 1e6).hours).toBe(data.maxHours);
    expect(sampleChartAt({ ...data, points: [] }, 1).activity).toBe(0);
  });
});

describe('renderChartHover', () => {
  const timing = calcTiming(ratio, 20, 'rye-whole', { targetTempC: 6, leadHours: 2 });
  const data = buildChartData(timing, 20, 6, 2, null);
  const clock = (ms: number): string => `T${ms}`;

  it('draws a vertical line at the pointer x across both bands', () => {
    const svg = renderChartHover(data, data.maxHours / 2, null, clock);
    const m = svg.match(/<line x1="([^"]+)" y1="16" x2="([^"]+)" y2="234" class="chart-hover-line"/);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeCloseTo(42 + (560 - 56) / 2, 1);
    expect(m![1]).toBe(m![2]);
    expect(svg).toContain('class="chart-hover-dot"');
  });

  it('shows elapsed hours, activity and temperature, and no clock without a start time', () => {
    const svg = renderChartHover(data, 1, null, clock);
    expect(svg).toContain('>1,0h<');
    expect(renderChartHover(data, 12.34, null, clock)).toContain('>12,3h<');
    expect(svg).toContain('20,0 °C');
    expect(svg).toMatch(/Aktivität \d+ %/);
    expect(svg).not.toContain('>T');
  });

  it('derives the clock time from the rounded hours shown in the readout', () => {
    const svg = renderChartHover(data, 1.04, 0, clock);
    expect(svg).toContain('>1,0h<');
    expect(svg).toContain(`>T${1.0 * 3_600_000}<`);
  });

  it('places the dot with the same activity mapping as the curve', () => {
    const svg = renderChartHover(data, timing.peakHours, null, clock);
    expect(svg).toMatch(/<circle cx="[^"]+" cy="16\.0" r="4"/);
  });

  it('adds the clock time when a start time is set', () => {
    const svg = renderChartHover(data, 2, 1_000_000, clock);
    expect(svg).toContain(`>T${1_000_000 + 2 * 3_600_000}<`);
  });

  it('keeps the readout box inside the chart near the right edge', () => {
    const svg = renderChartHover(data, data.maxHours, null, clock);
    const box = svg.match(/<rect x="([^"]+)" y="20" width="112"/);
    expect(box).not.toBeNull();
    expect(Number(box![1]) + 112).toBeLessThanOrEqual(560 - 14);
    const left = renderChartHover(data, 0, null, clock).match(/<rect x="([^"]+)" y="20" width="112"/);
    expect(Number(left![1])).toBeGreaterThan(42);
  });

  it('is never part of the static chart', () => {
    expect(renderChartSvg(data)).not.toContain('chart-hover');
  });
});

/** Returns the declarations of every CSS rule whose selector list contains the given selector. */
function cssDeclarations(css: string, selector: string): string {
  return [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((m) => m[1].split(',').some((sel) => sel.trim() === selector))
    .map((m) => m[2])
    .join(';');
}

/** Returns the source between the braces of the first `{` after the marker, with brace counting. */
function bodyAfter(src: string, marker: string): string {
  const start = src.indexOf(marker);
  expect(start).toBeGreaterThanOrEqual(0);
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    if (src[i] === '}' && --depth === 0) return src.slice(open + 1, i);
  }
  throw new Error(`unbalanced braces after ${marker}`);
}

describe('chart hover styles', () => {
  const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');

  it('never blocks the pointer and keeps vertical page scroll on the chart', () => {
    expect(cssDeclarations(css, '.chart-hover')).toMatch(/pointer-events:\s*none/);
    expect(cssDeclarations(css, '.chart-svg')).toMatch(/touch-action:\s*pan-y/);
  });
});

describe('chart pointer wiring', () => {
  const main = readFileSync(new URL('./main.ts', import.meta.url), 'utf8');

  it('registers each pointer event on the chart', () => {
    for (const ev of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerleave']) {
      expect(main).toMatch(new RegExp(`chartEl\\.addEventListener\\(\\s*'${ev}'`));
    }
  });

  it('captures the pointer on the SVG for every pointer type and survives a capture error', () => {
    const down = bodyAfter(main, "chartEl.addEventListener('pointerdown'");
    expect(down).toContain('chartEl.setPointerCapture(e.pointerId)');
    expect(down).toMatch(/try\s*\{[^}]*setPointerCapture[^}]*\}\s*catch/);
    expect(down).not.toMatch(/if\s*\([^)]*pointerType[^)]*\)\s*chartEl\.setPointerCapture/);
    expect(down.indexOf('catch')).toBeLessThan(down.indexOf('hoverAt(e)'));
  });

  it('scrubs a mouse without a button and touch or pen only for the active pointer', () => {
    const down = bodyAfter(main, "chartEl.addEventListener('pointerdown'");
    expect(down).toMatch(/pointerType\s*!==\s*'mouse'\)\s*scrubPointerId\s*=\s*e\.pointerId/);
    const move = bodyAfter(main, "chartEl.addEventListener('pointermove'");
    expect(move).toMatch(/e\.pointerType\s*===\s*'mouse'\s*\|\|\s*e\.pointerId\s*===\s*scrubPointerId\)\s*hoverAt\(e\)/);
    const leave = bodyAfter(main, "chartEl.addEventListener('pointerleave'");
    expect(leave).toMatch(/e\.pointerType\s*===\s*'mouse'\s*&&\s*e\.buttons\s*===\s*0\)\s*hoverEnd\(\)/);
  });

  it('ends the scrub only for the active pointer and resets the pointer id', () => {
    const up = bodyAfter(main, "chartEl.addEventListener('pointerup'");
    expect(up).toMatch(/e\.pointerType\s*!==\s*'mouse'\s*&&\s*e\.pointerId\s*===\s*scrubPointerId\)\s*scrubEnd\(\)/);
    const cancel = bodyAfter(main, "chartEl.addEventListener('pointercancel'");
    expect(cancel).toMatch(/if\s*\(e\.pointerType\s*===\s*'mouse'\)\s*hoverEnd\(\)/);
    expect(cancel).toMatch(/else\s+if\s*\(e\.pointerId\s*===\s*scrubPointerId\)\s*scrubEnd\(\)/);
    const end = bodyAfter(main, 'const scrubEnd =');
    expect(end).toMatch(/scrubPointerId\s*=\s*null/);
    expect(end).toContain('hoverEnd()');
  });

  it('ends the scrub when the browser drops the pointer capture', () => {
    const lost = bodyAfter(main, "chartEl.addEventListener('lostpointercapture'");
    expect(lost).toMatch(/e\.pointerType\s*!==\s*'mouse'\s*&&\s*e\.pointerId\s*===\s*scrubPointerId\)\s*scrubEnd\(\)/);
  });

  it('hides the indicator and cancels a queued frame when the interaction ends', () => {
    const end = bodyAfter(main, 'const hoverEnd =');
    expect(end).toMatch(/hoverHours\s*=\s*null/);
    expect(end).toContain('cancelAnimationFrame(hoverFrame)');
    expect(end).toMatch(/if\s*\(hoverHours\s*===\s*null\)\s*return/);
    expect(end.search(/if\s*\(hoverHours\s*===\s*null\)/)).toBeLessThan(end.search(/hoverHours\s*=\s*null/));
    // Without the repaint, the line stays visible until the next minute redraw.
    expect(end.indexOf('paint()')).toBeGreaterThan(end.search(/hoverHours\s*=\s*null/));
  });

  it('coalesces redraws to one per animation frame', () => {
    const at = bodyAfter(main, 'const hoverAt =');
    expect(at).toMatch(/if\s*\(hoverFrame\s*!==\s*undefined\)\s*return/);
    expect(at).toContain('requestAnimationFrame');
  });

  it('drops the hover position when the chart range changes', () => {
    expect(main).toMatch(/state\.data\.maxHours\s*!==\s*data\.maxHours\)\s*hoverHours\s*=\s*null/);
  });

  it('clears the hover state when the inputs turn invalid', () => {
    const err = bodyAfter(main, 'function showError(');
    expect(err).toContain('currentChartSlot.clear()');
    // showError(null) runs on each valid render, so the early return must come before the reset.
    expect(err.indexOf('if (msg === null) return;')).toBeGreaterThanOrEqual(0);
    expect(err.indexOf('if (msg === null) return;')).toBeLessThan(err.indexOf('currentChartSlot.clear()'));
  });

  it('wires both chart slots, refreshes last chart on log render, and syncs ratio sliders', () => {
    expect(main).toContain("createChartSlot('verlauf-chart')");
    expect(main).toContain("createChartSlot('verlauf-chart-last')");
    const logFn = bodyAfter(main, 'function renderLog()');
    expect(logFn).toContain('renderLastChart()');
    expect(main).toContain('window.setInterval(renderLastChart, 60_000)');

    const formInput = bodyAfter(main, "document.getElementById('form')?.addEventListener('input'");
    expect(formInput).toMatch(/sliderPair\[0\]\.value\s*=\s*sliderPair\[1\]\.value/);
    expect(formInput).toContain('syncSliderFromInput(inputPair[0], inputPair[1])');
    expect(formInput).toMatch(/tempSliderPair\[0\]\.value\s*=\s*tempSliderPair\[1\]\.value/);
    expect(formInput).toContain('syncSliderFromInput(tempInputPair[0], tempInputPair[1], clampTempSliderValue)');
    expect(formInput).toContain('if (e.target === leadHoursEl) syncLeadHoursDisplay();');

    expect(main).toMatch(/const tempPairs[^=]*=\s*\[\s*\[tempEl,\s*tempSliderEl\],\s*\[targetTempEl,\s*targetTempSliderEl\]/);
    expect(main.indexOf('const fmtNum')).toBeGreaterThanOrEqual(0);
    expect(main.indexOf('const fmtNum')).toBeLessThan(main.indexOf('if (savedTracker)'));
    expect(main).toMatch(/else\s*\{[^}]*syncAllRatioSliders\(\)[^}]*syncAllTempSliders\(\)[^}]*syncLeadHoursDisplay\(\)/);

    const applyInputs = bodyAfter(main, 'function applyTrackerInputs(');
    expect(applyInputs).toContain('syncAllRatioSliders()');
    expect(applyInputs).toContain('syncAllTempSliders()');
    expect(applyInputs).toContain('syncLeadHoursDisplay()');

    const targetApply = bodyAfter(main, "tBodyEl.addEventListener('click'");
    expect(targetApply).toContain('syncAllRatioSliders()');
    expect(targetApply).toContain('syncAllTempSliders()');
    expect(targetApply).toContain('syncLeadHoursDisplay()');

    const startBtn = bodyAfter(main, "$('btn-start').addEventListener('click'");
    expect(startBtn).toContain('recordFeeding(new Date())');

    const saveStartBtn = bodyAfter(main, "$('btn-save-start').addEventListener('click'");
    expect(saveStartBtn).toContain('validateStart(startEl.value)');
    expect(saveStartBtn).toMatch(/if\s*\(!startResult\.ok\)\s*return\s+showError\(startResult\.error\)/);
    expect(saveStartBtn).toContain('recordFeeding(startResult.value)');
    expect(saveStartBtn.indexOf('showError(startResult.error)')).toBeLessThan(
      saveStartBtn.indexOf('recordFeeding(startResult.value)'),
    );

    const recordFn = bodyAfter(main, 'function recordFeeding(');
    expect(recordFn).toContain('existingInvTime.getTime() <= at.getTime()');
    expect(recordFn).toMatch(/if\s*\(shouldUpdateInventory\s*&&\s*inputsResult\.ok\)/);

    const errFn = bodyAfter(main, 'function showError(');
    expect(errFn).toContain('window.clearInterval(tick)');
    expect(errFn.indexOf('if (msg === null) return;')).toBeGreaterThanOrEqual(0);
    expect(errFn.indexOf('if (msg === null) return;')).toBeLessThan(errFn.indexOf('window.clearInterval(tick)'));

    const logClick = bodyAfter(main, "logListEl.addEventListener('click'");
    expect(logClick).toContain('removeFeedingEntry(feedingLog, idx)');
    expect(logClick).toContain('store.set(serializeFeedingLog(feedingLog), LOG_KEY)');
    expect(logClick).toContain('renderLog()');
    expect(logClick.indexOf('removeFeedingEntry(feedingLog, idx)')).toBeLessThan(
      logClick.indexOf('store.set(serializeFeedingLog(feedingLog), LOG_KEY)'),
    );
    expect(logClick.indexOf('store.set(serializeFeedingLog(feedingLog), LOG_KEY)')).toBeLessThan(
      logClick.indexOf('renderLog()'),
    );

    const logFeedingFn = bodyAfter(main, 'function logFeeding(');
    expect(logFeedingFn).toContain('validateTemp(targetTempEl.value)');
    expect(logFeedingFn).toContain('validateLeadHours(leadHoursEl.value)');
    expect(logFeedingFn).toContain('targetTempC: targetTemp.value');
    expect(logFeedingFn).toContain('leadHours: leadHours.value');
  });
});

describe('buildLastFeedingChartData', () => {
  it('builds chart data and startMs from a logged feeding entry', () => {
    const startMs = Date.UTC(2026, 11, 9, 10, 0, 0);
    const nowMs = startMs + 3 * 3_600_000;
    const result = buildLastFeedingChartData(
      {
        at: new Date(startMs).toISOString(),
        ratio: { flour: 2, water: 2, starter: 1 },
        tempC: 24,
        flour: 'rye-whole',
      },
      nowMs,
    );
    expect(result.startMs).toBe(startMs);
    expect(result.data.elapsedHours).toBe(3);
    expect(result.data.leadHours).toBe(0);
    expect(renderChartSvg(result.data)).toContain('chart-now');
  });

  it('clamps elapsedHours to maxHours so the now marker stays visible at the right edge', () => {
    const startMs = Date.UTC(2026, 11, 1, 10, 0, 0);
    const nowMs = startMs + 72 * 3_600_000;
    const result = buildLastFeedingChartData(
      {
        at: new Date(startMs).toISOString(),
        ratio: { flour: 1, water: 1, starter: 1 },
        tempC: 24,
        flour: 'rye-whole',
      },
      nowMs,
    );
    expect(result.data.elapsedHours).toBe(result.data.maxHours);
    const svg = renderChartSvg(result.data);
    const nowMatch = svg.match(/<line x1="([^"]+)" y1="16" x2="([^"]+)" y2="234" class="chart-now"/);
    expect(nowMatch).not.toBeNull();
    expect(Number(nowMatch![1])).toBeCloseTo(560 - 14, 1);
  });

  it('evaluates targetTempC and leadHours when present on the feeding entry', () => {
    const startMs = Date.UTC(2026, 11, 9, 10, 0, 0);
    const nowMs = startMs + 3 * 3_600_000;
    const base = buildLastFeedingChartData(
      { at: new Date(startMs).toISOString(), ratio: { flour: 1, water: 1, starter: 1 }, tempC: 24, flour: 'rye-whole' },
      nowMs,
    );
    const cooled = buildLastFeedingChartData(
      {
        at: new Date(startMs).toISOString(),
        ratio: { flour: 1, water: 1, starter: 1 },
        tempC: 24,
        targetTempC: 6,
        leadHours: 2,
        flour: 'rye-whole',
      },
      nowMs,
    );
    expect(cooled.data.leadHours).toBe(2);
    expect(cooled.data.minTempC).toBeLessThan(base.data.minTempC);
    expect(cooled.data.peakHours).toBeGreaterThan(base.data.peakHours);
  });
});
