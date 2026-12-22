/**
 * Seeding the known AoEM event catalog onto the server's calendar. This is the
 * dashboard port of v1's "managed commands": the catalog KNOWS each event's
 * cadence (which weekday, how often, duration, whether its time is fixed or
 * rotates) — seeding turns that knowledge into a real record so the bot's weekly
 * rollover carries it forward forever, and the board/landing calendar shows it.
 *
 * The flow (deliberate): clicking a seedable event opens a small setup prompt with
 * the MINIMUM required info, PRE-FILLED from the catalog — the next occurrence date
 * and (for fixed-time events) the times. You supply only what the catalog can't
 * know: the first occurrence's date/time. We never silently guess a time.
 *
 * Series records use schedule.type 'series' (what the bot's rollSeries advances),
 * so rotation / TME-skip / DD-force all work. Rotating series additionally get a
 * rotation anchor written to guild config so the bot knows which pool slot to
 * rotate from each week — derived from the time YOU entered, not a default.
 *
 * All functions are PURE and take dates/times as explicit args (no Date.now) so
 * they're unit-testable and SSR-safe; the component passes current values in.
 */
import { SERIES, NWEEK_EVENTS, KVK_CATALOG, ROTATION_POOL, KVK_ORDER, type KvkCatalogDef } from './event-catalog';
import type { EventRecord } from './catherine.schema';

/** One seedable event in the panel. `kind` selects which catalog it comes from. */
export interface SeedItem {
  kind: 'series' | 'nweek' | 'kvk';
  key: string; // series/n-week name, or KvK short code
  id: string; // the slug id the record will use (for already-seeded detection)
  name: string; // display name
  cadence: string; // human cadence line
  /** How the time is decided: 'fixed' (catalog times), 'rotating' (pool), 'glued'
   * (follows another series), 'calendar' (alliances set their own, no single time),
   * or 'kvk' (routes to the full editor — a start date + stage times). */
  timing: 'fixed' | 'rotating' | 'glued' | 'calendar' | 'kvk';
  glue?: string; // for 'glued' — the series whose time it follows
  note?: string;
}

/** A rotation anchor to merge into guild config.rotation.anchors[name]. */
export interface RotationAnchor {
  name: string;
  date: string;
  idx: number;
}

/** The product of seeding one item: a record + optional config anchor. */
export interface SeedResult {
  event: EventRecord;
  rotationAnchor?: RotationAnchor;
}

/** The pre-filled minimum-info form for seeding one item. */
export interface SeedFormDefaults {
  /** First occurrence date (ISO YYYY-MM-DD), pre-filled to the next matching day. */
  date: string;
  /** Pre-filled time field (HH:MM, or comma list for multi-time fixed series). */
  times: string;
  /** Whether the time field is shown at all (calendar-only windows hide it). */
  showTimes: boolean;
  /** A hint under the time field (rotation pool, "follows City Clash", etc). */
  timesHint: string;
  /** A placeholder for the time field when it's the user's to supply. */
  timesPlaceholder: string;
}

/** What the user submits from the setup form. */
export interface SeedInput {
  date: string; // ISO YYYY-MM-DD
  times: string; // comma list, HH:MM (may be empty for calendar-only)
  scope: string; // 'server' | alliance key
}

/** "City Clash" → "city-clash". */
export function slugId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function catalogWeekday(d: Date): number {
  return (d.getUTCDay() + 6) % 7; // Mon=0..Sun=6
}
function parseIsoUtc(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1));
}
function toIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * The next date on/after `todayISO` whose weekday is one of `days` (Mon=0..Sun=6).
 * Returns today if today already matches. Empty `days` → today.
 */
export function nextOccurrenceISO(days: number[], todayISO: string): string {
  if (days.length === 0) return todayISO;
  const set = new Set(days);
  const base = parseIsoUtc(todayISO);
  for (let i = 0; i < 14; i++) {
    const cand = new Date(base.getTime() + i * 86_400_000);
    if (set.has(catalogWeekday(cand))) return toIso(cand);
  }
  return todayISO;
}

