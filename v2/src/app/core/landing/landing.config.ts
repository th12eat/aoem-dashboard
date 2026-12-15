/**
 * Single edit-point for the public landing page's external hooks. Keeping all of
 * this in one typed file means the Discord server id, invite, recruiter contact,
 * and the curated social-creator list are maintained in ONE place — not scattered
 * through templates. Safe to expose: these are all public-facing values (a widget
 * id, an invite code, public creator handles).
 *
 * Discord live count uses the server's WIDGET JSON endpoint:
 *   https://discord.com/api/guilds/<id>/widget.json
 * which requires "Enable Server Widget" to be ON in Discord → Server Settings →
 * Widget. If the widget is off, the count silently falls back to "—".
 */

export interface SocialCreator {
  /** Display name shown on the card. */
  name: string;
  /** Platform — drives the icon + embed/link style. */
  platform: 'youtube' | 'twitch' | 'twitter' | 'facebook';
  /** Channel/handle URL (public profile or channel). */
  url: string;
  /**
   * Primary audience region → lets the page prioritise creators by viewer locale.
   * 'na' = North America (English-first), 'sa' = South America (Spanish-first),
   * 'global' = show to everyone.
   */
  region: 'na' | 'sa' | 'global';
  /** Content language, for the small locale chip. */
  lang: 'en' | 'es';
  /** Optional one-line blurb. */
  blurb?: string;
}

export interface LandingConfig {
  serverName: string;
  tagline: string;
  /** Discord server (guild) id for the widget count. '' disables the live count. */
  discordGuildId: string;
  /** Public invite link (full URL). */
  discordInvite: string;
  /** Recruiter / server-admin contact shown in the logged-out "join us" ad. */
  recruiter: {
    name: string;
    /** Discord profile link (https://discord.com/users/<id>) or invite — TBD until provided. */
    discordUrl: string;
  };
  /** Curated content creators (locale-filterable). */
  creators: SocialCreator[];
}

export const LANDING: LandingConfig = {
  serverName: 'Rage Dynasty',
  tagline: 'Era #008 · Age of Empires Mobile',

  // TODO(real-values): drop in the real Discord server widget id + invite.
  discordGuildId: '',
  discordInvite: 'https://discord.gg/',

  recruiter: {
    name: 'our server admin',
    // TODO(real-values): replace with the admin's Discord profile link.
    discordUrl: 'https://discord.gg/',
  },

  // Starter list — edit freely. region drives locale prioritisation on the page.
  creators: [
    // Example placeholders; replace handles/URLs with your real picks.
    { name: 'AoEM creator (EN)', platform: 'youtube', url: 'https://www.youtube.com/', region: 'na', lang: 'en', blurb: 'English guides & meta' },
    { name: 'AoEM creador (ES)', platform: 'youtube', url: 'https://www.youtube.com/', region: 'sa', lang: 'es', blurb: 'Guías en español' },
    { name: 'AoEM live (Twitch)', platform: 'twitch', url: 'https://www.twitch.tv/', region: 'global', lang: 'en', blurb: 'Live KvK coverage' },
  ],
};
