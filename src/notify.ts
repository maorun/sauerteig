import { COLD_TEMP_THRESHOLD_C, urgentStartHours, type Timing } from './calc';

export type NotificationTag = 'lead' | 'peak' | 'urgent';

export interface NotifyOptions {
  leadHours?: number;
  targetTempC?: number;
}

export interface PlannedNotification {
  tag: NotificationTag;
  /** Epoch milliseconds. */
  at: number;
  title: string;
  body: string;
}

export type WorkerMessage = { type: 'schedule'; items: PlannedNotification[] } | { type: 'cancel' };

const fmtClock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });

/** Calculates the notification times: optional lead-time end, peak, and the start of the `urgent` level. */
export function calcNotificationTimes(
  start: Date,
  timing: Timing,
  options: NotifyOptions = {},
): { lead: Date | null; peak: Date; urgent: Date; windowEnd: Date } {
  const at = (h: number) => new Date(start.getTime() + h * 3_600_000);
  const leadHours = options.leadHours ?? 0;
  const lead = Number.isFinite(leadHours) && leadHours > 0 ? at(leadHours) : null;
  return { lead, peak: at(timing.peakHours), urgent: at(urgentStartHours(timing)), windowEnd: at(timing.windowEndHours) };
}

function leadNotificationBody(targetTempC?: number): string {
  if (targetTempC !== undefined && Number.isFinite(targetTempC)) {
    if (targetTempC <= COLD_TEMP_THRESHOLD_C) {
      return 'Die Anspringzeit ist um. Stelle das Glas jetzt in den Kühlschrank.';
    }
    return `Die Anspringzeit ist um. Stelle das Glas jetzt auf ${targetTempC} °C.`;
  }
  return 'Die Anspringzeit ist um. Stelle das Glas jetzt auf die Zieltemperatur.';
}

/** Plans the notifications that still lie in the future. */
export function planNotifications(
  start: Date,
  timing: Timing,
  now: number,
  options: NotifyOptions = {},
): PlannedNotification[] {
  const t = calcNotificationTimes(start, timing, options);
  const plan: PlannedNotification[] = [];
  if (t.lead !== null) {
    plan.push({
      tag: 'lead',
      at: t.lead.getTime(),
      title: 'Sauerteig: Anspringzeit vorbei',
      body: leadNotificationBody(options.targetTempC),
    });
  }
  plan.push(
    {
      tag: 'peak',
      at: t.peak.getTime(),
      title: 'Sauerteig: Peak erreicht',
      body: 'Die ASG ist am Peak. Jetzt verwenden oder füttern.',
    },
    {
      tag: 'urgent',
      at: t.urgent.getTime(),
      title: 'Sauerteig: Jetzt füttern!',
      body: `Auffrischen bis ${fmtClock.format(t.windowEnd)} Uhr. Danach beginnt das Rettungsfenster.`,
    },
  );
  return plan.filter((n) => n.at > now);
}

/** Sends the plan to the service worker. The caller injects the transport. */
export function createNotifier(post: (message: WorkerMessage) => unknown) {
  // The last sent message. render() runs on each keystroke and must not repeat an equal message.
  let last = '';
  const send = (message: WorkerMessage, force: boolean): void => {
    const key = JSON.stringify(message);
    if (!force && key === last) return;
    last = key;
    // A failed post must not block the next try. This holds for a throw and for a rejection.
    const fail = (): void => {
      if (last === key) last = '';
    };
    try {
      Promise.resolve(post(message)).catch(fail);
    } catch {
      fail();
    }
  };
  return {
    /** Pass `force` to send again, for example after a new worker took over. */
    schedule(start: Date, timing: Timing, now = Date.now(), force = false, options: NotifyOptions = {}): void {
      send({ type: 'schedule', items: planNotifications(start, timing, now, options) }, force);
    },
    cancel(force = false): void {
      send({ type: 'cancel' }, force);
    },
    /** Forget the last message, so the next call sends again. */
    reset(): void {
      last = '';
    },
  };
}
