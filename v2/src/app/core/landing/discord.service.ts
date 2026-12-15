/**
 * Reads the public Discord server WIDGET JSON to show a live "online now" count
 * on the landing page. No bot token or auth — the widget endpoint is public when
 * "Enable Server Widget" is on. Fails soft: any error leaves the count null so
 * the card just shows the invite button without a number.
 *
 *   GET https://discord.com/api/guilds/<id>/widget.json
 *     → { presence_count: number, name: string, instant_invite: string|null, ... }
 */
import { Injectable, signal } from '@angular/core';

export interface DiscordWidget {
  presenceCount: number | null;
  name: string | null;
  invite: string | null;
}

@Injectable({ providedIn: 'root' })
export class DiscordService {
  private readonly widgetSig = signal<DiscordWidget>({ presenceCount: null, name: null, invite: null });
  readonly widget = this.widgetSig.asReadonly();
  private fetchedId: string | null = null;

  /** Fetch the widget for a specific guild id (from LandingStore). No-ops if the
   * id is empty (count stays "—") and caches per-id so repeat calls are cheap. */
  async load(guildId: string, force = false): Promise<DiscordWidget> {
    const id = guildId?.trim();
    if (!id) return this.widgetSig(); // count disabled until a guild id is set
    if (this.fetchedId === id && !force) return this.widgetSig();
    this.fetchedId = id;
    try {
      const res = await fetch(`https://discord.com/api/guilds/${id}/widget.json`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const j = (await res.json()) as { presence_count?: number; name?: string; instant_invite?: string | null };
      const w: DiscordWidget = {
        presenceCount: typeof j.presence_count === 'number' ? j.presence_count : null,
        name: j.name ?? null,
        invite: j.instant_invite ?? null,
      };
      this.widgetSig.set(w);
      return w;
    } catch {
      return this.widgetSig(); // leave nulls; card degrades to invite-only
    }
  }
}
