#!/usr/bin/env node
/**
 * social-aggregator — fetches creators' latest content server-side and writes
 * the normalized items to the `social_feed_cache` Supabase table, which the
 * public landing page reads. Runs from a scheduled GitHub Action (browsers
 * can't do this: YouTube RSS is CORS-blocked and Twitch needs a secret).
 *
 * Sources:
 *   • YouTube — channel RSS (https://www.youtube.com/feeds/videos.xml?channel_id=UC…)
 *               free, no key; latest ~15 uploads.
 *   • Twitch  — Helix API (App Access Token via client id/secret): latest VODs
 *               + current live status.
 *
 * Config: reads the creator list from the `landing_config` singleton (the same
 * row the /admin/landing editor writes), using each creator's `feedId`
 * (youtube=channel id UC…, twitch=user login). Creators without a feedId or on
 * non-aggregated platforms (twitter/facebook) are skipped.
 *
 * Env (provided by the Action as repo secrets):
 *   SUPABASE_URL           — project url
 *   SUPABASE_SERVICE_KEY   — service role key (bypasses RLS; NEVER ship to client)
 *   TWITCH_CLIENT_ID       — optional; omit to skip Twitch
 *   TWITCH_CLIENT_SECRET   — optional
 *
 * Fails soft per-source: a YouTube or Twitch error logs a warning and the other
 * source still writes. Exit non-zero only on a total/config failure.
 */

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const TWITCH_ID = process.env.TWITCH_CLIENT_ID;
const TWITCH_SECRET = process.env.TWITCH_CLIENT_SECRET;
const MAX_PER_CREATOR = 6; // cap items kept per creator so the feed stays fresh/varied

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('FATAL: SUPABASE_URL and SUPABASE_SERVICE_KEY are required.');
  process.exit(1);
}

const sbHeaders = {
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
  'Content-Type': 'application/json',
};

/** PostgREST GET helper. */
async function sbGet(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: sbHeaders });
  if (!res.ok) throw new Error(`Supabase GET ${path} → ${res.status} ${await res.text()}`);
  return res.json();
}

/** Decode the small set of XML entities that appear in YouTube titles. */
function decodeEntities(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

/** Pull the creator list out of the landing_config singleton doc. */
async function loadCreators() {
  const rows = await sbGet('landing_config?id=eq.1&select=doc');
  const doc = rows?.[0]?.doc ?? {};
  const creators = Array.isArray(doc.creators) ? doc.creators : [];
  return creators;
}

/** YouTube: parse the channel Atom feed into normalized items. */
async function fetchYouTube(creator) {
  const channelId = (creator.feedId || '').trim();
  if (!channelId) return [];
  const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'rage-dynasty-aggregator' } });
  if (!res.ok) throw new Error(`YouTube RSS ${channelId} → ${res.status}`);
  const xml = await res.text();
  const entries = xml.split('<entry>').slice(1);
  const items = [];
  for (const e of entries.slice(0, MAX_PER_CREATOR)) {
    const vid = (e.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1];
    const title = (e.match(/<title>([^<]*)<\/title>/) || [])[1];
    const published = (e.match(/<published>([^<]+)<\/published>/) || [])[1];
    if (!vid) continue;
    items.push({
      id: `yt:${vid}`,
      platform: 'youtube',
      creator: creator.name || '',
      title: decodeEntities(title || ''),
      url: `https://www.youtube.com/watch?v=${vid}`,
      thumb: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
      published_at: published || null,
      region: creator.region || 'global',
      lang: creator.lang || 'en',
      is_live: false,
      fetched_at: new Date().toISOString(),
    });
  }
  return items;
}

/** Twitch: get an app token, then latest VODs + live status for a login. */
let twitchToken = null;
async function twitchAuth() {
  if (twitchToken || !TWITCH_ID || !TWITCH_SECRET) return twitchToken;
  const res = await fetch('https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: TWITCH_ID,
      client_secret: TWITCH_SECRET,
      grant_type: 'client_credentials',
    }),
  });
  if (!res.ok) throw new Error(`Twitch token → ${res.status}`);
  twitchToken = (await res.json()).access_token;
  return twitchToken;
}

