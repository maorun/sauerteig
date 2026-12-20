import './style.css';
import {
  buildInventoryAfterFeed,
  buildSchedule,
  buildTrackerInputsFromFridge,
  calcAmounts,
  calcTargetOptions,
  calcTiming,
  DEFAULT_FLOUR,
  DEFAULT_TRACKER_GOAL,
  FLOUR_LABELS,
  calcCombinedSchedule,
  calcFridgePlan,
  isFridgeDuration,
  isTrackerGoal,
  type FridgeDuration,
  type FridgePlan,
  type TrackerGoal,
  type TrackerInputs,
  isFlourType,
  checkStarterSupply,
  parseTrackerInputs,
  serializeTrackerInputs,
  parseInventoryGrams,
  parseStarterInventory,
  serializeStarterInventory,
  getDeadlineStatus,
  getGoalProgress,
  getPhase,
  splitHours,
  type FlourType,
  type FeedingEntry,
  addFeedingEntry,
  removeFeedingEntry,
  feedingIntervals,
  formatFeedingSummary,
  parseFeedingLog,
  serializeFeedingLog,
  type PhaseName,
  type TargetOption,
} from './calc';
import { createNotifier, type NotifyOptions, type WorkerMessage } from './notify';
import {
  buildChartData,
  buildLastFeedingChartData,
  clientXToSvgX,
  renderChartHover,
  renderChartSvg,
  svgXToHours,
  type ChartData,
} from './chart';
import {
  addCustomPreset,
  getAllPresets,
  MAX_CUSTOM_PRESETS,
  parseCustomPresets,
  removeCustomPreset,
  serializeCustomPresets,
  type TrackerPreset,
} from './presets';
import { nextTab, TAB_NAMES, type TabName } from './tabs';
import { getPeakGuide, renderPeakSvg } from './peak-guide';
import {
  clampRatioSliderValue,
  clampTempSliderValue,
  type Validated,
  validateAmounts,
  validateFedTime,
  validateInventory,
  validateInventoryForRefresh,
  validateLeadHours,
  validatePresetName,
  validateRatio,
  validateStart,
  validateTargetOrder,
  validateTargetTimes,
  validateTemp,
  validateTotal,
} from './validate';

const STORE_KEY = 'sauerteig:start';
const FLOUR_KEY = 'sauerteig:flour';
const INVENTORY_KEY = 'sauerteig:inventory';
const TRACKER_KEY = 'sauerteig:tracker';
const PRESETS_KEY = 'sauerteig:presets';
const NOTIFY_KEY = 'sauerteig:notify';
const LOG_KEY = 'sauerteig:log';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el as T;
};

const PHASE_LABEL: Record<PhaseName, string> = {
  lag: 'Anlaufphase',
  growth: 'Wachstum',
  peak: 'Peak – jetzt verwenden oder füttern',
  decline: 'Absinkend',
  refresh: 'Auffrischen – jetzt füttern',
  rescue: 'Rettungsfenster – sofort füttern',
  over: 'Zu spät – neu ansetzen',
};

