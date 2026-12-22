/**
 * Mirror of Catherine's curated event catalog (catherine/packages/game-data/src/
 * catalog/catalog.ts + kvk/defs.ts). These are GAME CONSTANTS — the recurring
 * series, every-N-week windows, and KvK definitions the bot already knows — so
 * the dashboard's "create from preset" flow can pre-fill a correct EventRecord
 * instead of making an admin re-type what the bot encodes.
 *
 * Kept verbatim/condensed and deliberately duplicated (the two repos can't import
 * each other, same pattern as catherine.schema.ts). A catalog change in the bot
 * is a copy-paste here — but these barely change (they're the game's cadence).
 * We mirror ONLY the schedule-relevant fields; the bot owns the per-stage scoring
 * text. The buildEventFromPreset() fn turns a pick into a full EventRecord draft.
 */

// ── weekly series ─────────────────────────────────────────────────────────────
export interface SeriesDef {
  days: number[]; // Mon=0 … Sun=6
  fixed?: boolean; // true → times auto-fill from fixedTimes
  fixedTimes?: string[];
  skipTme?: boolean;
  duration?: number;
  rotates?: boolean; // time cycles ROTATION_POOL
  glue?: string; // borrow another series' rotating slot
  season?: { anchor: string; weeks: number };
  ddForce?: string;
  note?: string;
}

export const ROTATION_POOL = ['01:00', '04:00', '11:00', '19:00'];

export const SERIES: Record<string, SeriesDef> = {
  'Imperial Showdown': {
    days: [6],
    fixed: false,
    skipTme: true,
    glue: 'City Clash',
    note: 'Every Sunday except TME weeks · time follows City Clash',
  },
  'City Clash': { days: [5], fixed: false, rotates: true, note: 'Every Saturday · rotating time (01/04/11/19 UTC)' },
  'World Campaign': {
    days: [2, 6],
    fixed: false,
    rotates: true,
    duration: 240,
    note: 'Every Wednesday & Sunday (4h) · rotating time (01/04/11/19 UTC)',
  },
  'Treasure Hunt': {
    days: [3],
    fixed: false,
    rotates: true,
    ddForce: '04:00',
    note: 'Every Thursday · rotating time; forced 04:00 on DD weeks',
  },
  'Starfall Vein': {
    days: [2],
    fixed: true,
    fixedTimes: ['02:00', '05:00', '12:00', '20:00'],
    duration: 35,
    season: { anchor: '2026-07-29', weeks: 12 },
    note: 'Every Wednesday · fixed 02/05/12/20 UTC (35 min) · 12-week season',
  },
};

// ── every-N-week multi-day windows ──────────────────────────────────────────
export interface NWeekEvent {
  interval_weeks: number;
  day: number; // Mon=0 … Sun=6
  duration: number; // minutes
  calendarOnly: boolean;
  finalDayReminderHrs: number;
}

export const NWEEK_EVENTS: Record<string, NWeekEvent> = {
  "Marauder's Hunt": { interval_weeks: 2, day: 1, duration: 4320, calendarOnly: true, finalDayReminderHrs: 6 },
  "Warrior's Trial": { interval_weeks: 4, day: 1, duration: 4320, calendarOnly: true, finalDayReminderHrs: 6 },
  'Fallen Frontier': { interval_weeks: 1, day: 2, duration: 1440, calendarOnly: true, finalDayReminderHrs: 6 },
};

export const SERVER_EVENTS = [
  "Warrior's Trial",
  'Fallen Frontier',
  'Treasure Hunt',
  'World Campaign',
  "Marauder's Hunt",
  'Rainbow Current',
  'Starfall Vein',
  'Imperial Showdown',
  'City Clash',
];

export const ALLIANCE_EVENTS = [
  "Warrior's Trial",
  'Fallen Frontier',
  'Treasure Hunt',
  'World Campaign',
  "Marauder's Hunt",
  'Trojan Turmoil',
];

export const EVENT_DURATIONS: Record<string, number> = { 'World Campaign': 240 };
export function defaultDuration(name: string): number {
  return EVENT_DURATIONS[name] ?? 60;
}

// ── KvK definitions (condensed: schedule-relevant override defaults only) ─────
export interface KvkCatalogDef {
  short: string; // the schedule.kvk `short` code + KVK_DEFS key
  /** The dashboard occurrence `type_slug` (events.type_slug / config.slug), so
   * creating a KvK occurrence can auto-create its Catherine calendar record. */
  slug: string;
  name: string;
  totalDays: number; // sum of stage days (for display)
  invTime?: string; // default invasion time (TME siege / BC attack+defense)
  invAtk?: string;
  invDef?: string;
  wsTime?: string; // Primordial workshop first window
  sdTime?: string; // Primordial showdown time
  zeusTimes?: Record<string, string>; // Stormlands zeus battle default slots
  erosion?: { time: string; cadence: number; start_day: number; end_day: number };
  note?: string;
}

export const KVK_CATALOG: Record<string, KvkCatalogDef> = {
  TME: {
    short: 'TME',
    slug: 'tme',
    name: 'The Mightiest Empire',
    totalDays: 9,
    invTime: '19:00',
    note: 'Matchmaking → 5-day Prep → Imperial City siege (invasion)',
  },
  SL: {
    short: 'SL',
    slug: 'stormlands',
    name: 'Stormlands',
    totalDays: 14,
    zeusTimes: { zeus1: '19:00', zeus2: '19:00' },
    erosion: { time: '13:00', cadence: 2, start_day: 3, end_day: 14 },
    note: '14-day land war · Zeus battles Day 12 & 14 · Storm Erosion from Day 3',
  },
  BC: {
    short: 'BC',
    slug: 'behemoth',
    name: 'Behemoth Conquest',
    totalDays: 6,
    invAtk: '19:00',
    invDef: '19:00',
    note: 'Matchmaking → Beast Taming (Scion) → Attack/Defense invasions',
  },
  PC: {
    short: 'PC',
    slug: 'primordial',
    name: 'Primordial Conflict',
    totalDays: 7,
    wsTime: '19:00',
    sdTime: '19:00',
    note: 'Essence Workshops + Showdown',
  },
  DD: {
    short: 'DD',
    slug: 'desolate',
    name: 'Desolate Desert',
    totalDays: 7,
    note: '4-kingdom land war · Tower of Rotation Day 3–5 · Aaru Day 7',
  },
  CR: {
    short: 'CR',
    slug: 'chaos-rift',
    name: 'Chaos Rift',
    totalDays: 5,
    note: '3-kingdom (1v1v1) Rift Battlefield · 2-day preview + contest · opens daily 02:00/12:00/20:00 UTC (3h)',
  },
};

/** Canonical KvK order for the picker. */
export const KVK_ORDER = ['TME', 'SL', 'BC', 'PC', 'DD', 'CR'] as const;
