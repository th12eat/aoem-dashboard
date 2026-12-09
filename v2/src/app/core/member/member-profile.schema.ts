/**
 * Client-side mirror of the member-profile shapes + option data. The profile
 * editor validates against these before writing to Supabase (member_profiles
 * and the history tables created in supabase/20-member-profiles.sql).
 *
 * The language + timezone option lists are mirrored VERBATIM from Catherine's
 * prefsData (catherine/apps/bot/src/interactions/flows/prefsData.ts) — the two
 * live in separate repos and can't import across each other, same rationale as
 * core/catherine/catherine.schema.ts. Keep the 14-language list in sync with
 * Catherine's LANGS so a profile's language maps 1:1 onto the bot's prefs later.
 */

import { z } from 'zod';

// ── languages (mirror of Catherine LANGS + LANGUAGE_OPTIONS) ─────────────────
export const LANGS = ['en', 'es', 'fr', 'de', 'pt', 'it', 'ar', 'el', 'hi', 'id', 'ko', 'ku', 'tr', 'zh'] as const;
export type Lang = (typeof LANGS)[number];

export const LANGUAGE_OPTIONS: { value: Lang; label: string; emoji: string }[] = [
  { value: 'en', label: 'English', emoji: '🇬🇧' },
  { value: 'es', label: 'Español', emoji: '🇪🇸' },
  { value: 'fr', label: 'Français', emoji: '🇫🇷' },
  { value: 'de', label: 'Deutsch', emoji: '🇩🇪' },
  { value: 'pt', label: 'Português', emoji: '🇵🇹' },
  { value: 'it', label: 'Italiano', emoji: '🇮🇹' },
  { value: 'ar', label: 'العربية', emoji: '🇸🇦' },
  { value: 'el', label: 'Ελληνικά', emoji: '🇬🇷' },
  { value: 'hi', label: 'हिन्दी', emoji: '🇮🇳' },
  { value: 'id', label: 'Bahasa Indonesia', emoji: '🇮🇩' },
  { value: 'ko', label: '한국어', emoji: '🇰🇷' },
  { value: 'ku', label: 'Kurdî', emoji: '🏳️' },
  { value: 'tr', label: 'Türkçe', emoji: '🇹🇷' },
  { value: 'zh', label: '中文', emoji: '🇨🇳' },
];

export function langLabel(lang: string): string {
  const o = LANGUAGE_OPTIONS.find(l => l.value === lang);
  return o ? `${o.emoji} ${o.label}` : lang;
}