const fmtTime = new Intl.DateTimeFormat('de-DE', {
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

// A refeed date can lie days ahead, so the date belongs in the output.
const fmtDateTime = new Intl.DateTimeFormat('de-DE', {
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

const fmtDuration = (hours: number): string => {
  const { hours: h, minutes: m } = splitHours(hours);
  return `${h} h ${String(m).padStart(2, '0')} min`;
};

const fmtNum = (n: number): string => n.toLocaleString('de-DE', { maximumFractionDigits: 2 });

const toLocalInput = (d: Date): string => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${String(d.getFullYear()).padStart(4, '0')}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

const flourEl = $<HTMLSelectElement>('flour');
// Select values come from the DOM, so a tampered option falls back to the default.
const getFlour = (el: HTMLSelectElement): FlourType => (isFlourType(el.value) ? el.value : DEFAULT_FLOUR);
const ratioFlourEl = $<HTMLInputElement>('ratio-flour');
const ratioWaterEl = $<HTMLInputElement>('ratio-water');
const ratioStarterEl = $<HTMLInputElement>('ratio-starter');
const ratioFlourSliderEl = $<HTMLInputElement>('ratio-flour-slider');
const ratioWaterSliderEl = $<HTMLInputElement>('ratio-water-slider');
const ratioStarterSliderEl = $<HTMLInputElement>('ratio-starter-slider');
const ratioPairs: readonly [HTMLInputElement, HTMLInputElement][] = [
  [ratioFlourEl, ratioFlourSliderEl],
  [ratioWaterEl, ratioWaterSliderEl],
  [ratioStarterEl, ratioStarterSliderEl],
];

function syncSliderFromInput(
  inputEl: HTMLInputElement,
  sliderEl: HTMLInputElement,
  clamp: (raw: string) => number | null = clampRatioSliderValue,
): void {
  const clamped = clamp(inputEl.value);
  if (clamped !== null) sliderEl.value = String(clamped);
}

function syncAllRatioSliders(): void {
  for (const [inputEl, sliderEl] of ratioPairs) syncSliderFromInput(inputEl, sliderEl);
}
const tempEl = $<HTMLInputElement>('temp');
const tempSliderEl = $<HTMLInputElement>('temp-slider');
const targetTempEl = $<HTMLInputElement>('target-temp');
const targetTempSliderEl = $<HTMLInputElement>('target-temp-slider');
const tempPairs: readonly [HTMLInputElement, HTMLInputElement][] = [
  [tempEl, tempSliderEl],
  [targetTempEl, targetTempSliderEl],
];

function syncAllTempSliders(): void {
  for (const [inputEl, sliderEl] of tempPairs) syncSliderFromInput(inputEl, sliderEl, clampTempSliderValue);
}

const leadHoursEl = $<HTMLInputElement>('lead-hours');
const leadHoursValueEl = $('lead-hours-value');

function syncLeadHoursDisplay(): void {
  const hours = Number(leadHoursEl.value);
  leadHoursValueEl.textContent = `${Number.isFinite(hours) ? fmtNum(hours) : '0'} Std.`;
}
const totalEl = $<HTMLInputElement>('total');
const startEl = $<HTMLInputElement>('start');
const trackerGoalEl = $<HTMLSelectElement>('tracker-goal');
const errorEl = $('error');

// Storage can throw in private or blocked modes. The app then runs without persistence.
const store = {
  get(key = STORE_KEY): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(value: string, key = STORE_KEY): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* no persistence available */
    }
  },
  clear(key = STORE_KEY): void {
    try {
      localStorage.removeItem(key);
    } catch {
      /* no persistence available */
    }
  },
};

const savedDate = new Date(store.get() ?? NaN);
startEl.value = toLocalInput(Number.isNaN(savedDate.getTime()) ? new Date() : savedDate);

const savedFlour = store.get(FLOUR_KEY);
const initialFlour: FlourType = isFlourType(savedFlour) ? savedFlour : DEFAULT_FLOUR;
flourEl.value = initialFlour;

function applyTrackerInputs(inputs: TrackerInputs): void {
  ratioFlourEl.value = String(inputs.ratio.flour);
  ratioWaterEl.value = String(inputs.ratio.water);
  ratioStarterEl.value = String(inputs.ratio.starter);
  syncAllRatioSliders();
  tempEl.value = String(inputs.tempC);
  targetTempEl.value = String(inputs.targetTempC);
  syncAllTempSliders();
  leadHoursEl.value = String(inputs.leadHours);
  syncLeadHoursDisplay();
  totalEl.value = String(inputs.totalG);
  trackerGoalEl.value = inputs.goal;
}

function focusTrackerResults(): void {
  // The tracker panel shows the result. A status in the hidden source panel would stay silent.
  selectTab('tracker');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const heading = $('h-amounts');
  heading.tabIndex = -1;
  heading.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  heading.focus({ preventScroll: true });
}

// An invalid or missing stored set keeps the defaults from the HTML.
const savedTracker = parseTrackerInputs(store.get(TRACKER_KEY));
if (savedTracker) applyTrackerInputs(savedTracker);
else {
  syncAllRatioSliders();
  syncAllTempSliders();
  syncLeadHoursDisplay();
}

// --- Starter inventory ---
const invGramsEl = $<HTMLInputElement>('inv-grams');
const invFlourEl = $<HTMLSelectElement>('inv-flour');
const invTimeEl = $<HTMLInputElement>('inv-time');
const invErrorEl = $('inv-error');
const invWarningEl = $('inv-warning');

const savedInventory = parseStarterInventory(store.get(INVENTORY_KEY));
if (savedInventory) {
  invGramsEl.value = String(savedInventory.grams);
  invFlourEl.value = savedInventory.flour;
  if (savedInventory.refreshedAt) invTimeEl.value = toLocalInput(new Date(savedInventory.refreshedAt));
}

/** Warns when the stored starter does not cover the starter amount of the current mix. */
function updateSupplyWarning(needed: number | null): void {
  const grams = parseInventoryGrams(invGramsEl.value);
  const warn = needed !== null && grams !== null ? checkStarterSupply(grams, needed) : null;
  invWarningEl.hidden = warn === null || warn.sufficient;
  invWarningEl.textContent =
    warn === null || warn.sufficient ? '' : `ASG reicht nicht: ${needed} g nötig, ${warn.shortfall} g fehlen.`;
}

function saveInventory(): void {
  // An empty field removes the stored stock, so a reload does not show an outdated amount.
  if (invGramsEl.value.trim() === '') {
    invErrorEl.hidden = true;
    invErrorEl.textContent = '';
    store.clear(INVENTORY_KEY);
    return;
  }
  const inventory = validateInventory(invGramsEl.value);
  if (!inventory.ok) {
    invErrorEl.hidden = false;
    invErrorEl.textContent = inventory.error;
    // Drop the stored stock, so a reload does not restore a value the field no longer shows.
    store.clear(INVENTORY_KEY);
    return;
  }
  const grams = inventory.value;
  invErrorEl.hidden = true;
  invErrorEl.textContent = '';
  // The timestamp stays empty until the baker sets it, so no refreshment time is invented.
  const refreshed = new Date(invTimeEl.value);
  const refreshedAt = Number.isNaN(refreshed.getTime()) ? null : refreshed.toISOString();
  const flour: FlourType = isFlourType(invFlourEl.value) ? invFlourEl.value : DEFAULT_FLOUR;
  store.set(serializeStarterInventory({ grams, flour, refreshedAt }), INVENTORY_KEY);
}

let tick: number | undefined;

// Chart hover: each chart is redrawn each minute, so its hover position lives outside the SVG.
const fmtChartClock = (ms: number): string => fmtTime.format(new Date(ms));

interface ChartSlot {
  setData: (data: ChartData, startMs: number) => void;
  clear: () => void;
}

function createChartSlot(svgId: string): ChartSlot {
  const chartEl = document.getElementById(svgId);
  let state: { data: ChartData; startMs: number } | null = null;
  let hoverHours: number | null = null;
  // Pointer events can fire faster than frames. Redraw at most once per frame, with the latest position.
  let hoverFrame: number | undefined;
  // Only one touch or pen pointer scrubs at a time. Events of other fingers must not end its scrub.
  let scrubPointerId: number | null = null;

  const paint = (): void => {
    if (!state || !chartEl) return;
    const hover = hoverHours === null ? '' : renderChartHover(state.data, hoverHours, state.startMs, fmtChartClock);
    chartEl.innerHTML = renderChartSvg(state.data) + hover;
  };

  const hoverAt = (e: PointerEvent): void => {
    if (!state || !chartEl) return;
    const rect = chartEl.getBoundingClientRect();
    hoverHours = svgXToHours(clientXToSvgX(e.clientX, rect.left, rect.width), state.data.maxHours);
    if (hoverFrame !== undefined) return;
    hoverFrame = window.requestAnimationFrame(() => {
      hoverFrame = undefined;
      paint();
    });
  };

  const hoverEnd = (): void => {
    if (hoverFrame !== undefined) {
      window.cancelAnimationFrame(hoverFrame);
      hoverFrame = undefined;
    }
    if (hoverHours === null) return;
    hoverHours = null;
    paint();
  };

  const scrubEnd = (): void => {
    scrubPointerId = null;
    hoverEnd();
  };

  if (chartEl) {
    chartEl.addEventListener('pointerdown', (e) => {
      // The last finger wins: a second touch takes over the scrub.
      if (e.pointerType !== 'mouse') scrubPointerId = e.pointerId;
      // Capture on the SVG itself. The implicit touch capture targets a child that paint replaces.
      try {
        chartEl.setPointerCapture(e.pointerId);
      } catch {
        // The pointer can end before the handler runs. The scrub still works without capture.
      }
      hoverAt(e);
    });
    chartEl.addEventListener('pointermove', (e) => {
      // A mouse hovers without a button. Touch and pen scrub only while in contact.
      if (e.pointerType === 'mouse' || e.pointerId === scrubPointerId) hoverAt(e);
    });
    chartEl.addEventListener('pointerup', (e) => {
      if (e.pointerType !== 'mouse' && e.pointerId === scrubPointerId) scrubEnd();
    });
    chartEl.addEventListener('pointercancel', (e) => {
      // A mouse event must not reset the pointer id of a touch scrub on a hybrid device.
      if (e.pointerType === 'mouse') hoverEnd();
      else if (e.pointerId === scrubPointerId) scrubEnd();
    });
    // The browser can drop the capture without a pointerup, for example when the element changes.
    chartEl.addEventListener('lostpointercapture', (e) => {
      if (e.pointerType !== 'mouse' && e.pointerId === scrubPointerId) scrubEnd();
    });
    chartEl.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && e.buttons === 0) hoverEnd();
    });
  }

  return {
    setData(data: ChartData, startMs: number): void {
      // A changed time range makes the old hover position meaningless, so drop it.
      if (state && state.data.maxHours !== data.maxHours) hoverHours = null;
      state = { data, startMs };
      paint();
    },
    clear(): void {
      state = null;
      scrubPointerId = null;
      hoverEnd();
      if (chartEl) chartEl.innerHTML = '';
    },
  };
}

