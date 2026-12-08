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

// ── timezones (mirror of Catherine TIMEZONE_OPTIONS) ─────────────────────────
export const TIMEZONE_OPTIONS: { value: string; label: string }[] = [
  { value: 'UTC', label: 'UTC' },
  { value: 'America/Los_Angeles', label: 'US Pacific (Los Angeles)' },
  { value: 'America/Denver', label: 'US Mountain (Denver)' },
  { value: 'America/Chicago', label: 'US Central (Chicago)' },
  { value: 'America/New_York', label: 'US Eastern (New York)' },
  { value: 'America/Mexico_City', label: 'Mexico (Mexico City)' },
  { value: 'America/Bogota', label: 'Colombia / Peru (Bogotá)' },
  { value: 'America/Sao_Paulo', label: 'Brazil (São Paulo)' },
  { value: 'Europe/London', label: 'UK (London)' },
  { value: 'Europe/Paris', label: 'Central Europe (Paris)' },
  { value: 'Europe/Athens', label: 'Eastern Europe (Athens)' },
  { value: 'Europe/Moscow', label: 'Russia (Moscow)' },
  { value: 'Africa/Cairo', label: 'Egypt (Cairo)' },
  { value: 'Asia/Istanbul', label: 'Türkiye (Istanbul)' },
  { value: 'Asia/Dubai', label: 'Gulf (Dubai)' },
  { value: 'Asia/Karachi', label: 'Pakistan (Karachi)' },
  { value: 'Asia/Kolkata', label: 'India (Kolkata)' },
  { value: 'Asia/Jakarta', label: 'Indonesia (Jakarta)' },
  { value: 'Asia/Singapore', label: 'Singapore / Malaysia' },
  { value: 'Asia/Shanghai', label: 'China (Shanghai)' },
  { value: 'Asia/Seoul', label: 'Korea (Seoul)' },
  { value: 'Asia/Tokyo', label: 'Japan (Tokyo)' },
  { value: 'Australia/Sydney', label: 'Australia East (Sydney)' },
];

// ── gender ───────────────────────────────────────────────────────────────────
export const GENDERS = ['male', 'female', 'other', 'n_a'] as const;
export type Gender = (typeof GENDERS)[number];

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
  primary_lang: z.enum(LANGS).nullable().optional(),
  secondary_lang: z.enum(LANGS).nullable().optional(),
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
});
export type Account = z.infer<typeof AccountSchema>;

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
