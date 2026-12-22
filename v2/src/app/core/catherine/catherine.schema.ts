/**
 * Client-side mirror of Catherine's shared zod schemas
 * (catherine/packages/shared-types/src/db.ts). The /admin/catherine editor
 * writes straight to the shared Supabase tables the bot reads, so it MUST
 * validate against the exact same shapes the bot does — this file is that
 * contract, kept deliberately verbatim so a schema change in the bot is a
 * copy-paste here. (The dashboard can't import the bot's package; they live in
 * separate repos.)
 *
 *   catherine_guild_config.doc → GuildConfig
 *   catherine_events.doc       → EventRecord (schedule = 8-type union + KvK overrides)
 *
 * Discord snowflake ids are 17-19 digit numbers past JS's safe-integer range, so
 * `Id` normalizes string|number → string; the tables store them as text.
 */

import { z } from 'zod';

// ── primitives ──────────────────────────────────────────────────────────────
export const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM (UTC)');
export const ISO_DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
export const ISO_DATETIME = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, 'expected YYYY-MM-DDTHH:MM');
export const WEEKDAY = z.number().int().min(0).max(6); // Mon=0 … Sun=6

/** string|number → string. Snowflakes must never round-trip as JS numbers. */
export const Id = z.union([z.string(), z.number()]).transform(v => String(v));

// ── events ──────────────────────────────────────────────────────────────────
export const ScheduleSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('once'), datetime: ISO_DATETIME, rangeEnd: ISO_DATE.optional() }),
  z.object({ type: z.literal('kvk'), short: z.string(), start: ISO_DATETIME }),
  z.object({ type: z.literal('series'), series: z.string(), date: ISO_DATE, times: z.array(HHMM).optional() }),
  z.object({ type: z.literal('daily'), times: z.array(HHMM).optional() }),
  z.object({ type: z.literal('weekly'), days: z.array(WEEKDAY), times: z.array(HHMM).optional() }),
  z.object({ type: z.literal('everyother'), anchor: ISO_DATE, times: z.array(HHMM).optional() }),
  z.object({
    type: z.literal('everyotherweek'),
    anchor: ISO_DATE,
    days: z.array(WEEKDAY).optional(),
    times: z.array(HHMM).optional(),
  }),
  z.object({
    type: z.literal('everynweek'),
    anchor: ISO_DATE,
    interval_weeks: z.number().int().positive().optional(),
    days: z.array(WEEKDAY).optional(),
    times: z.array(HHMM).optional(),
    calendarOnly: z.boolean().optional(),
  }),
]);

export type Schedule = z.infer<typeof ScheduleSchema>;
export type ScheduleType = Schedule['type'];

export const EventRecordSchema = z
  .object({
    id: z.string(),
    guild_id: z.string(),
    name: z.string(),
    scope: z.string(), // 'server' | alliance key (WC1/REU/FUN/MyT)
    schedule: ScheduleSchema,
    duration: z.number().int().positive().optional(),
    created_by: z.string().optional(),
    series_auto: z.boolean().optional(),
    // KvK per-cycle overrides (preserved verbatim; see kvk/windows.ts for meaning)
    inv_time: HHMM.optional(),
    inv_side: z.enum(['defense', 'attack']).optional(),
    inv_alliances: z.array(z.string()).optional(),
    scion_flip: z.boolean().optional(),
    inv_atk: z.string().optional(),
    inv_def: z.string().optional(),
    ws_time: HHMM.optional(),
    ws2_d2: HHMM.optional(),
    ws2_d3: HHMM.optional(),
    ws2_d4: HHMM.optional(),
    sd_time: HHMM.optional(),
    sd_host: z.string().optional(),
    sd_corner: z.enum(['N', 'E', 'S', 'W']).optional(),
    zeus_times: z.record(z.string(), HHMM).optional(),
    erosion: z
      .object({
        time: HHMM,
        cadence: z.number().int().positive(),
        start_day: z.number().int(),
        end_day: z.number().int(),
      })
      .partial()
      .optional(),
    tmg_roster: z.array(z.string()).optional(),
    tmg_caps: z.record(z.string(), z.object({ daily: z.number(), overall: z.number() }).partial()).optional(),
    // Warrior's Trial: up to 5 alliance-boss fight times (dayOffset within the
    // window + HH:MM UTC). The bot pings each (T-10 + start) and lists them.
    wt_bosses: z
      .array(z.object({ label: z.string().optional(), dayOffset: z.number().int().min(0), time: HHMM }))
      .max(5)
      .optional(),
  })
  .passthrough();

export type EventRecord = z.infer<typeof EventRecordSchema>;

// ── guild config ──────────────────────────────────────────────────────────────
export const AllianceRolesSchema = z.object({ r4_role_id: Id, member_role_id: Id });

export const GuildConfigSchema = z
  .object({
    server_member_role_id: Id.optional(),
    board_channel_id: Id.optional(),
    board_message_id: Id.optional(),
    kvk_default_url: z.string().optional(),
    alliances: z.record(z.string(), AllianceRolesSchema).optional(),
    legion: z
      .object({
        slots: z.record(z.string(), Id).optional(),
        seed: z.object({ anchor: ISO_DATE, event: z.string() }).optional(),
        roster: z.record(z.string(), z.record(z.string(), z.array(z.string()))).optional(),
      })
      .optional(),
    tmg: z.object({ anchor: ISO_DATE }).optional(),
    rotation: z
      .object({ anchors: z.record(z.string(), z.object({ date: ISO_DATE, idx: z.number().int() })) })
      .optional(),
    city_clash_targets: z.record(z.string(), z.array(z.tuple([z.string(), z.string()]))).optional(),
    wc_vanguard: z.record(z.string(), z.string()).optional(),
    kvk_stage_msgs: z.record(z.string(), z.tuple([Id, z.array(Id)])).optional(),
    _migrations: z.record(z.string(), z.boolean()).optional(),
  })
  .passthrough();

export type GuildConfig = z.infer<typeof GuildConfigSchema>;

/** The 8 schedule recurrence types, in the bot's declared order. */
export const SCHEDULE_TYPES = [
  'once',
  'kvk',
  'series',
  'daily',
  'weekly',
  'everyother',
  'everyotherweek',
  'everynweek',
] as const satisfies readonly ScheduleType[];

/** Mon=0 … Sun=6 weekday labels, indexed by the WEEKDAY value. */
export const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