const currentChartSlot = createChartSlot('verlauf-chart');
const lastChartSlot = createChartSlot('verlauf-chart-last');

// --- Notifications ---
// The service worker shows the notifications, so they appear while the app is in the background.
// The worker registers only in a production build, so the dev server has no notification support.
const notifySupported = import.meta.env.PROD && 'Notification' in window && 'serviceWorker' in navigator;
const notifyBtn = $<HTMLButtonElement>('btn-notify');
const notifyStatusEl = $('notify-status');

const notifier = createNotifier((message: WorkerMessage) => {
  if (!notifySupported) return;
  // A missing active worker rejects, so the notifier sends the plan again on the next call.
  return navigator.serviceWorker.ready.then((reg) => {
    if (!reg.active) throw new Error('no active worker');
    reg.active.postMessage(message);
  });
});

// A new worker has no timers. Send the plan again after each takeover.
if (notifySupported) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    notifier.reset();
    render();
  });
}

// The browser can stop an idle worker and drop its timers. Send the plan again when the page returns.
document.addEventListener('visibilitychange', () => {
  if (!notifySupported || document.visibilityState !== 'visible') return;
  notifier.reset();
  // The user can change the permission in the browser settings meanwhile.
  updateNotifyUi();
  render();
});

const notifyEnabled = (): boolean => notifySupported && Notification.permission === 'granted' && store.get(NOTIFY_KEY) === 'on';

function updateNotifyUi(): void {
  if (!notifySupported) {
    notifyBtn.disabled = true;
    notifyStatusEl.textContent = 'Dieser Browser unterstützt keine Benachrichtigungen.';
  } else if (Notification.permission === 'denied') {
    notifyBtn.disabled = true;
    notifyStatusEl.textContent = 'Benachrichtigungen sind im Browser blockiert. Erlaube sie in den Website-Einstellungen.';
  } else if (notifyEnabled()) {
    notifyBtn.disabled = true;
    notifyStatusEl.textContent =
      'Erinnerungen sind aktiv: Anspringzeit, Peak und Fütterfrist. Der Browser kann sie bei geschlossener App verzögern oder verwerfen.';
  } else {
    notifyBtn.disabled = false;
    notifyStatusEl.textContent = '';
  }
}