// ── timezones (mirror of Catherine's list + GMT offset) ──────────────────────
// Ordered UTC-first, then westward (−) through eastward (+), with the GMT offset
// shown in each label. `offsetHours` is the standard (non-DST) offset — indicative
// for display/ordering only; the stored value is the IANA id.
export interface TimezoneOption {
  value: string;
  label: string;
  offsetHours: number;
}
const TZ_RAW: { value: string; place: string; offsetHours: number }[] = [
  { value: 'UTC', place: 'UTC', offsetHours: 0 },
  { value: 'America/Los_Angeles', place: 'US Pacific (Los Angeles)', offsetHours: -8 },
  { value: 'America/Denver', place: 'US Mountain (Denver)', offsetHours: -7 },
  { value: 'America/Chicago', place: 'US Central (Chicago)', offsetHours: -6 },
  { value: 'America/Mexico_City', place: 'Mexico (Mexico City)', offsetHours: -6 },
  { value: 'America/New_York', place: 'US Eastern (New York)', offsetHours: -5 },
  { value: 'America/Bogota', place: 'Colombia / Peru (Bogotá)', offsetHours: -5 },
  { value: 'America/Sao_Paulo', place: 'Brazil (São Paulo)', offsetHours: -3 },
  { value: 'Europe/London', place: 'UK (London)', offsetHours: 0 },
  { value: 'Europe/Paris', place: 'Central Europe (Paris)', offsetHours: 1 },
  { value: 'Africa/Cairo', place: 'Egypt (Cairo)', offsetHours: 2 },
  { value: 'Europe/Athens', place: 'Eastern Europe (Athens)', offsetHours: 2 },
  { value: 'Europe/Moscow', place: 'Russia (Moscow)', offsetHours: 3 },
  { value: 'Asia/Istanbul', place: 'Türkiye (Istanbul)', offsetHours: 3 },
  { value: 'Asia/Dubai', place: 'Gulf (Dubai)', offsetHours: 4 },
  { value: 'Asia/Karachi', place: 'Pakistan (Karachi)', offsetHours: 5 },
  { value: 'Asia/Kolkata', place: 'India (Kolkata)', offsetHours: 5.5 },
  { value: 'Asia/Jakarta', place: 'Indonesia (Jakarta)', offsetHours: 7 },
  { value: 'Asia/Singapore', place: 'Singapore / Malaysia', offsetHours: 8 },
  { value: 'Asia/Shanghai', place: 'China (Shanghai)', offsetHours: 8 },
  { value: 'Asia/Seoul', place: 'Korea (Seoul)', offsetHours: 9 },
  { value: 'Asia/Tokyo', place: 'Japan (Tokyo)', offsetHours: 9 },
  { value: 'Australia/Sydney', place: 'Australia East (Sydney)', offsetHours: 10 },
];
/** `(GMT±H)` label fragment; whole hours show as e.g. GMT-8, halves as GMT+5:30. */
function gmtLabel(h: number): string {
  if (h === 0) return 'GMT';
  const sign = h > 0 ? '+' : '-';
  const abs = Math.abs(h);
  const hh = Math.floor(abs);
  const mm = Math.round((abs - hh) * 60);
  return `GMT${sign}${hh}${mm ? ':' + String(mm).padStart(2, '0') : ''}`;
}
// UTC first, then by offset DESCENDING (0, −5, −6, −8 … then the easts last-ish):
// the player base skews Americas, so western offsets lead. Stable within a tie.
export const TIMEZONE_OPTIONS: TimezoneOption[] = TZ_RAW.map(t => ({
  value: t.value,
  offsetHours: t.offsetHours,
  label: `${t.place} (${gmtLabel(t.offsetHours)})`,
})).sort((a, b) => {
  if (a.value === 'UTC') return -1;
  if (b.value === 'UTC') return 1;
  return a.offsetHours - b.offsetHours; // west (−) → east (+)
});

// ── gender ───────────────────────────────────────────────────────────────────
export const GENDERS = ['male', 'female', 'other', 'n_a'] as const;
export type Gender = (typeof GENDERS)[number];

// ── profile pictures (member-level) ──────────────────────────────────────────
// 8 bundled presets now; uploads later. Stored key: 'preset:a1'..'preset:a8'
// (or 'url:<storage-url>' once uploads land). NULL → the first preset.
export const AVATAR_PRESETS = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'] as const;
export type AvatarPreset = (typeof AVATAR_PRESETS)[number];

/** Resolve a stored avatar_key to an <img src>. preset:* → bundled asset;
 * url:* → the raw URL (upload-later); null/unknown → the first preset. */
export function avatarSrc(key: string | null | undefined): string {
  if (key && key.startsWith('url:')) return key.slice(4);
  const preset = key && key.startsWith('preset:') ? key.slice(7) : 'a1';
  const safe = (AVATAR_PRESETS as readonly string[]).includes(preset) ? preset : 'a1';
  return `assets/avatars/${safe}.svg`;
}

// ── in-game rank + account status ────────────────────────────────────────────
export const RANKS = ['R1', 'R2', 'R3', 'R4', 'R5'] as const;
export type Rank = (typeof RANKS)[number];

