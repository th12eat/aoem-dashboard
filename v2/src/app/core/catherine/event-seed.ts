/**
 * One-time (re-seedable) materialisation of the known AoEM event catalog into
 * real event records on the server's calendar. This is the thing v1 did via
 * "managed commands": the catalog KNOWS City Clash is every Saturday on a
 * rotating time — seeding turns that knowledge into a live record so the bot's
 * weekly rollover (rollSeries) carries it forward forever, and the board/landing
 * calendar shows it immediately.
 *
 * Two readiness buckets, exactly as the UI presents them:
 *   • 'instant' — everything is known; one click writes a valid record (and, for
 *     rotating series, the rotation anchor in guild config) and it's on the
 *     calendar. Fixed-time weeklies, rotating weeklies (defaulted to 19:00 this
 *     week, rotating onward), and calendar-only every-N-week windows.
 *   • 'setup'   — needs one detail we can't guess (a KvK start date). The UI
 *     opens the pre-filled editor via applyPreset() instead of adding directly.
 *
 * All functions are PURE and take `todayISO` explicitly (no Date.now) so they're
 * unit-testable and SSR-safe; the component passes the current UTC date in.
 *
 * Faithfulness to the bot: seeded series use schedule.type 'series' (what
 * rollSeries advances), NOT 'weekly', so rotation / TME-skip / DD-force all work.
 * The rotating ones also emit a rotation anchor; glued series (Imperial Showdown)
 * borrow City Clash's anchor, so seeding City Clash is enough for them to follow.
 */
import { SERIES, NWEEK_EVENTS, KVK_CATALOG, ROTATION_POOL, KVK_ORDER } from './event-catalog';
import type { EventRecord } from './catherine.schema';

/** The alliance's habitual slot — the default this-week time for rotating series. */
const DEFAULT_ROTATION_TIME = '19:00';
const DEFAULT_ROTATION_IDX = ROTATION_POOL.indexOf(DEFAULT_ROTATION_TIME); // 3

export type SeedReadiness = 'instant' | 'setup';

/** One row in the seed panel. `kind` selects which catalog it comes from. */
export interface SeedItem {
  kind: 'series' | 'nweek' | 'kvk';
  key: string; // series/n-week name, or KvK short code
  id: string; // the slug id the record will use (for already-seeded detection)
  name: string; // display name
  cadence: string; // human cadence line
  readiness: SeedReadiness;
  note?: string; // extra hint (e.g. "time defaults to 19:00, rotates")
}

/** A rotation anchor to merge into guild config.rotation.anchors[name]. */
export interface RotationAnchor {
  name: string; // series name (key into config.rotation.anchors)
  date: string; // ISO date of the seeded occurrence
  idx: number; // pool index of that occurrence's time
}

/** The product of seeding one instant item: a record + optional config anchor. */
export interface SeedResult {
  event: EventRecord;
  rotationAnchor?: RotationAnchor;
}

/** "City Clash" → "city-clash". */
export function slugId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Catalog weekday (Mon=0..Sun=6) for a UTC date. */
function catalogWeekday(d: Date): number {
  return (d.getUTCDay() + 6) % 7;
}

/** Parse an ISO date (YYYY-MM-DD) at UTC midnight. */
function parseIsoUtc(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1));
}

function toIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * The next date on/after `todayISO` whose weekday is one of `days` (Mon=0..Sun=6).
 * Returns today if today already matches. Searches up to 14 days (always finds one).
 */
export function nextOccurrenceISO(days: number[], todayISO: string): string {
  const set = new Set(days);
  const base = parseIsoUtc(todayISO);
  for (let i = 0; i < 14; i++) {
    const cand = new Date(base.getTime() + i * 86_400_000);
    if (set.has(catalogWeekday(cand))) return toIso(cand);
  }
  return todayISO; // unreachable for any non-empty days
}

