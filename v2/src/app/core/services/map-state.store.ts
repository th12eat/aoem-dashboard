import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { DashboardAuthService } from './dashboard-auth.service';
import type { MapNodeState, MapRoute, StrongholdState } from '@shared/models/map.model';

/** The map state for one event+kind — the three keys the editor owns. */
export interface MapStateDoc {
  state: Record<string, MapNodeState>;
  routes: { actual: MapRoute[]; planned: MapRoute[] };
  strongholds: StrongholdState[];
}

/** Which of an event's two maps: real-time `live` (all servers) or the
 * pre-set `plan` (our-server-only). Stored as separate rows in event_map_state. */
export type MapKind = 'live' | 'plan';

const EMPTY: MapStateDoc = { state: {}, routes: { actual: [], planned: [] }, strongholds: [] };

/**
 * Reads/writes an event's map state in the `event_map_state` table — one row
 * per (slug, kind). The static JSON pipeline stays the source of truth for
 * everything else; this overlays only occupancy/routes/strongholds so a
 * Strategist's edits in /admin appear live on /dashboards without a redeploy.
 * Write is RLS-gated to strategist+ server-side (client gating is just UX).
 */
@Injectable({ providedIn: 'root' })
export class MapStateStore {
  private readonly supabase = inject(SupabaseService);
  private readonly auth = inject(DashboardAuthService);

  /** Fetch the saved state for an OCCURRENCE (preferred) or, when eventId is
   * null, the legacy (slug,kind) row — so legacy no-occurrence types still
   * resolve. Null (not throwing) on any error → caller falls back. */
  async load(eventId: string | null, slug: string, kind: MapKind): Promise<MapStateDoc | null> {
    try {
      let q = this.supabase.from('event_map_state').select('state, routes, strongholds').eq('kind', kind);
      q = eventId ? q.eq('event_id', eventId) : q.eq('slug', slug).is('event_id', null);
      const { data, error } = await q.maybeSingle();
      if (error || !data) return null;
      return {
        state: (data.state ?? {}) as Record<string, MapNodeState>,
        routes: (data.routes ?? EMPTY.routes) as { actual: MapRoute[]; planned: MapRoute[] },
        strongholds: (data.strongholds ?? []) as StrongholdState[],
      };
    } catch {
      return null;
    }
  }

  /** Persist the state for an OCCURRENCE (event_id) + kind, or the legacy
   * (slug,kind) row when eventId is null.
   *
   * We do an explicit select-then-update-or-insert rather than PostgREST
   * `.upsert({ onConflict })`. The two unique keys are PARTIAL indexes
   * (event_map_state_event_key WHERE event_id IS NOT NULL, _legacy_key WHERE
   * event_id IS NULL). PostgREST's ON CONFLICT can't carry an index predicate,
   * so Postgres fails to match the partial index and raises
   *   "there is no unique or exclusion constraint matching the ON CONFLICT
   *    specification" (42P10) → surfaced to the editor as a CONFLICT.
   * Matching the existing row's id ourselves avoids ON CONFLICT entirely and
   * also heals the case where legacy duplicates exist (we update the first,
   * dedupe the rest). RLS still gates writes to strategist+. */
  async save(eventId: string | null, slug: string, kind: MapKind, doc: MapStateDoc): Promise<{ error: string | null }> {
    const payload = {
      event_id: eventId,
      slug,
      kind,
      state: doc.state,
      routes: doc.routes,
      strongholds: doc.strongholds,
      updated_by: this.auth.getUserId(),
    };
    // The table's natural key is (slug, kind) for legacy rows and (event_id,
    // kind) for occurrence rows — there is no surrogate `id` column (see
    // 02/03/05 SQL). We match on those columns directly (mirrors load()).
    try {
      // 1) Does a row already exist for this (event_id|slug, kind)?
      let findQ = this.supabase.from('event_map_state').select('kind').eq('kind', kind);
      findQ = eventId ? findQ.eq('event_id', eventId) : findQ.eq('slug', slug).is('event_id', null);
      const { data: existing, error: findErr } = await findQ;
      if (findErr) return { error: findErr.message };

      if (existing && existing.length > 0) {
        // 2) Update in place, matched by the natural key — no ON CONFLICT, so the
        //    partial unique indexes never need to be inferred. If legacy
        //    duplicates exist, they all converge to the same content.
        let updQ = this.supabase.from('event_map_state').update(payload).eq('kind', kind);
        updQ = eventId ? updQ.eq('event_id', eventId) : updQ.eq('slug', slug).is('event_id', null);
        const { error: updErr } = await updQ;
        return { error: updErr?.message ?? null };
      }

      // 3) No row yet → plain insert.
      const { error: insErr } = await this.supabase.from('event_map_state').insert(payload);
      return { error: insErr?.message ?? null };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }
}
