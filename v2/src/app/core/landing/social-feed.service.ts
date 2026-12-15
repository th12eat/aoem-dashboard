/**
 * Reads the `social_feed_cache` table (migration 37) — the normalized latest
 * content the social-aggregator GitHub Action writes. Public/anon read; fails
 * soft to an empty list so the landing page never errors when the cache is empty
 * (aggregator hasn't run yet) or unreadable.
 */
import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from '@core/services/supabase.service';

export interface FeedItem {
  id: string;
  platform: 'youtube' | 'twitch';
  creator: string;
  title: string;
  url: string;
  thumb: string;
  publishedAt: string | null;
  region: 'na' | 'sa' | 'global';
  lang: 'en' | 'es';
  isLive: boolean;
}

@Injectable({ providedIn: 'root' })
export class SocialFeedService {
  private readonly supabase = inject(SupabaseService);
  private readonly itemsSig = signal<FeedItem[]>([]);
  readonly items = this.itemsSig.asReadonly();
  private loaded = false;

  async load(force = false): Promise<FeedItem[]> {
    if (this.loaded && !force) return this.itemsSig();
    try {
      const { data, error } = await this.supabase
        .from('social_feed_cache')
        .select('id, platform, creator, title, url, thumb, published_at, region, lang, is_live')
        .order('published_at', { ascending: false })
        .limit(60);
      if (error) throw new Error(error.message);
      const items: FeedItem[] = (data ?? []).map(r => ({
        id: r.id,
        platform: r.platform,
        creator: r.creator ?? '',
        title: r.title ?? '',
        url: r.url ?? '',
        thumb: r.thumb ?? '',
        publishedAt: r.published_at ?? null,
        region: r.region ?? 'global',
        lang: r.lang ?? 'en',
        isLive: !!r.is_live,
      }));
      this.itemsSig.set(items);
      this.loaded = true;
      return items;
    } catch {
      this.itemsSig.set([]);
      this.loaded = true;
      return [];
    }
  }
}
