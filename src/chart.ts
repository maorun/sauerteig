import { COOLING_TAU_H, MAX_TEMP_C, MIN_TEMP_C, calcTiming, splitHours, type FeedingEntry, type Timing } from './calc';

export interface ChartPoint {
  hours: number;
  /** Normalized activity 0..1 (1 = peak). */
  activity: number;
  tempC: number;
}

export interface ChartData {
  points: ChartPoint[];
  maxHours: number;
  minTempC: number;
  maxTempC: number;
  leadHours: number;
  peakHours: number;
  refreshStartHours: number;
  windowEndHours: number;
  rescueEndHours: number;
  elapsedHours: number | null;
}

const SAMPLE_COUNT = 80;

/**
 * Estimates relative sourdough volume/activity (0..1) at a given elapsed time.
 * Reaches 1.0 at peakHours, declines to 0.25 by refreshStartHours, and drops to 0 by rescueEndHours.
 */
export function estimateActivity(hours: number, timing: Timing): number {
  if (hours <= 0) return 0;
  if (hours <= timing.peakHours) {
    const p = hours / timing.peakHours;
    // Smooth S-curve rise (lag -> exponential growth -> peak).
    return p * p * (3 - 2 * p);
  }
  if (hours <= timing.refreshStartHours) {
    const span = Math.max(1e-6, timing.refreshStartHours - timing.peakHours);
    const p = (hours - timing.peakHours) / span;
    return 1 - 0.75 * p * p * (3 - 2 * p);
  }
  if (hours <= timing.windowEndHours) {
    const span = Math.max(1e-6, timing.windowEndHours - timing.refreshStartHours);
    const p = (hours - timing.refreshStartHours) / span;
    return 0.25 - 0.1 * p;
  }
  if (hours <= timing.rescueEndHours) {
    const span = Math.max(1e-6, timing.rescueEndHours - timing.windowEndHours);
    const p = (hours - timing.windowEndHours) / span;
    return Math.max(0, 0.15 * (1 - p));
  }
  return 0;
}

/** Computes the temperature at elapsed hours, including the ambient lead phase and exponential transition. */
export function tempAtHours(hours: number, startTempC: number, targetTempC: number, leadHours: number): number {
  if (hours <= leadHours || startTempC === targetTempC) return startTempC;
  return targetTempC + (startTempC - targetTempC) * Math.exp(-(hours - leadHours) / COOLING_TAU_H);
}

/** Builds sampled activity and temperature series from t = 0 to rescueEndHours. */
export function buildChartData(
  timing: Timing,
  startTempC: number,
  targetTempC: number,
  leadHours: number,
  elapsedHours: number | null = null,
): ChartData {
  const maxHours = Math.max(0.1, timing.rescueEndHours);
  const clampedStart = Math.min(MAX_TEMP_C, Math.max(MIN_TEMP_C, startTempC));
  const clampedTarget = Math.min(MAX_TEMP_C, Math.max(MIN_TEMP_C, targetTempC));
  const rawHours: number[] = [];
  for (let i = 0; i <= SAMPLE_COUNT; i++) {
    rawHours.push((maxHours * i) / SAMPLE_COUNT);
  }
  for (const m of [leadHours, timing.peakHours, timing.refreshStartHours, timing.windowEndHours]) {
    if (m > 0 && m < maxHours) rawHours.push(m);
  }
  rawHours.sort((a, b) => a - b);
  const sampleHours = rawHours.filter((h, i) => i === 0 || h - rawHours[i - 1] > 1e-6);

  const points: ChartPoint[] = sampleHours.map((hours) => ({
    hours,
    activity: estimateActivity(hours, timing),
    tempC: tempAtHours(hours, clampedStart, clampedTarget, leadHours),
  }));
  const lowTemp = Math.min(clampedStart, clampedTarget);
  const highTemp = Math.max(clampedStart, clampedTarget);
  const pad = highTemp - lowTemp < 2 ? 2 : 1;
  return {
    points,
    maxHours,
    minTempC: Math.max(0, Math.floor(lowTemp - pad)),
    maxTempC: Math.min(MAX_TEMP_C + 2, Math.ceil(highTemp + pad)),
    leadHours,
    peakHours: timing.peakHours,
    refreshStartHours: timing.refreshStartHours,
    windowEndHours: timing.windowEndHours,
    rescueEndHours: timing.rescueEndHours,
    elapsedHours,
  };
}

/** Builds chart data for a logged feeding entry at the given current timestamp, clamping now to the right edge. */
export function buildLastFeedingChartData(entry: FeedingEntry, nowMs: number): { data: ChartData; startMs: number } {
  const startMs = new Date(entry.at).getTime();
  const targetTempC = entry.targetTempC ?? entry.tempC;
  const leadHours = entry.leadHours ?? 0;
  const timing = calcTiming(entry.ratio, entry.tempC, entry.flour, { targetTempC, leadHours });
  const maxHours = Math.max(0.1, timing.rescueEndHours);
  const rawElapsed = (nowMs - startMs) / 3_600_000;
  const elapsedHours = rawElapsed > maxHours ? maxHours : rawElapsed;
  return {
    data: buildChartData(timing, entry.tempC, targetTempC, leadHours, elapsedHours),
    startMs,
  };
}