async function twitchGet(path) {
  const token = await twitchAuth();
  const res = await fetch(`https://api.twitch.tv/helix/${path}`, {
    headers: { 'Client-Id': TWITCH_ID, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Twitch ${path} → ${res.status}`);
  return res.json();
}

async function fetchTwitch(creator) {
  if (!TWITCH_ID || !TWITCH_SECRET) return [];
  const login = (creator.feedId || '').trim().toLowerCase();
  if (!login) return [];
  // Resolve user id.
  const user = (await twitchGet(`users?login=${encodeURIComponent(login)}`)).data?.[0];
  if (!user) return [];
  const [vods, streams] = await Promise.all([
    twitchGet(`videos?user_id=${user.id}&type=archive&first=${MAX_PER_CREATOR}`),
    twitchGet(`streams?user_id=${user.id}`),
  ]);
  const liveNow = (streams.data || []).length > 0;
  const items = [];
  // Live stream first (if streaming).
  if (liveNow) {
    const s = streams.data[0];
    items.push({
      id: `tw:live:${user.id}`,
      platform: 'twitch',
      creator: creator.name || user.display_name,
      title: `🔴 LIVE: ${s.title || 'Streaming now'}`,
      url: `https://www.twitch.tv/${login}`,
      thumb: (s.thumbnail_url || '').replace('{width}', '480').replace('{height}', '270'),
      published_at: s.started_at || new Date().toISOString(),
      region: creator.region || 'global',
      lang: creator.lang || 'en',
      is_live: true,
      fetched_at: new Date().toISOString(),
    });
  }
  for (const v of (vods.data || []).slice(0, MAX_PER_CREATOR)) {
    items.push({
      id: `tw:${v.id}`,
      platform: 'twitch',
      creator: creator.name || user.display_name,
      title: v.title || 'VOD',
      url: v.url,
      thumb: (v.thumbnail_url || '').replace('%{width}', '480').replace('%{height}', '270'),
      published_at: v.published_at || v.created_at || null,
      region: creator.region || 'global',
      lang: creator.lang || 'en',
      is_live: false,
      fetched_at: new Date().toISOString(),
    });
  }
  return items;
}

/** Replace the cache contents with a fresh set (delete-all, then insert). */
async function writeCache(items) {
  // Clear existing rows. `id=not.is.null` matches every row (id is the PK, so
  // always non-null) — a valid always-true filter PostgREST accepts for DELETE.
  const del = await fetch(`${SUPABASE_URL}/rest/v1/social_feed_cache?id=not.is.null`, {
    method: 'DELETE',
    headers: sbHeaders,
  });
  if (!del.ok) throw new Error(`cache clear → ${del.status} ${await del.text()}`);
  if (items.length === 0) return;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/social_feed_cache`, {
    method: 'POST',
    headers: { ...sbHeaders, Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify(items),
  });
  if (!res.ok) throw new Error(`cache insert → ${res.status} ${await res.text()}`);
}

async function main() {
  const creators = await loadCreators();
  console.log(`Loaded ${creators.length} creators from landing_config.`);
  const all = [];
  for (const c of creators) {
    try {
      if (c.platform === 'youtube') all.push(...(await fetchYouTube(c)));
      else if (c.platform === 'twitch') all.push(...(await fetchTwitch(c)));
    } catch (e) {
      console.warn(`WARN ${c.platform}/${c.name}: ${e.message}`);
    }
  }
  // Dedupe by id, sort newest first.
  const byId = new Map(all.map(i => [i.id, i]));
  const items = [...byId.values()].sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)));
  console.log(`Writing ${items.length} feed items.`);
  await writeCache(items);
  console.log('Done.');
}

main().catch(e => {
  console.error('FATAL:', e.message);
  process.exit(1);
});
