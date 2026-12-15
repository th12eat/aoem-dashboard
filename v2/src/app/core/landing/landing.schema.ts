/**
 * Zod schema + default for the public landing-page settings. The shape is the
 * same `LandingConfig` the page consumes; this adds validation so a malformed
 * `landing_config.doc` row (or a partial admin save) can't crash the front door.
 *
 * The DEFAULT below is the fallback the app shows when no row is set yet (fresh
 * install, or anon read returns the seeded empty doc). An admin filling in the
 * /admin/landing editor overwrites these with real values in Supabase.
 */
import { z } from 'zod';

export const SocialCreatorSchema = z.object({
  name: z.string(),
  platform: z.enum(['youtube', 'twitch', 'twitter', 'facebook']),
  url: z.string(),
  region: z.enum(['na', 'sa', 'global']),
  lang: z.enum(['en', 'es']),
  blurb: z.string().optional(),
  /**
   * Platform id the aggregator needs to fetch "latest posts" (browsers can't,
   * so a GitHub Action does — see social-aggregator). Optional; a creator with
   * no feedId still shows as a link, just not in the aggregated feed.
   *   youtube → channel id (UC…)         twitch → user login (channel name)
   * (twitter/facebook aren't aggregated — X has no free read API, FB uses an
   * embed — so feedId is ignored for them.)
   */
  feedId: z.string().optional(),
});
export type SocialCreator = z.infer<typeof SocialCreatorSchema>;

export const LandingConfigSchema = z.object({
  serverName: z.string().default('Rage Dynasty'),
  tagline: z.string().default('Era #008 · Age of Empires Mobile'),
  discordGuildId: z.string().default(''),
  discordInvite: z.string().default(''),
  recruiter: z
    .object({
      name: z.string().default('our server admin'),
      discordUrl: z.string().default(''),
    })
    .default({ name: 'our server admin', discordUrl: '' }),
  creators: z.array(SocialCreatorSchema).default([]),
  /** Facebook Page URL for the embedded page-plugin timeline ('' hides it). */
  facebookPageUrl: z.string().default(''),
  /** X/Twitter handle (without @) for a link card ('' hides it). X has no free
   * read API, so this is a styled outbound link, not an aggregated feed. */
  twitterHandle: z.string().default(''),
});
export type LandingConfig = z.infer<typeof LandingConfigSchema>;

/**
 * Shown when no landing_config row has content yet. Edit these only as a
 * last-resort baseline — the intended path is the /admin/landing editor.
 */
export const DEFAULT_LANDING: LandingConfig = LandingConfigSchema.parse({
  serverName: 'Rage Dynasty',
  tagline: 'Era #008 · Age of Empires Mobile',
  discordGuildId: '',
  discordInvite: 'https://discord.gg/',
  recruiter: { name: 'our server admin', discordUrl: 'https://discord.gg/' },
  creators: [
    { name: 'AoEM creator (EN)', platform: 'youtube', url: 'https://www.youtube.com/', region: 'na', lang: 'en', blurb: 'English guides & meta' },
    { name: 'AoEM creador (ES)', platform: 'youtube', url: 'https://www.youtube.com/', region: 'sa', lang: 'es', blurb: 'Guías en español' },
    { name: 'AoEM live (Twitch)', platform: 'twitch', url: 'https://www.twitch.tv/', region: 'global', lang: 'en', blurb: 'Live KvK coverage' },
  ],
  facebookPageUrl: '',
  twitterHandle: '',
});
