import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@core/services/supabase.service';
import { normalizeEventData } from '@core/services/normalize-event-data';
import {
  GovernorSchema,
  parseServerNumber,
  type Governor,
  type GovernorAppearance,
  type GovernorUpsertRow,
} from './governor.schema';

/**
 * Governor Database store. Reads the flat `governors` table (strategist+ RLS)
 * and performs server_admin+ writes via RPCs. The "sync from KvK" walks every
 * event_data doc through the existing normalizer and flattens each server's
 * roster players into upsert rows, plus our own dashboard_accounts — the first
 * normalization of player data that otherwise lives only as event snapshots.
 */
@Injectable({ providedIn: 'root' })
export class GovernorStore {
  private readonly supabase = inject(SupabaseService);

  /** Load one governor by id (for the detail view). */
  async get(id: string): Promise<Governor | null> {
    const { data, error } = await this.supabase
      .from('governors')
      .select('id, name, server_number, alliance, power, merit, as_of, source')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? GovernorSchema.parse(data) : null;
  }

  /**
   * A player's appearances across past KvKs — scans every event doc's rosters
   * (ours + opponents) for a matching name on the given server. Read-only; this
   * is the "stats over time" the detail view shows, since KvK docs are the only
   * place historical snapshots live.
   */
  async listAppearances(name: string, serverNumber: number): Promise<GovernorAppearance[]> {
    const target = name.trim().toLocaleLowerCase();
    if (!target) return [];
    const { data: events, error: evErr } = await this.supabase
      .from('events')
      .select('id, type_slug, start_date');
    if (evErr) throw new Error(evErr.message);
    const evList = (events ?? []) as { id: string; type_slug: string; start_date: string | null }[];
    if (!evList.length) return [];

    const { data: docs, error: dErr } = await this.supabase
      .from('event_data')
      .select('event_id, doc')
      .in('event_id', evList.map(e => e.id));
    if (dErr) throw new Error(dErr.message);
    const metaBy = new Map(evList.map(e => [e.id, e] as const));

    const out: GovernorAppearance[] = [];
    for (const d of (docs ?? []) as { event_id: string; doc: unknown }[]) {
      if (!d.doc) continue;
      const ev = metaBy.get(d.event_id);
      if (!ev) continue;
      let data;
      try {
        data = normalizeEventData(d.doc);
      } catch {
        continue;
      }
      const rosters = [data.research?.ours, ...(data.research?.opponents ?? [])].filter(Boolean);
      for (const roster of rosters) {
        if (parseServerNumber(roster!.server) !== serverNumber) continue;
        for (const p of roster!.players ?? []) {
          if ((p.name ?? '').trim().toLocaleLowerCase() !== target) continue;
          out.push({
            eventSlug: ev.type_slug,
            eventTitle: ev.type_slug,
            date: ev.start_date,
            rank: p.rank ?? null,
            alliance: p.alliance?.trim() || null,
            power: p.power?.value != null ? Math.round(p.power.value) : null,
            merit: p.merits?.value != null ? Math.round(p.merits.value) : null,
          });
        }
      }
    }
    // newest first
    return out.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  }

  /** The full master list (parsed). Filtering/sorting/paging happen in the page. */
  async list(): Promise<Governor[]> {
    const { data, error } = await this.supabase
      .from('governors')
      .select('id, name, server_number, alliance, power, merit, as_of, source')
      .order('power', { ascending: false, nullsFirst: false });
    if (error) throw new Error(error.message);
    return ((data ?? []) as unknown[]).map(r => GovernorSchema.parse(r));
  }

  /** Additive bulk upsert (CSV import + KvK sync both land here). */
  async bulkUpsert(rows: GovernorUpsertRow[]): Promise<{ success: boolean; error?: string; affected?: number }> {
    if (!rows.length) return { success: true, affected: 0 };
    const { data, error } = await this.supabase.client.rpc('governors_bulk_upsert', { p_rows: rows });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    if (d['error']) return { success: false, error: String(d['error']) };
    return { success: true, affected: Number(d['affected'] ?? 0) };
  }

  /** Edit a single governor row (server_admin+ via RLS). */
  async update(id: string, patch: Partial<Omit<Governor, 'id'>>): Promise<void> {
    const { error } = await this.supabase.from('governors').update(patch).eq('id', id);
    if (error) throw new Error(error.message);
  }