export const ACCOUNT_STATUSES = ['active', 'dormant', 'orphaned'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

/** Relationship of a Member (login) to an Account/Player. */
export const ACCOUNT_LINK_ROLES = ['owner', 'pilot'] as const;
export type AccountLinkRole = (typeof ACCOUNT_LINK_ROLES)[number];

// ── alliance sentinels ───────────────────────────────────────────────────────
// "None" and "Other" are NOT dashboard_alliances rows; they're sentinel values
// stored on the referring column: NULL = None, '__other__' = Other.
export const ALLIANCE_OTHER = '__other__';
/** The special select values the alliance dropdown offers beyond real alliances. */
export const ALLIANCE_NONE_VALUE = '__none__'; // UI-only; maps to null on write

/** Map a dropdown selection to the stored alliance_id (null = None). */
export function allianceSelectionToStored(selection: string): string | null {
  if (selection === ALLIANCE_NONE_VALUE || selection === '') return null;
  return selection; // a real slug, or ALLIANCE_OTHER
}

/** Map a stored alliance_id (null = None) back to the dropdown value. */
export function allianceStoredToSelection(stored: string | null | undefined): string {
  return stored == null ? ALLIANCE_NONE_VALUE : stored;
}

// ── schemas ───────────────────────────────────────────────────────────────────
/** The plain, self-editable profile fields (NOT in_game_name/server/alliance,
 * which go through RPCs / the pending flow). */
export const ProfileDetailsSchema = z.object({
  primary_lang: z.enum(LANGS).nullable().optional(),
  secondary_lang: z.enum(LANGS).nullable().optional(),
  primary_lang_other: z.string().trim().max(40).nullable().optional(),
  secondary_lang_other: z.string().trim().max(40).nullable().optional(),
  country_origin: z.string().trim().max(60).nullable().optional(),
  country_current: z.string().trim().max(60).nullable().optional(),
  timezone: z.string().trim().max(60).nullable().optional(),
  gender: z.enum(GENDERS).default('n_a'),
});
export type ProfileDetails = z.infer<typeof ProfileDetailsSchema>;

/** The Member (human) row from member_profiles — human attributes only. Game
 * data lives on the Account (see AccountSchema). */
export const MemberProfileSchema = z.object({
  user_id: z.string(),
  avatar_key: z.string().nullable().optional(),
  primary_lang: z.enum(LANGS).nullable().optional(),
  secondary_lang: z.enum(LANGS).nullable().optional(),
  primary_lang_other: z.string().nullable().optional(),
  secondary_lang_other: z.string().nullable().optional(),
  country_origin: z.string().nullable().optional(),
  country_current: z.string().nullable().optional(),
  timezone: z.string().nullable().optional(),
  gender: z.enum(GENDERS).default('n_a'),
});
export type MemberProfile = z.infer<typeof MemberProfileSchema>;

/** An Account/Player (dashboard_accounts) — the in-game entity. Carries the game
 * attributes + is the key for name/server/alliance history. A member's owned
 * account(s) come via the member_account link. */
export const AccountSchema = z.object({
  id: z.string(),
  in_game_name: z.string().nullable().optional(),
  server_number: z.number().int().default(8),
  alliance_id: z.string().nullable().optional(),
  alliance_other: z.string().nullable().optional(),
  rank: z.enum(RANKS).nullable().optional(),
  status: z.enum(ACCOUNT_STATUSES).default('active'),
  governor_id: z.string().nullable().optional(),
  power: z.number().nullable().optional(),
  merit: z.number().nullable().optional(),
  tc_level: z.number().int().min(1).max(40).nullable().optional(),
});
export type Account = z.infer<typeof AccountSchema>;

/** The self-editable account STAT fields (direct UPDATE — allowed by the column
 * guard; name/server/alliance/rank go through RPCs instead). */
export const AccountStatsSchema = z.object({
  governor_id: z.string().trim().max(40).nullable().optional(),
  power: z.number().int().nonnegative().nullable().optional(),
  merit: z.number().int().nonnegative().nullable().optional(),
  tc_level: z.number().int().min(1).max(40).nullable().optional(),
});
export type AccountStats = z.infer<typeof AccountStatsSchema>;

/** A member_account link row (M:N member↔account, with owner/pilot role). */
export const MemberAccountLinkSchema = z.object({
  member_user_id: z.string(),
  account_id: z.string(),
  role: z.enum(ACCOUNT_LINK_ROLES).default('owner'),
});
export type MemberAccountLink = z.infer<typeof MemberAccountLinkSchema>;

/** Client pre-validation for a name change (the RPC re-validates authoritatively). */
export const NameChangeSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(32, 'Name is too long (max 32)'),
});

/** An alliance row from dashboard_alliances. */
export const AllianceSchema = z.object({
  id: z.string(),
  server_number: z.number().int(),
  tag: z.string(),
  name: z.string(),
  sort: z.number().int(),
  is_active: z.boolean(),
  color: z.string().nullable().optional(),
});
export type Alliance = z.infer<typeof AllianceSchema>;

/** A row from any of the interval history tables (shared shape). */
export interface IntervalHistoryRow {
  id: number;
  value: string | null;
  status: 'pending' | 'confirmed' | 'denied' | 'superseded';
  effective_from: string;
  ended_at: string | null;
  note: string | null;
}

/** A name-history row. */
export interface NameHistoryRow {
  id: number;
  name: string;
  locked_until: string;
  created_at: string;
}