// Only a started refreshment has notifications. A reset removes the stored start time.
function syncNotifications(
  start: Date,
  timing: Parameters<typeof notifier.schedule>[1],
  options?: NotifyOptions,
): void {
  if (notifyEnabled() && store.get() !== null) notifier.schedule(start, timing, Date.now(), false, options);
  else notifier.cancel();
}

notifyBtn.addEventListener('click', () => {
  if (!notifySupported) return;
  Notification.requestPermission()
    .then((permission) => {
      if (permission === 'granted') store.set('on', NOTIFY_KEY);
      updateNotifyUi();
      render();
    })
    .catch(() => updateNotifyUi());
});

const OUTPUT_IDS = ['o-flour', 'o-water', 'o-starter', 'o-doubling', 'o-peak', 's-start', 's-lead', 's-peak', 's-end', 's-rescue', 's-stable', 's-fridge-short', 's-fridge-week'];

function showError(msg: string | null): void {
  errorEl.hidden = msg === null;
  errorEl.textContent = msg ?? '';
  if (msg === null) return;
  window.clearInterval(tick);
  notifier.cancel();
  updateSupplyWarning(null);
  // Clear stale results so the page never shows values for invalid input.
  for (const id of OUTPUT_IDS) $(id).textContent = '–';
  $('phase-name').textContent = '–';
  delete $('phase-name').dataset.phase;
  $('bar').setAttribute('aria-valuenow', '0');
  $('bar-fill').style.width = '0%';
  $('countdown').textContent = '–';
  $('deadline').textContent = '–';
  delete $('deadline').dataset.level;
  currentChartSlot.clear();
}

function readTrackerInputs(): Validated<TrackerInputs> {
  const ratioResult = validateRatio(ratioFlourEl.value, ratioWaterEl.value, ratioStarterEl.value);
  if (!ratioResult.ok) return ratioResult;
  const tempResult = validateTemp(tempEl.value);
  if (!tempResult.ok) return tempResult;
  const targetTempResult = validateTemp(targetTempEl.value);
  if (!targetTempResult.ok) return targetTempResult;
  const leadResult = validateLeadHours(leadHoursEl.value);
  if (!leadResult.ok) return leadResult;
  const totalResult = validateTotal(totalEl.value);
  if (!totalResult.ok) return totalResult;
  const goal: TrackerGoal = isTrackerGoal(trackerGoalEl.value) ? trackerGoalEl.value : DEFAULT_TRACKER_GOAL;
  return {
    ok: true,
    value: {
      ratio: ratioResult.value,
      tempC: tempResult.value,
      targetTempC: targetTempResult.value,
      leadHours: leadResult.value,
      totalG: totalResult.value,
      goal,
    },
  };
}