/** Parse a comma list of HH:MM, trimming blanks. */
function parseTimes(text: string): string[] {
  return text
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Validate the user's time field (comma list of HH:MM, 24-hour UTC). Returns an
 * error string to show inline, or null when valid. `required` false allows an
 * empty field (calendar-only windows). This mirrors the bot's HHMM zod rule so a
 * bad time is caught in the form instead of failing cryptically at save.
 */
export function validateTimesField(text: string, required: boolean): string | null {
  const parts = parseTimes(text);
  if (parts.length === 0) return required ? 'Enter a time (HH:MM, 24-hour UTC).' : null;
  const bad = parts.filter(p => !HHMM.test(p));
  if (bad.length) return `Not a valid 24-hour time: ${bad.join(', ')} — use HH:MM (e.g. 19:00).`;
  return null;
}

/** The catalog weekdays (Mon=0..Sun=6) a seedable item is expected to land on. */
export function expectedDays(item: SeedItem): number[] {
  if (item.kind === 'series') return SERIES[item.key]?.days ?? [];
  if (item.kind === 'nweek') {
    const d = NWEEK_EVENTS[item.key]?.day;
    return d == null ? [] : [d];
  }
  return [];
}

const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/**
 * Warn (non-blocking) if `dateISO` doesn't fall on one of the item's catalog
 * weekdays — e.g. seeding City Clash (Saturday) on a Tuesday. Returns a message
 * or null. The bot still accepts it; this just catches an easy mistake.
 */
export function weekdayWarning(item: SeedItem, dateISO: string): string | null {
  const days = expectedDays(item);
  if (days.length === 0 || !dateISO) return null;
  const wd = catalogWeekday(parseIsoUtc(dateISO));
  if (days.includes(wd)) return null;
  const expected = days.map(d => WEEKDAY_NAMES[d]).join(' or ');
  return `${item.name} normally falls on ${expected}; you picked a ${WEEKDAY_NAMES[wd]}.`;
}

/** The full seedable catalog, in a stable display order. */
export const SEED_ITEMS: SeedItem[] = [
  ...Object.entries(SERIES).map(([name, def]): SeedItem => {
    const timing: SeedItem['timing'] = def.fixed ? 'fixed' : def.glue ? 'glued' : 'rotating';
    return {
      kind: 'series',
      key: name,
      id: slugId(name),
      name,
      cadence: def.note ?? 'Weekly',
      timing,
      glue: def.glue,
    };
  }),
  ...Object.entries(NWEEK_EVENTS).map(([name, def]): SeedItem => {
    const every = def.interval_weeks === 1 ? 'Every week' : `Every ${def.interval_weeks} weeks`;
    return {
      kind: 'nweek',
      key: name,
      id: slugId(name),
      name,
      cadence: `${every} · multi-day window`,
      timing: def.calendarOnly ? 'calendar' : 'rotating',
    };
  }),
  ...KVK_ORDER.map((short): SeedItem => {
    const def = KVK_CATALOG[short]!;
    return {
      kind: 'kvk',
      key: short,
      id: slugId(def.name),
      name: def.name,
      cadence: def.note ?? `${def.totalDays}-day KvK`,
      timing: 'kvk',
    };
  }),
];

/** Pre-fill the minimum-info form for an item, from the catalog + today's date. */
export function seedFormDefaults(item: SeedItem, todayISO: string): SeedFormDefaults {
  if (item.kind === 'series') {
    const def = SERIES[item.key]!;
    const date = nextOccurrenceISO(def.days, todayISO);
    if (item.timing === 'fixed') {
      return {
        date,
        times: (def.fixedTimes ?? []).join(', '),
        showTimes: true,
        timesHint: 'Fixed weekly time(s) — from the catalog. Adjust only if the game changed them.',
        timesPlaceholder: '02:00, 05:00',
      };
    }
    if (item.timing === 'glued') {
      return {
        date,
        times: '',
        showTimes: true,
        timesHint: `Normally follows ${def.glue}'s rotating time. Enter this week's time; the bot keeps it in sync after.`,
        timesPlaceholder: '19:00',
      };
    }
    // rotating
    return {
      date,
      times: '',
      showTimes: true,
      timesHint: `Rotating weekly time — the game cycles ${ROTATION_POOL.join(' / ')} UTC. Enter THIS week's time; the bot rotates it from there.`,
      timesPlaceholder: '19:00',
    };
  }

  if (item.kind === 'nweek') {
    const def = NWEEK_EVENTS[item.key]!;
    const date = nextOccurrenceISO([def.day], todayISO);
    if (item.timing === 'calendar') {
      return {
        date,
        times: '',
        showTimes: false,
        timesHint: 'Calendar window only — alliances set their own fight time; no single server time.',
        timesPlaceholder: '',
      };
    }
    return { date, times: '', showTimes: true, timesHint: '', timesPlaceholder: '19:00' };
  }

  // kvk — handled by the full editor, but give sane defaults if asked
  return { date: todayISO, times: '', showTimes: true, timesHint: '', timesPlaceholder: '19:00' };
}

/** The current date/times/scope on an already-seeded record, for the re-seed
 * form to pre-fill the EXISTING values (not the catalog's next-occurrence
 * defaults). Returns null if the record's schedule doesn't carry them. */
export interface SeedFormCurrent {
  date: string;
  times: string;
  scope: string;
}
export function seedFormFromRecord(event: EventRecord): SeedFormCurrent | null {
  const s = event.schedule as Record<string, unknown>;
  const scope = (event.scope as string) || 'server';
  const times = Array.isArray(s['times']) ? (s['times'] as string[]).join(', ') : '';
  if (s['type'] === 'series' && typeof s['date'] === 'string') {
    return { date: s['date'], times, scope };
  }
  if (s['type'] === 'everynweek' && typeof s['anchor'] === 'string') {
    return { date: s['anchor'], times, scope };
  }
  return null;
}

/**
 * Build a record from the user's setup input. KvK items return null (they route
 * to the editor). Returns null for unknown keys.
 */
export function buildSeedRecord(item: SeedItem, guildId: string, input: SeedInput): SeedResult | null {
  if (item.kind === 'series') return buildSeriesSeed(item, guildId, input);
  if (item.kind === 'nweek') return buildNweekSeed(item, guildId, input);
  return null; // kvk → editor
}

function buildSeriesSeed(item: SeedItem, guildId: string, input: SeedInput): SeedResult | null {
  const def = SERIES[item.key];
  if (!def) return null;
  const times = parseTimes(input.times);

  const event: EventRecord = {
    id: item.id,
    guild_id: guildId,
    name: item.key,
    scope: input.scope || 'server',
    schedule: { type: 'series', series: item.key, date: input.date, ...(times.length ? { times } : {}) },
    created_by: 'dashboard-seed',
    ...(def.duration ? { duration: def.duration } : {}),
  } as EventRecord;

  // Rotating series (not glued) anchor their rotation on the time you entered — but
  // only if it lands on a known pool slot (otherwise it's a one-off time, no rotation).
  let rotationAnchor: RotationAnchor | undefined;
  if (item.timing === 'rotating' && times.length) {
    const idx = ROTATION_POOL.indexOf(times[0]!);
    if (idx >= 0) rotationAnchor = { name: item.key, date: input.date, idx };
  }
  return { event, rotationAnchor };
}

function buildNweekSeed(item: SeedItem, guildId: string, input: SeedInput): SeedResult | null {
  const def = NWEEK_EVENTS[item.key];
  if (!def) return null;
  const times = parseTimes(input.times);
  const event: EventRecord = {
    id: item.id,
    guild_id: guildId,
    name: item.key,
    scope: input.scope || 'server',
    schedule: {
      type: 'everynweek',
      anchor: input.date,
      interval_weeks: def.interval_weeks,
      days: [def.day],
      ...(def.calendarOnly ? { calendarOnly: true } : {}),
      ...(times.length ? { times } : {}),
    },
    created_by: 'dashboard-seed',
    ...(def.duration ? { duration: def.duration } : {}),
  } as EventRecord;
  return { event };
}

/** The KvK catalog entry whose dashboard `slug` matches an occurrence type_slug. */
export function kvkBySlug(typeSlug: string): KvkCatalogDef | null {
  return Object.values(KVK_CATALOG).find(k => k.slug === typeSlug) ?? null;
}

/**
 * Build the Catherine calendar record for a KvK OCCURRENCE (Admin → Events). The
 * occurrence only stores a date; the overall KvK starts at the day boundary
 * (00:00 UTC) — per-stage fight times (invasion 19:00 etc.) ride as catalog
 * default overrides so the bot's windows resolve. Returns null if the type_slug
 * isn't a known KvK. `startDateISO` is YYYY-MM-DD; the record keys `id` on
 * type+date so re-creating the same occurrence upserts rather than duplicates.
 */
export function buildKvkRecordForOccurrence(
  typeSlug: string,
  startDateISO: string,
  guildId: string,
): EventRecord | null {
  const def = kvkBySlug(typeSlug);
  if (!def) return null;
  const date = startDateISO.slice(0, 10);
  const rec: Record<string, unknown> = {
    id: `kvk-${def.slug}-${date}`,
    guild_id: guildId,
    name: def.name,
    scope: 'server',
    schedule: { type: 'kvk', short: def.short, start: `${date}T00:00` },
    created_by: 'dashboard-occurrence',
  };
  // Carry the KvK's default per-stage times so the bot's invasion/workshop/zeus/
  // erosion windows fire without hand-entry (admin can still tweak in the editor).
  if (def.invTime) rec['inv_time'] = def.invTime;
  if (def.invAtk) rec['inv_atk'] = def.invAtk;
  if (def.invDef) rec['inv_def'] = def.invDef;
  if (def.wsTime) rec['ws_time'] = def.wsTime;
  if (def.sdTime) rec['sd_time'] = def.sdTime;
  if (def.zeusTimes) rec['zeus_times'] = { ...def.zeusTimes };
  if (def.erosion) rec['erosion'] = { ...def.erosion };
  return rec as EventRecord;
}