function fmtAxisHours(hours: number): string {
  return hours >= 10 ? `${Math.round(hours)}h` : `${hours.toFixed(1).replace('.', ',')}h`;
}

function fmtChartDuration(hours: number): string {
  const { hours: h, minutes: m } = splitHours(hours);
  return `${h} h ${String(m).padStart(2, '0')} min`;
}

// Chart geometry in SVG user units. The viewBox width must match CHART_WIDTH.
export const CHART_WIDTH = 560;
const PAD_L = 42;
const PAD_R = 14;
const ACT_TOP = 16;
const ACT_H = 112;
const TEMP_TOP = 156;
const TEMP_H = 78;

/** Maps a pointer position (client pixels) to an SVG x coordinate of the 560-unit viewBox. */
export function clientXToSvgX(clientX: number, rectLeft: number, rectWidth: number): number {
  if (!(rectWidth > 0)) return 0;
  return ((clientX - rectLeft) / rectWidth) * CHART_WIDTH;
}

/** Maps elapsed hours to an SVG x coordinate. Hours outside the range snap to the plot edges. */
export function hoursToSvgX(hours: number, maxHours: number): number {
  const plotW = CHART_WIDTH - PAD_L - PAD_R;
  return PAD_L + (Math.min(maxHours, Math.max(0, hours)) / maxHours) * plotW;
}

/** Maps a normalized activity (0..1) to an SVG y coordinate in the activity band. */
export function activityToSvgY(activity: number): number {
  return ACT_TOP + ACT_H - Math.min(1, Math.max(0, activity)) * ACT_H;
}

/** Maps an SVG x coordinate to elapsed hours. Positions outside the plot area snap to its edges. */
export function svgXToHours(svgX: number, maxHours: number): number {
  const plotW = CHART_WIDTH - PAD_L - PAD_R;
  const ratio = Math.min(1, Math.max(0, (svgX - PAD_L) / plotW));
  return ratio * maxHours;
}

/** Interpolates activity and temperature of the sampled curve at the given elapsed hours. */
export function sampleChartAt(data: ChartData, hours: number): { hours: number; activity: number; tempC: number } {
  const pts = data.points;
  const h = Math.min(data.maxHours, Math.max(0, hours));
  if (pts.length === 0) return { hours: h, activity: 0, tempC: 0 };
  let i = 1;
  while (i < pts.length - 1 && pts[i].hours < h) i++;
  const a = pts[Math.max(0, i - 1)];
  const b = pts[Math.min(pts.length - 1, i)];
  const span = b.hours - a.hours;
  const t = span > 1e-9 ? Math.min(1, Math.max(0, (h - a.hours) / span)) : 0;
  return {
    hours: h,
    activity: a.activity + (b.activity - a.activity) * t,
    tempC: a.tempC + (b.tempC - a.tempC) * t,
  };
}

/**
 * Renders the hover indicator: a vertical line across both bands and a readout box
 * with elapsed hours, clock time (only when startMs is set), activity and temperature.
 * Each element has pointer-events: none (CSS), so the indicator never blocks the pointer.
 */
export function renderChartHover(
  data: ChartData,
  hours: number,
  startMs: number | null,
  formatClock: (ms: number) => string,
): string {
  const s = sampleChartAt(data, hours);
  const x = hoursToSvgX(s.hours, data.maxHours);
  const tempBot = TEMP_TOP + TEMP_H;
  // Round once, so the hours line and the clock line show the same moment.
  const shownHours = Math.round(s.hours * 10) / 10;
  const lines = [`${shownHours.toFixed(1).replace('.', ',')}h`];
  if (startMs !== null) lines.push(formatClock(startMs + shownHours * 3_600_000));
  lines.push(`Aktivität ${Math.round(s.activity * 100)} %`);
  lines.push(`${s.tempC.toFixed(1).replace('.', ',')} °C`);
  const boxW = 112;
  const lineH = 14;
  const boxH = lines.length * lineH + 8;
  const boxX = x + 8 + boxW > CHART_WIDTH - PAD_R ? x - 8 - boxW : x + 8;
  const text = lines
    .map(
      (l, i) =>
        `<text x="${(boxX + 8).toFixed(1)}" y="${ACT_TOP + 4 + (i + 1) * lineH - 2}" class="chart-hover-text">${l}</text>`,
    )
    .join('');
  return [
    `<g class="chart-hover" data-hours="${s.hours.toFixed(3)}">`,
    `<line x1="${x.toFixed(1)}" y1="${ACT_TOP}" x2="${x.toFixed(1)}" y2="${tempBot}" class="chart-hover-line"/>`,
    `<circle cx="${x.toFixed(1)}" cy="${activityToSvgY(s.activity).toFixed(1)}" r="4" class="chart-hover-dot"/>`,
    `<rect x="${boxX.toFixed(1)}" y="${ACT_TOP + 4}" width="${boxW}" height="${boxH}" rx="4" class="chart-hover-box"/>`,
    text,
    `</g>`,
  ].join('');
}