function render(): void {
  window.clearInterval(tick);
  const inputsResult = readTrackerInputs();
  if (!inputsResult.ok) return showError(inputsResult.error);
  const { ratio, tempC: temp, targetTempC: targetTemp, leadHours, totalG: total, goal } = inputsResult.value;
  // Only a valid set gets stored, so a half-typed value never replaces the last good one.
  store.set(serializeTrackerInputs(inputsResult.value), TRACKER_KEY);
  const startResult = validateStart(startEl.value);
  if (!startResult.ok) return showError(startResult.error);
  const start = startResult.value;
  showError(null);

  const amounts = calcAmounts(ratio, total);
  const amountsResult = validateAmounts(amounts);
  if (!amountsResult.ok) return showError(amountsResult.error);
  updateSupplyWarning(amounts.starter);
  const timing = calcTiming(ratio, temp, getFlour(flourEl), { targetTempC: targetTemp, leadHours });
  const schedule = buildSchedule(start, timing);
  syncNotifications(start, timing, { leadHours, targetTempC: targetTemp });

  $('o-flour').textContent = `${amounts.flour} g`;
  $('o-water').textContent = `${amounts.water} g`;
  $('o-starter').textContent = `${amounts.starter} g`;
  $('o-doubling').textContent = fmtDuration(timing.doublingHours);
  $('o-peak').textContent = fmtDuration(timing.peakHours);
  $('s-start').textContent = fmtTime.format(schedule.start);
  const leadEnd = new Date(schedule.start.getTime() + leadHours * 3_600_000);
  $('s-lead').textContent = leadHours === 0 ? `${fmtTime.format(schedule.start)} (sofort)` : `${fmtTime.format(leadEnd)} (${fmtDuration(leadHours)})`;
  $('s-peak').textContent = fmtTime.format(schedule.peak);
  $('s-end').textContent = fmtTime.format(schedule.windowEnd);
  $('s-rescue').textContent = fmtTime.format(schedule.rescueEnd);
  // The window end is the latest transfer into the fridge, so the chilled stage starts there.
  const toFridge = calcCombinedSchedule(schedule, 'short');
  $('s-stable').textContent = fmtDuration(toFridge.ambientStableHours);
  $('s-fridge-short').textContent = fmtDateTime.format(toFridge.fridgeEnd);
  $('s-fridge-week').textContent = fmtDateTime.format(calcCombinedSchedule(schedule, 'week').fridgeEnd);

  let lastChartMinute = NaN;
  const update = (): void => {
    const elapsed = (Date.now() - start.getTime()) / 3_600_000;
    const chartMinute = Math.floor(elapsed * 60);
    if (chartMinute !== lastChartMinute) {
      lastChartMinute = chartMinute;
      const data = buildChartData(timing, temp, targetTemp, leadHours, elapsed);
      currentChartSlot.setData(data, start.getTime());
    }
    const phase = getPhase(elapsed, timing);
    // Write only on change, so the live region does not announce the same phase each second.
    if ($('phase-name').dataset.phase !== phase.name) {
      $('phase-name').textContent = PHASE_LABEL[phase.name];
      $('phase-name').dataset.phase = phase.name;
    }
    const pct = Math.round(getGoalProgress(elapsed, timing, goal) * 100);
    $('bar').setAttribute('aria-valuenow', String(pct));
    $('bar-fill').style.width = `${pct}%`;
    const targetHours = goal === 'end' ? timing.windowEndHours : timing.peakHours;
    const targetLabel = goal === 'end' ? 'Ende' : 'Peak';
    const toTarget = targetHours - elapsed;
    $('countdown').textContent =
      elapsed < 0
        ? `Start in ${fmtDuration(-elapsed)}`
        : toTarget > 0
          ? `Noch ${fmtDuration(toTarget)} bis ${targetLabel}`
          : `${targetLabel} vor ${fmtDuration(-toTarget)} erreicht`;
    const deadline = getDeadlineStatus(elapsed, timing);
    const deadlineEl = $('deadline');
    deadlineEl.dataset.level = deadline.level;
    const at = fmtTime.format(schedule.windowEnd);
    const rescueAt = fmtTime.format(schedule.rescueEnd);
    // Only the rescue window shows "Sofort füttern". After it, a single feed does not save the culture.
    deadlineEl.textContent =
      deadline.level === 'lost'
        ? `✖ Rettungsfenster vorbei seit ${fmtDuration(-deadline.rescueHoursLeft)} – ASG neu ansetzen: mehrfach auffrischen, bis sie wieder aktiv ist`
        : deadline.level === 'overdue'
          ? `⚠ Rettungsfenster bis ${rescueAt} – noch ${fmtDuration(deadline.rescueHoursLeft)}. Säure staut sich, ASG verhungert. Sofort füttern!`
          : deadline.level === 'urgent'
            ? `⚠ Jetzt füttern! Frist ${at} – noch ${fmtDuration(deadline.hoursLeft)}, danach beginnt das Rettungsfenster`
            : deadline.level === 'soon'
              ? `⚠ Spätestens ${at} füttern – noch ${fmtDuration(deadline.hoursLeft)}`
              : `Füttern spätestens ${at} (in ${fmtDuration(deadline.hoursLeft)})`;
  };
  update();
  tick = window.setInterval(update, 1000);
}

function renderPeakGuide(flour: FlourType): void {
  const guide = getPeakGuide(flour);
  $('peak-guide-flour').textContent = guide.label;
  $('peak-guide-visual').innerHTML = renderPeakSvg(flour);
  $('peak-guide-volume').textContent = guide.volumeHint;
  $('peak-guide-surface').textContent = guide.surface;
  $('peak-guide-bubbles').textContent = guide.bubbles;
  $('peak-guide-aroma').textContent = guide.aroma;
  $('peak-guide-tip').textContent = guide.tip;
}

// Both flour selects stay in sync, and each change updates both calculators.
function setFlour(flour: FlourType, rerender = true): void {
  flourEl.value = flour;
  tFlourEl.value = flour;
  store.set(flour, FLOUR_KEY);
  renderPeakGuide(flour);
  if (!rerender) return;
  render();
  renderTarget();
}

// The start field renders on "change" only, so a half-typed date causes no error flash.
document.getElementById('form')?.addEventListener('input', (e) => {
  const sliderPair = ratioPairs.find(([, sliderEl]) => sliderEl === e.target);
  if (sliderPair) {
    sliderPair[0].value = sliderPair[1].value;
    render();
    return;
  }
  const tempSliderPair = tempPairs.find(([, sliderEl]) => sliderEl === e.target);
  if (tempSliderPair) {
    tempSliderPair[0].value = tempSliderPair[1].value;
    render();
    return;
  }
  const inputPair = ratioPairs.find(([inputEl]) => inputEl === e.target);
  if (inputPair) syncSliderFromInput(inputPair[0], inputPair[1]);
  const tempInputPair = tempPairs.find(([inputEl]) => inputEl === e.target);
  if (tempInputPair) syncSliderFromInput(tempInputPair[0], tempInputPair[1], clampTempSliderValue);
  if (e.target === leadHoursEl) syncLeadHoursDisplay();
  if (e.target === flourEl) setFlour(getFlour(flourEl));
  else if (e.target !== startEl) render();
});
startEl.addEventListener('change', () => {
  const d = new Date(startEl.value);
  if (Number.isNaN(d.getTime())) store.clear();
  else store.set(d.toISOString());
  render();
});
// --- Feeding log ---
// A corrupt stored log starts empty.
let feedingLog: FeedingEntry[] = parseFeedingLog(store.get(LOG_KEY)) ?? [];
const logListEl = $('log-list');
const logEmptyEl = $('log-empty');

const chartLastMetaEl = $('chart-last-meta');
const chartLastEmptyEl = $('chart-last-empty');
const chartLastWrapEl = $('chart-last-wrap');

