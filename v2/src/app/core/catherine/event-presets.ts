/**
 * Turns a catalog pick (a known series / n-week / KvK event) into a pre-filled
 * event-editor draft, so "create from preset" fills the form with the catalog's
 * defaults and the admin only tweaks anchors/times before saving.
 *
 * This is the surfacing layer over event-catalog.ts: the bot already encodes
 * every event's cadence/duration/windows; here we translate one into the editor's
 * EventDraft shape (which fromEventDraft() then serialises to an EventRecord the
 * bot reads). The draft is loosely typed as a Record so this module doesn't have
 * to import the editor component (avoids a circular import); the editor passes a
 * blank draft in and gets a filled copy back.
 */
import { SERIES, NWEEK_EVENTS, KVK_CATALOG, defaultDuration, ROTATION_POOL } from './event-catalog';

/** A preset the user can pick. `kind` selects which catalog it comes from. */
export interface PresetChoice {
  kind: 'series' | 'nweek' | 'kvk';
  /** Series/n-week name, or KvK short code. */
  key: string;
}

/** The editor draft shape — kept structural (not imported) to avoid a cycle. */
type Draft = Record<string, unknown> & { days: boolean[] };

/** 7 weekday flags (Mon..Sun) with the given indices set true. */
function dayFlags(days: number[]): boolean[] {
  const flags = [false, false, false, false, false, false, false];
  for (const d of days) if (d >= 0 && d < 7) flags[d] = true;
  return flags;
}

/** Slugify a name into a stable-ish event id ("City Clash" → "city-clash"). */
function slugId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Fill `blank` from the chosen preset. Returns a NEW draft (never mutates input).
 * Unknown picks return the blank unchanged.
 */
export function applyPreset(blank: Draft, choice: PresetChoice, scope = 'server'): Draft {
  const d: Draft = { ...blank, days: [...blank.days], scope };

  if (choice.kind === 'series') {
    const def = SERIES[choice.key];
    if (!def) return blank;
    d['name'] = choice.key;
    d['type'] = 'weekly';
    d['days'] = dayFlags(def.days);
    d['duration'] = String(def.duration ?? defaultDuration(choice.key));
    d['id'] = slugId(choice.key);
    // Fixed series carry their times; rotating ones are left blank (the bot
    // rotates them from an anchor) with a hint in `times` placeholder usage.
    d['times'] = def.fixed && def.fixedTimes ? def.fixedTimes.join(', ') : '';
    d['seriesAuto'] = !!def.fixed;
    return d;
  }

  if (choice.kind === 'nweek') {
    const def = NWEEK_EVENTS[choice.key];
    if (!def) return blank;
    d['name'] = choice.key;
    d['type'] = 'everynweek';
    d['days'] = dayFlags([def.day]);
    d['intervalWeeks'] = String(def.interval_weeks);
    d['duration'] = String(def.duration);
    d['calendarOnly'] = def.calendarOnly;
    d['id'] = slugId(choice.key);
    d['times'] = ''; // alliance decides the fight time
    return d;
  }

  // kvk
  const def = KVK_CATALOG[choice.key];
  if (!def) return blank;
  d['name'] = def.name;
  d['type'] = 'kvk';
  d['short'] = def.short;
  d['id'] = slugId(def.name);
  // Carry the KvK's default override fields — the admin sets `start` + tweaks.
  if (def.invTime) d['invTime'] = def.invTime;
  if (def.invAtk) d['invAtk'] = def.invAtk;
  if (def.invDef) d['invDef'] = def.invDef;
  if (def.wsTime) d['wsTime'] = def.wsTime;
  if (def.sdTime) d['sdTime'] = def.sdTime;
  if (def.zeusTimes) d['zeusTimes'] = Object.entries(def.zeusTimes).map(([key, value]) => ({ key, value }));
  if (def.erosion) {
    d['erosionTime'] = def.erosion.time;
    d['erosionCadence'] = String(def.erosion.cadence);
    d['erosionStartDay'] = String(def.erosion.start_day);
    d['erosionEndDay'] = String(def.erosion.end_day);
  }
  return d;
}

/** A human hint for a series' time field (rotating vs fixed), for the UI. */
export function seriesTimeHint(name: string): string {
  const def = SERIES[name];
  if (!def) return '';
  if (def.fixed) return 'Fixed times (pre-filled)';
  if (def.rotates) return `Rotating — bot cycles ${ROTATION_POOL.join(' / ')} UTC from the anchor`;
  if (def.glue) return `Time follows ${def.glue}`;
  return '';
}
