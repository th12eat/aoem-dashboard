/**
 * Expands Catherine's `EventRecord` schedules (the 8-type discriminated union in
 * catherine.schema.ts) into concrete dated occurrences for a date window, so the
 * public calendar can render them. This is READ-only presentation logic — it never
 * writes; the bot remains the source of truth for what actually fires.
 *
 * Conventions mirrored from the bot:
 *   • All times are UTC "HH:MM". A schedule with no `times` is an all-day marker.
 *   • WEEKDAY is Mon=0 … Sun=6 (see WEEKDAY_LABELS). JS getUTCDay() is Sun=0 … Sat=6,
 *     so we convert with `(getUTCDay()+6)%7`.
 *   • `everyother` = every 2 days from an anchor date. `everyotherweek` = every 2
 *     weeks from an anchor week. `everynweek` = every `interval_weeks` (default 2).
 *   • `duration` (minutes, optional) lets multi-hour windows show an end time.
 *
 * Each occurrence is a single point on a day (date + optional time). Multi-time
 * schedules yield one occurrence per time. Recurrences are clamped to [from,to].
 */
import type { EventRecord, Schedule } from '@core/catherine/catherine.schema';

export interface EventOccurrence {
  /** YYYY-MM-DD (UTC) this occurrence lands on. */
  date: string;
  /** HH:MM UTC, or null for an all-day / untimed marker. */
  time: string | null;
  /** Optional end time HH:MM UTC (derived from duration), else null. */
  endTime: string | null;
  /** The source event (for name/scope/colour). */
  event: EventRecord;
  /** True for KvK-start markers (schedule.type === 'kvk') — rendered as multi-day. */
  isKvk: boolean;
}

/** Days between two UTC midnight dates (b - a), integer. */
function dayDiff(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

/** Parse YYYY-MM-DD (or longer ISO) as a UTC midnight Date. */
function utcMidnight(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** Format a UTC Date as YYYY-MM-DD. */
export function toISODate(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** Mon=0 … Sun=6 for a UTC Date. */
function weekdayMon0(d: Date): number {
  return (d.getUTCDay() + 6) % 7;
}

/** Add minutes to an HH:MM, wrapping is NOT applied (caller ensures same-day). */
function addMinutes(hhmm: string, mins: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  const total = h * 60 + m + mins;
  const hh = Math.floor((total % 1440) / 60);
  const mm = total % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** Build the occurrences for a single day given the day's times + duration. */
function timesFor(dateISO: string, ev: EventRecord, times: string[] | undefined, isKvk = false): EventOccurrence[] {
  const dur = ev.duration;
  if (!times || times.length === 0) {
    return [{ date: dateISO, time: null, endTime: null, event: ev, isKvk }];
  }
  return times.map(t => ({
    date: dateISO,
    time: t,
    endTime: dur ? addMinutes(t, dur) : null,
    event: ev,
    isKvk,
  }));
}

/**
 * Expand one event into occurrences overlapping [fromISO, toISO] (inclusive, UTC).
 * The window is expected to be modest (a month at most), so we iterate day-by-day
 * for the recurring types — simple and correct over the ~5-week max a month view spans.
 */
export function expandEvent(ev: EventRecord, fromISO: string, toISO: string): EventOccurrence[] {
  const s: Schedule = ev.schedule;
  const from = utcMidnight(fromISO);
  const to = utcMidnight(toISO);
  const out: EventOccurrence[] = [];

  const eachDay = (pred: (d: Date) => string[] | null) => {
    for (let d = new Date(from); d <= to; d.setUTCDate(d.getUTCDate() + 1)) {
      const times = pred(d);
      if (times !== null) out.push(...timesFor(toISODate(d), ev, times));
    }
  };

  switch (s.type) {
    case 'once': {
      const d = utcMidnight(s.datetime);
      if (d >= from && d <= to) {
        const time = s.datetime.length > 10 ? s.datetime.slice(11, 16) : null;
        out.push(...timesFor(toISODate(d), ev, time ? [time] : undefined));
      }
      break;
    }
    case 'kvk': {
      // KvK start marker — a single dated point tagged isKvk (the UI can band it).
      const d = utcMidnight(s.start);
      if (d >= from && d <= to) {
        const time = s.start.length > 10 ? s.start.slice(11, 16) : null;
        out.push(...timesFor(toISODate(d), ev, time ? [time] : undefined, true));
      }
      break;
    }
    case 'series': {
      const d = utcMidnight(s.date);
      if (d >= from && d <= to) out.push(...timesFor(toISODate(d), ev, s.times));
      break;
    }
    case 'daily': {
      eachDay(() => s.times ?? []);
      break;
    }
    case 'weekly': {
      const days = new Set(s.days);
      eachDay(d => (days.has(weekdayMon0(d)) ? (s.times ?? []) : null));
      break;
    }
    case 'everyother': {
      const anchor = utcMidnight(s.anchor);
      eachDay(d => {
        const diff = dayDiff(anchor, d);
        return diff >= 0 && diff % 2 === 0 ? (s.times ?? []) : null;
      });
      break;
    }
    case 'everyotherweek': {
      const anchor = utcMidnight(s.anchor);
      const days = s.days && s.days.length ? new Set(s.days) : null;
      eachDay(d => {
        const weeks = Math.floor(dayDiff(anchor, d) / 7);
        if (dayDiff(anchor, d) < 0 || weeks % 2 !== 0) return null;
        if (days && !days.has(weekdayMon0(d))) return null;
        return s.times ?? [];
      });
      break;
    }
    case 'everynweek': {
      const anchor = utcMidnight(s.anchor);
      const interval = s.interval_weeks ?? 2;
      const days = s.days && s.days.length ? new Set(s.days) : null;
      eachDay(d => {
        const weeks = Math.floor(dayDiff(anchor, d) / 7);
        if (dayDiff(anchor, d) < 0 || weeks % interval !== 0) return null;
        if (days && !days.has(weekdayMon0(d))) return null;
        return s.times ?? [];
      });
      break;
    }
  }
  return out;
}

/** Expand many events and return occurrences sorted by (date, time). */
export function expandEvents(events: EventRecord[], fromISO: string, toISO: string): EventOccurrence[] {
  const all = events.flatMap(e => {
    try {
      return expandEvent(e, fromISO, toISO);
    } catch {
      return [];
    }
  });
  return all.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const at = a.time ?? '';
    const bt = b.time ?? '';
    return at < bt ? -1 : at > bt ? 1 : 0;
  });
}