const feedingSummaryFmt = {
  formatDateTime: (date: Date) => fmtDateTime.format(date),
  formatNum: (n: number) => fmtNum(n),
  formatDuration: (hours: number) => fmtDuration(hours),
};

function renderLastChart(): void {
  const lastEntry = feedingLog[feedingLog.length - 1];
  if (!lastEntry) {
    chartLastMetaEl.hidden = true;
    chartLastMetaEl.textContent = '';
    chartLastEmptyEl.hidden = false;
    chartLastWrapEl.hidden = true;
    lastChartSlot.clear();
    return;
  }
  chartLastMetaEl.hidden = false;
  chartLastMetaEl.textContent = formatFeedingSummary(lastEntry, feedingSummaryFmt);
  chartLastEmptyEl.hidden = true;
  chartLastWrapEl.hidden = false;
  const { data, startMs } = buildLastFeedingChartData(lastEntry, Date.now());
  lastChartSlot.setData(data, startMs);
}

function renderLog(): void {
  logListEl.replaceChildren();
  logEmptyEl.hidden = feedingLog.length > 0;
  const gaps = feedingIntervals(feedingLog);
  // Newest entry first.
  for (let i = feedingLog.length - 1; i >= 0; i--) {
    const e = feedingLog[i];
    const gap = gaps[i];
    const li = document.createElement('li');
    const row = document.createElement('div');
    row.className = 'log-row';
    const text = document.createElement('span');
    text.className = 'log-text';
    text.textContent =
      formatFeedingSummary(e, feedingSummaryFmt) + (gap === null ? '' : ` – ${fmtDuration(gap)} nach der vorigen Fütterung`);
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'secondary log-delete';
    delBtn.dataset.logIndex = String(i);
    delBtn.textContent = '×';
    delBtn.setAttribute('aria-label', `Fütterung vom ${fmtDateTime.format(new Date(e.at))} löschen`);
    row.append(text, delBtn);
    li.append(row);
    logListEl.append(li);
  }
  renderLastChart();
}

logListEl.addEventListener('click', (e) => {
  const delBtn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-log-index]');
  if (!delBtn || delBtn.dataset.logIndex === undefined) return;
  const idx = Number(delBtn.dataset.logIndex);
  feedingLog = removeFeedingEntry(feedingLog, idx);
  store.set(serializeFeedingLog(feedingLog), LOG_KEY);
  renderLog();
});

function logFeeding(at: Date): void {
  // Only valid inputs make an entry, so the log never holds a value the tracker rejects.
  const ratio = validateRatio(ratioFlourEl.value, ratioWaterEl.value, ratioStarterEl.value);
  const temp = validateTemp(tempEl.value);
  const targetTemp = validateTemp(targetTempEl.value);
  const leadHours = validateLeadHours(leadHoursEl.value);
  if (!ratio.ok || !temp.ok || !targetTemp.ok || !leadHours.ok) return;
  feedingLog = addFeedingEntry(feedingLog, {
    at: at.toISOString(),
    ratio: ratio.value,
    tempC: temp.value,
    targetTempC: targetTemp.value,
    leadHours: leadHours.value,
    flour: getFlour(flourEl),
  });
  store.set(serializeFeedingLog(feedingLog), LOG_KEY);
  renderLog();
}

function recordFeeding(at: Date): void {
  startEl.value = toLocalInput(at);
  store.set(at.toISOString());
  logFeeding(at);
  const existingInvTime = new Date(invTimeEl.value);
  const shouldUpdateInventory =
    invTimeEl.value.trim() === '' || Number.isNaN(existingInvTime.getTime()) || existingInvTime.getTime() <= at.getTime();
  const inputsResult = readTrackerInputs();
  if (shouldUpdateInventory && inputsResult.ok) {
    const amountsResult = validateAmounts(calcAmounts(inputsResult.value.ratio, inputsResult.value.totalG));
    if (amountsResult.ok) {
      const inv = buildInventoryAfterFeed(inputsResult.value.totalG, getFlour(flourEl), at);
      invGramsEl.value = String(inv.grams);
      invFlourEl.value = inv.flour;
      invTimeEl.value = toLocalInput(at);
      saveInventory();
    }
  }
  render();
}

$('btn-start').addEventListener('click', () => {
  recordFeeding(new Date());
});

$('btn-save-start').addEventListener('click', () => {
  const startResult = validateStart(startEl.value);
  if (!startResult.ok) return showError(startResult.error);
  recordFeeding(startResult.value);
});
$('btn-reset').addEventListener('click', () => {
  // The reset keeps the feeding log. It records past feedings, not the running refreshment.
  store.clear();
  notifier.cancel();
  startEl.value = toLocalInput(new Date());
  render();
});

$('inv-form').addEventListener('input', () => {
  saveInventory();
  render();
});
$('inv-form').addEventListener('submit', (e) => e.preventDefault());
$('btn-inv-refreshed').addEventListener('click', () => {
  // Without a valid amount nothing gets stored, so the button must not show a time that a reload loses.
  const stock = validateInventoryForRefresh(invGramsEl.value);
  if (!stock.ok) {
    invErrorEl.hidden = false;
    invErrorEl.textContent = stock.error;
    return;
  }
  invTimeEl.value = toLocalInput(new Date());
  saveInventory();
});

