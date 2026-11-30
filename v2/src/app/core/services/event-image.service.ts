import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';

/** The Storage bucket holding live per-event images (see 16-event-images.sql).
 * Public-read; admin-only write. Path convention: `<occId>/<phase>.<ext>`. */
const BUCKET = 'event-images';

/**
 * Uploads / removes the LIVE-ONLY event images (currently Behemoth's
 * Attack-Defense spawn screenshots) in Supabase Storage. These are transient:
 * the admin uploads one during the event for players to read, and it is deleted
 * when the occurrence is marked Complete (the coord/date/time persist to
 * history, the image does not). The doc stores the public URL string so the
 * dashboard renders it with no extra lookup.
 */
@Injectable({ providedIn: 'root' })
export class EventImageService {
  private readonly supabase = inject(SupabaseService);

  private bucket() {
    return this.supabase.client.storage.from(BUCKET);
  }

  /** Stable object path for an occurrence + slot (e.g. a Behemoth phase). The
   * extension is taken from the file so getPublicUrl resolves the right type. */
  private path(occId: string, slot: string, file: File): string {
    const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
    return `${occId}/${slot}.${ext}`;
  }

  /** Upload (upsert) an image for an occurrence slot; returns its public URL, or
   * null on failure. `upsert:true` so re-uploading the same slot replaces it. */
  async upload(occId: string, slot: string, file: File): Promise<string | null> {
    try {
      const path = this.path(occId, slot, file);
      // Remove any prior object for this slot with a different extension first,
      // so a png→jpg swap doesn't leave the old file orphaned.
      await this.removeSlot(occId, slot);
      const { error } = await this.bucket().upload(path, file, { upsert: true, contentType: file.type || undefined });
      if (error) return null;
      return this.bucket().getPublicUrl(path).data.publicUrl;
    } catch {
      return null;
    }
  }

  /** Delete every object for an occurrence slot (any extension). */
  async removeSlot(occId: string, slot: string): Promise<void> {
    try {
      const { data } = await this.bucket().list(occId);
      const victims = (data ?? []).filter(o => o.name.startsWith(`${slot}.`)).map(o => `${occId}/${o.name}`);
      if (victims.length) await this.bucket().remove(victims);
    } catch {
      /* best-effort cleanup */
    }
  }

  /** Delete ALL images for an occurrence (called when it's marked Complete). */
  async removeOccurrence(occId: string): Promise<void> {
    try {
      const { data } = await this.bucket().list(occId);
      const victims = (data ?? []).map(o => `${occId}/${o.name}`);
      if (victims.length) await this.bucket().remove(victims);
    } catch {
      /* best-effort cleanup */
    }
  }
}
