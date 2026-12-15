/**
 * Landing-page config types — now sourced from the admin-editable store.
 *
 * The actual values live in the `landing_config` Supabase row and are edited at
 * /admin/landing (server_admin+). This module re-exports the schema types and
 * the DEFAULT_LANDING baseline so existing imports keep working; nothing reads a
 * hardcoded const anymore — components inject LandingStore and bind its signal.
 *
 * See: landing.schema.ts (shape + default), landing.store.ts (read/write),
 * supabase/36-landing-config.sql (table + RLS).
 */
export type { SocialCreator, LandingConfig } from './landing.schema';
export { DEFAULT_LANDING } from './landing.schema';