/** Renders a responsive dual-band SVG chart (activity on top, temperature below). */
export function renderChartSvg(data: ChartData): string {
  const w = CHART_WIDTH;
  const padL = PAD_L;
  const padR = PAD_R;

  const actTop = ACT_TOP;
  const actH = ACT_H;
  const actBot = actTop + actH;

  const tempTop = TEMP_TOP;
  const tempH = TEMP_H;
  const tempBot = tempTop + tempH;

  const x = (h: number): number => hoursToSvgX(h, data.maxHours);
  const yAct = activityToSvgY;
  const tempSpan = Math.max(1, data.maxTempC - data.minTempC);
  const yTemp = (t: number): number => tempBot - ((t - data.minTempC) / tempSpan) * tempH;

  const actLine = data.points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.hours).toFixed(1)},${yAct(p.activity).toFixed(1)}`)
    .join(' ');
  const actArea = `${actLine} L${x(data.maxHours).toFixed(1)},${actBot} L${x(0).toFixed(1)},${actBot} Z`;
  const tempLine = data.points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.hours).toFixed(1)},${yTemp(p.tempC).toFixed(1)}`)
    .join(' ');

  const xRefresh = x(data.refreshStartHours);
  const xEnd = x(data.windowEndHours);
  const xRescue = x(data.rescueEndHours);
  const xPeak = x(data.peakHours);
  const xLead = x(data.leadHours);

  const nowValid = data.elapsedHours !== null && data.elapsedHours >= 0 && data.elapsedHours <= data.maxHours;
  const xNow = nowValid ? x(data.elapsedHours!) : 0;
  const xPeakLabel = Math.min(w - padR - 58, Math.max(padL + 58, xPeak));
  const xEndLabel = Math.min(w - padR - 58, Math.max(padL + 58, xEnd));
  const showFristLabel = xEndLabel < w - padR - 64 && xEndLabel > padL + 56;

  return [
    `<rect x="${xRefresh.toFixed(1)}" y="${actTop}" width="${Math.max(0, xEnd - xRefresh).toFixed(1)}" height="${actH}" class="chart-band-warn"/>`,
    `<rect x="${xEnd.toFixed(1)}" y="${actTop}" width="${Math.max(0, xRescue - xEnd).toFixed(1)}" height="${actH}" class="chart-band-err"/>`,
    `<line x1="${padL}" y1="${actBot}" x2="${w - padR}" y2="${actBot}" class="chart-axis"/>`,
    `<line x1="${padL}" y1="${tempBot}" x2="${w - padR}" y2="${tempBot}" class="chart-axis"/>`,
    `<path d="${actArea}" class="chart-area"/>`,
    `<path d="${actLine}" class="chart-line-act"/>`,
    `<path d="${tempLine}" class="chart-line-temp"/>`,
    `<line x1="${xPeak.toFixed(1)}" y1="${actTop}" x2="${xPeak.toFixed(1)}" y2="${actBot}" class="chart-marker"/>`,
    data.leadHours > 0 && data.leadHours < data.maxHours
      ? `<line x1="${xLead.toFixed(1)}" y1="${tempTop}" x2="${xLead.toFixed(1)}" y2="${tempBot}" class="chart-marker"/>`
      : '',
    nowValid
      ? `<line x1="${xNow.toFixed(1)}" y1="${actTop}" x2="${xNow.toFixed(1)}" y2="${tempBot}" class="chart-now"/>`
      : '',
    `<text x="${padL - 6}" y="${actTop + 10}" text-anchor="end" class="chart-label">Peak</text>`,
    `<text x="${padL - 6}" y="${actBot}" text-anchor="end" class="chart-label">0%</text>`,
    `<text x="${padL - 6}" y="${tempTop + 10}" text-anchor="end" class="chart-label">${data.maxTempC}°</text>`,
    `<text x="${padL - 6}" y="${tempBot}" text-anchor="end" class="chart-label">${data.minTempC}°</text>`,
    `<text x="${xPeakLabel.toFixed(1)}" y="${actTop - 4}" text-anchor="middle" class="chart-label">Peak (${fmtChartDuration(data.peakHours)})</text>`,
    `<text x="${padL}" y="${tempBot + 16}" text-anchor="start" class="chart-label">0h</text>`,
    showFristLabel
      ? `<text x="${xEndLabel.toFixed(1)}" y="${tempBot + 16}" text-anchor="middle" class="chart-label">Frist (${fmtChartDuration(data.windowEndHours)})</text>`
      : '',
    `<text x="${w - padR}" y="${tempBot + 16}" text-anchor="end" class="chart-label">${fmtAxisHours(data.maxHours)}</text>`,
  ].join('');
}