  async remove(id: string): Promise<void> {
    const { error } = await this.supabase.from('governors').delete().eq('id', id);
    if (error) throw new Error(error.message);
  }

  /** Reconcile a rename/duplicate: keep `keepId` (newer), drop `dropId`. */
  async merge(keepId: string, dropId: string): Promise<{ success: boolean; error?: string }> {
    const { data, error } = await this.supabase.client.rpc('governors_merge', { p_keep: keepId, p_drop: dropId });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    return d['error'] ? { success: false, error: String(d['error']) } : { success: true };
  }

  /**
   * Build upsert rows from every KvK event doc (ours + opponents rosters) plus
   * our own dashboard_accounts. Returns the rows; the caller feeds bulkUpsert.
   */
  async buildKvkSyncRows(): Promise<GovernorUpsertRow[]> {
    const rows: GovernorUpsertRow[] = [];

    // 1) KvK event docs → each server's roster players
    const { data: events, error: evErr } = await this.supabase
      .from('events')
      .select('id, start_date');
    if (evErr) throw new Error(evErr.message);
    const evList = (events ?? []) as { id: string; start_date: string | null }[];

    if (evList.length) {
      const { data: docs, error: dErr } = await this.supabase
        .from('event_data')
        .select('event_id, doc')
        .in('event_id', evList.map(e => e.id));
      if (dErr) throw new Error(dErr.message);
      const asOfBy = new Map(evList.map(e => [e.id, e.start_date] as const));

      for (const d of (docs ?? []) as { event_id: string; doc: unknown }[]) {
        if (!d.doc) continue;
        const asOf = asOfBy.get(d.event_id) ?? null;
        let data;
        try {
          data = normalizeEventData(d.doc);
        } catch {
          continue; // skip a malformed doc rather than abort the whole sync
        }
        const rosters = [data.research?.ours, ...(data.research?.opponents ?? [])].filter(Boolean);
        for (const roster of rosters) {
          const server = parseServerNumber(roster!.server);
          if (server == null) continue;
          for (const p of roster!.players ?? []) {
            const name = (p.name ?? '').trim();
            if (!name) continue;
            rows.push({
              name,
              server_number: server,
              alliance: p.alliance?.trim() || null,
              power: intOrNull(p.power?.value),
              merit: intOrNull(p.merits?.value),
              as_of: asOf,
              source: 'kvk',
            });
          }
        }
      }
    }

    // 2) our own accounts (dashboard_accounts)
    const { data: accts, error: aErr } = await this.supabase
      .from('dashboard_accounts')
      .select('in_game_name, server_number, power, merit, alliance_id')
      .not('in_game_name', 'is', null);
    if (aErr) throw new Error(aErr.message);
    for (const a of (accts ?? []) as {
      in_game_name: string | null; server_number: number; power: number | null; merit: number | null; alliance_id: string | null;
    }[]) {
      const name = (a.in_game_name ?? '').trim();
      if (!name) continue;
      rows.push({
        name,
        server_number: a.server_number,
        alliance: a.alliance_id,
        power: intOrNull(a.power),
        merit: intOrNull(a.merit),
        as_of: null,
        source: 'roster',
      });
    }

    // 3) migration recruits — the same name/server/power/merit we collect while
    // recruiting incoming players. Rows missing server are skipped by the upsert.
    const { data: recruits, error: rErr } = await this.supabase
      .from('migration_recruits')
      .select('name, server_number, power, merit, alliance')
      .not('name', 'is', null);
    if (rErr) throw new Error(rErr.message);
    for (const r of (recruits ?? []) as {
      name: string | null; server_number: number | null; power: number | null; merit: number | null; alliance: string | null;
    }[]) {
      const name = (r.name ?? '').trim();
      if (!name || r.server_number == null) continue;
      rows.push({
        name,
        server_number: r.server_number,
        alliance: r.alliance?.trim() || null,
        power: intOrNull(r.power),
        merit: intOrNull(r.merit),
        as_of: null,
        source: 'migration',
      });
    }

    return rows;
  }
}

/** Coerce a possibly-fractional stat to a whole number (governors.power/merit
 * are bigint). KvK-normalized values can carry float noise like
 * 263100000.00000003 — round to avoid an "invalid input syntax for bigint". */
function intOrNull(n: number | null | undefined): number | null {
  return n == null || !Number.isFinite(n) ? null : Math.round(n);
}
