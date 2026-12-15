/**
 * Read-only calendar feed. Pulls Catherine's `catherine_events` rows (the same
 * table the /admin/catherine editor writes and the bot reads) and expands their
 * schedules into dated occurrences for a requested window.
 *
 * This is deliberately separate from CatherineStore: that store is the admin
 * read/WRITE path (super_admin RLS). This service is a lightweight, cached READ
 * used by the public calendar — it tolerates anon access and simply yields an
 * empty list if the rows aren't readable, so the landing page never errors.
 */
import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from '@core/services/supabase.service';
import { EventRecordSchema, type EventRecord } from '@core/catherine/catherine.schema';
import { expandEvents, type EventOccurrence } from './event-occurrences';

@Injectable({ providedIn: 'root' })
export class CalendarService {
  private readonly supabase = inject(SupabaseService);

  /** Cached raw events (one fetch per app session unless refreshed). */
  private readonly eventsSig = signal<EventRecord[] | null>(null);
  private inflight: Promise<EventRecord[]> | null = null;

  /** Fetch (and cache) all Catherine events. Returns [] on any read failure. */
  async loadEvents(force = false): Promise<EventRecord[]> {
    if (!force && this.eventsSig() !== null) return this.eventsSig()!;
    if (this.inflight) return this.inflight;
    this.inflight = (async () => {
      try {
        const { data, error } = await this.supabase.from('catherine_events').select('doc');
        if (error) throw new Error(error.message);
        const rows = (data ?? []) as { doc: unknown }[];
        const parsed: EventRecord[] = [];
        for (const r of rows) {
          const res = EventRecordSchema.safeParse(r.doc ?? {});
          if (res.success) parsed.push(res.data);
        }
        this.eventsSig.set(parsed);
        return parsed;
      } catch {
        this.eventsSig.set([]);
        return [];
      } finally {
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  /** Occurrences overlapping [fromISO, toISO] (inclusive, UTC YYYY-MM-DD). */
  async occurrences(fromISO: string, toISO: string): Promise<EventOccurrence[]> {
    const events = await this.loadEvents();
    return expandEvents(events, fromISO, toISO);
  }
}