// --- Target time calculator ---
const tFlourEl = $<HTMLSelectElement>('t-flour');
tFlourEl.value = flourEl.value;
const tTargetEl = $<HTMLInputElement>('t-target');
const tStartEl = $<HTMLInputElement>('t-start');
const tTotalEl = $<HTMLInputElement>('t-total');
const tErrorEl = $('t-error');
const tStatusEl = $('t-status');
const tWrapEl = $('t-wrap');
const tBodyEl = $('t-body');
let tOptions: TargetOption[] = [];
// Start time of the last calculation, so a selected option keeps the shown peak time.
let tStartUsed = new Date();

const setTargetStatus = (text: string): void => {
  if (tStatusEl.textContent !== text) tStatusEl.textContent = text;
};

function showTargetError(msg: string | null): void {
  tErrorEl.hidden = msg === null;
  tErrorEl.textContent = msg ?? '';
}

function renderTarget(): void {
  tBodyEl.replaceChildren();
  tOptions = [];
  tWrapEl.hidden = true;
  setTargetStatus('');
  if (tTargetEl.value === '') return showTargetError(null);
  const times = validateTargetTimes(tTargetEl.value, tStartEl.value, new Date());
  if (!times.ok) return showTargetError(times.error);
  const { target, start } = times.value;
  const totalResult = validateTotal(tTotalEl.value);
  if (!totalResult.ok) return showTargetError(totalResult.error);
  const total = totalResult.value;
  const order = validateTargetOrder(target, start);
  if (!order.ok) return showTargetError(order.error);
  showTargetError(null);
  tStartUsed = start;

  tOptions = calcTargetOptions(target, start, total, undefined, getFlour(tFlourEl));
  if (tOptions.length === 0) {
    setTargetStatus('Keine Temperatur ergibt ein realistisches Verhältnis. Zielzeit oder Menge ändern.');
    return;
  }
  setTargetStatus(`${tOptions.length} Option${tOptions.length === 1 ? '' : 'en'} mit ${FLOUR_LABELS[getFlour(tFlourEl)]} für ${fmtDuration(tOptions[0].durationHours)} bis zum Peak (Start ${fmtTime.format(start)}).`);
  tOptions.forEach((o, i) => {
    const tr = document.createElement('tr');
    const cells = [
      `${fmtNum(o.tempC)} °C`,
      `1 : 1 : ${fmtNum(o.starterShare)}`,
      `${o.amounts.flour} g`,
      `${o.amounts.water} g`,
      `${o.amounts.starter} g`,
      fmtDuration(o.durationHours),
    ];
    for (const text of cells) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    }
    const td = document.createElement('td');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Wählen';
    btn.setAttribute('aria-label', `Option ${fmtNum(o.tempC)} °C übernehmen`);
    btn.dataset.index = String(i);
    td.append(btn);
    tr.append(td);
    tBodyEl.append(tr);
  });
  tWrapEl.hidden = false;
}

tBodyEl.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button');
  const o = btn ? tOptions[Number(btn.dataset.index)] : undefined;
  if (!btn || !o) return;
  setFlour(o.flour, false);
  ratioFlourEl.value = '1';
  ratioWaterEl.value = '1';
  ratioStarterEl.value = String(Number(o.starterShare.toPrecision(6)));
  syncAllRatioSliders();
  tempEl.value = String(o.tempC);
  targetTempEl.value = String(o.tempC);
  syncAllTempSliders();
  leadHoursEl.value = '0';
  syncLeadHoursDisplay();
  trackerGoalEl.value = 'peak';
  totalEl.value = tTotalEl.value;
  // The tracker starts at the chosen start time, so its peak matches the target time.
  startEl.value = toLocalInput(tStartUsed);
  store.set(tStartUsed.toISOString());
  render();
  focusTrackerResults();
});

// --- Fridge storage ---
const fDurationEl = $<HTMLSelectElement>('f-duration');
const fFedEl = $<HTMLInputElement>('f-fed');
const fTotalEl = $<HTMLInputElement>('f-total');
const fErrorEl = $('f-error');
const fApplyBtn = $<HTMLButtonElement>('btn-fridge-apply');
const F_OUTPUT_IDS = ['f-ratio', 'f-flour', 'f-water', 'f-starter', 'f-cool', 'f-next'];
let lastFridgeState: { plan: FridgePlan; fed: Date; total: number } | null = null;

function renderFridge(): void {
  const fail = (msg: string): void => {
    lastFridgeState = null;
    fApplyBtn.disabled = true;
    fErrorEl.hidden = false;
    fErrorEl.textContent = msg;
    for (const id of F_OUTPUT_IDS) $(id).textContent = '–';
  };
  // Select values come from the DOM, so a tampered option falls back to the short duration.
  const duration: FridgeDuration = isFridgeDuration(fDurationEl.value) ? fDurationEl.value : 'short';
  const fedResult = validateFedTime(fFedEl.value, new Date());
  if (!fedResult.ok) return fail(fedResult.error);
  const totalResult = validateTotal(fTotalEl.value);
  if (!totalResult.ok) return fail(totalResult.error);
  const fed = fedResult.value;
  const total = totalResult.value;
  const plan = calcFridgePlan(duration, fed, total);
  const planAmounts = validateAmounts(plan.amounts);
  if (!planAmounts.ok) return fail(planAmounts.error);
  lastFridgeState = { plan, fed, total };
  fApplyBtn.disabled = false;
  fErrorEl.hidden = true;
  fErrorEl.textContent = '';
  $('f-ratio').textContent = `${plan.ratio.flour} : ${plan.ratio.water} : ${plan.ratio.starter}`;
  $('f-flour').textContent = `${plan.amounts.flour} g`;
  $('f-water').textContent = `${plan.amounts.water} g`;
  $('f-starter').textContent = `${plan.amounts.starter} g`;
  $('f-cool').textContent = `${fmtTime.format(plan.coolAt)} (${fmtDuration(plan.leadHours)})`;
  $('f-next').textContent = fmtDateTime.format(plan.nextFeed);
}