/** The full seedable catalog, in a stable display order, with readiness. */
export const SEED_ITEMS: SeedItem[] = [
  ...Object.entries(SERIES).map(([name, def]): SeedItem => {
    const detail =
      def.note ??
      (def.fixed
        ? 'Fixed weekly time'
        : def.rotates
          ? 'Rotating weekly time'
          : def.glue
            ? `Follows ${def.glue}`
            : 'Weekly');
    const rotatesOrGlue = def.rotates || !!def.glue;
    return {
      kind: 'series',
      key: name,
      id: slugId(name),
      name,
      cadence: detail,
      readiness: 'instant',
      note: rotatesOrGlue
        ? `First week defaults to ${DEFAULT_ROTATION_TIME} UTC, then rotates — adjust if needed.`
        : undefined,
    };
  }),
  ...Object.entries(NWEEK_EVENTS).map(([name, def]): SeedItem => {
    const every = def.interval_weeks === 1 ? 'Every week' : `Every ${def.interval_weeks} weeks`;
    return {
      kind: 'nweek',
      key: name,
      id: slugId(name),
      name,
      cadence: `${every} · calendar window (alliances set their own time)`,
      readiness: 'instant',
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
      readiness: 'setup',
      note: 'Needs a start date — opens the editor pre-filled.',
    };
  }),
];

/**
 * Build a ready-to-save record for an INSTANT item (series or nweek). KvK items
 * are 'setup' and never reach here — the UI routes them to the editor instead.
 * Returns null for anything not instant-buildable.
 */
export function buildSeedRecord(item: SeedItem, guildId: string, todayISO: string): SeedResult | null {
  if (item.kind === 'series') return buildSeriesSeed(item.key, guildId, todayISO);
  if (item.kind === 'nweek') return buildNweekSeed(item.key, guildId, todayISO);
  return null; // kvk → editor
}

function buildSeriesSeed(name: string, guildId: string, todayISO: string): SeedResult | null {
  const def = SERIES[name];
  if (!def) return null;
  const date = nextOccurrenceISO(def.days, todayISO);

  // Times this week: fixed series carry their fixed times; rotating/glued series
  // default to the alliance's 19:00 slot so they fire immediately, then the bot's
  // rollover rotates them. Plain weekly-with-no-time would be TBD; we avoid that.
  let times: string[] | undefined;
  if (def.fixed && def.fixedTimes?.length) times = [...def.fixedTimes];
  else if (def.rotates || def.glue) times = [DEFAULT_ROTATION_TIME];

  const event: EventRecord = {
    id: slugId(name),
    guild_id: guildId,
    name,
    scope: 'server',
    schedule: { type: 'series', series: name, date, ...(times ? { times } : {}) },
    created_by: 'dashboard-seed',
    ...(def.duration ? { duration: def.duration } : {}),
    ...(def.fixed ? { series_auto: true } : {}),
  } as EventRecord;

  // Only series that rotate on their OWN pointer get an anchor; glued series
  // (Imperial Showdown) borrow the glue target's anchor, so they need none.
  const rotationAnchor = def.rotates && !def.glue ? { name, date, idx: DEFAULT_ROTATION_IDX } : undefined;

  return { event, rotationAnchor };
}

function buildNweekSeed(name: string, guildId: string, todayISO: string): SeedResult | null {
  const def = NWEEK_EVENTS[name];
  if (!def) return null;
  const anchor = nextOccurrenceISO([def.day], todayISO);
  const event: EventRecord = {
    id: slugId(name),
    guild_id: guildId,
    name,
    scope: 'server',
    schedule: {
      type: 'everynweek',
      anchor,
      interval_weeks: def.interval_weeks,
      days: [def.day],
      ...(def.calendarOnly ? { calendarOnly: true } : {}),
    },
    created_by: 'dashboard-seed',
    ...(def.duration ? { duration: def.duration } : {}),
  } as EventRecord;
  return { event };
}