fApplyBtn.addEventListener('click', () => {
  if (!lastFridgeState) return;
  applyTrackerInputs(buildTrackerInputsFromFridge(lastFridgeState.plan, lastFridgeState.total));
  startEl.value = toLocalInput(lastFridgeState.fed);
  store.set(lastFridgeState.fed.toISOString());
  render();
  focusTrackerResults();
});

$('fridge-form').addEventListener('input', renderFridge);
$('fridge-form').addEventListener('submit', (e) => e.preventDefault());

// --- Tabs ---
function selectTab(name: TabName, focus = false): void {
  // The empty fed time means "now", so the plan must refresh each time the tab opens.
  if (name === 'fridge') renderFridge();
  for (const n of TAB_NAMES) {
    const tab = $(`tab-${n}`);
    const active = n === name;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    $(`panel-${n}`).hidden = !active;
    if (active && focus) tab.focus();
  }
}
for (const n of TAB_NAMES) {
  $(`tab-${n}`).addEventListener('click', () => selectTab(n));
  $(`tab-${n}`).addEventListener('keydown', (e) => {
    const next = nextTab(n, e.key);
    if (!next) return;
    e.preventDefault();
    selectTab(next, true);
  });
}

const tFormEl = $('target-form');
tFormEl.addEventListener('input', (e) => {
  if (e.target === tFlourEl) setFlour(getFlour(tFlourEl));
  else renderTarget();
});
tFormEl.addEventListener('submit', (e) => e.preventDefault());

// --- Quick presets ---
let customPresets: TrackerPreset[] = parseCustomPresets(store.get(PRESETS_KEY)) ?? [];
const presetListEl = $('preset-list');
const presetFormEl = $<HTMLFormElement>('preset-form');
const presetNameEl = $<HTMLInputElement>('preset-name');
const presetErrorEl = $('preset-error');

function showPresetError(msg: string | null): void {
  presetErrorEl.hidden = msg === null;
  presetErrorEl.textContent = msg ?? '';
}

function renderPresets(): void {
  presetListEl.replaceChildren();
  for (const preset of getAllPresets(customPresets)) {
    const item = document.createElement('div');
    item.className = 'preset-item';
    item.setAttribute('role', 'listitem');
    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'preset-apply';
    applyBtn.dataset.presetId = preset.id;
    applyBtn.textContent = preset.name;
    item.append(applyBtn);
    if (!preset.builtin) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'secondary preset-delete';
      delBtn.dataset.deleteId = preset.id;
      delBtn.textContent = '×';
      delBtn.setAttribute('aria-label', `Preset ${preset.name} löschen`);
      item.append(delBtn);
    }
    presetListEl.append(item);
  }
}

presetListEl.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  const applyBtn = target.closest<HTMLButtonElement>('button[data-preset-id]');
  if (applyBtn) {
    const preset = getAllPresets(customPresets).find((p) => p.id === applyBtn.dataset.presetId);
    if (!preset) return;
    setFlour(preset.flour, false);
    applyTrackerInputs(preset.inputs);
    showPresetError(null);
    render();
    renderTarget();
    return;
  }
  const delBtn = target.closest<HTMLButtonElement>('button[data-delete-id]');
  if (delBtn && delBtn.dataset.deleteId) {
    customPresets = removeCustomPreset(customPresets, delBtn.dataset.deleteId);
    store.set(serializeCustomPresets(customPresets), PRESETS_KEY);
    showPresetError(null);
    renderPresets();
  }
});

presetFormEl.addEventListener('submit', (e) => {
  e.preventDefault();
  const nameResult = validatePresetName(presetNameEl.value);
  if (!nameResult.ok) return showPresetError(nameResult.error);
  if (customPresets.length >= MAX_CUSTOM_PRESETS) {
    return showPresetError(`Maximal ${MAX_CUSTOM_PRESETS} eigene Presets möglich.`);
  }
  const inputsResult = readTrackerInputs();
  if (!inputsResult.ok) return showPresetError(inputsResult.error);
  const amountsResult = validateAmounts(calcAmounts(inputsResult.value.ratio, inputsResult.value.totalG));
  if (!amountsResult.ok) return showPresetError(amountsResult.error);
  const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  customPresets = addCustomPreset(customPresets, nameResult.value, getFlour(flourEl), inputsResult.value, id);
  store.set(serializeCustomPresets(customPresets), PRESETS_KEY);
  presetNameEl.value = '';
  showPresetError(null);
  renderPresets();
});

updateNotifyUi();
renderPresets();
renderPeakGuide(getFlour(flourEl));
render();
renderFridge();
renderLog();
window.setInterval(renderLastChart, 60_000);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  // Reload when a new worker takes over, so the page runs the new release.
  // The first claim of an uncontrolled page needs no reload. Later takeovers do.
  let hasController = navigator.serviceWorker.controller !== null;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hasController) {
      hasController = true;
      return;
    }
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .then((reg) => reg.update())
      .catch(() => undefined);
  });
}
