import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';

/** One alliance in a server's canonical roster. */
export interface RosterAllianceEntry {
  tag: string;
  name: string;
}

/**
 * Reads a server's canonical alliance roster (tag + name) from the shared
 * `dashboard_alliances` table — keyed by server number, in `sort` order. Every
 * event's data-editor prefills our server's four alliances from here, so the
 * admin never retypes them per occurrence. `dashboard_alliances` is the single
 * alliance source (it superseded the old standalone `server_rosters` table);
 * writes are super_admin-gated there. This service only reads, and returns []
 * (never throws) on any error. Return shape is unchanged so consumers are
 * untouched by the source swap.
 */
@Injectable({ providedIn: 'root' })
export class ServerRosterService {
  private readonly supabase = inject(SupabaseService);

  /** The alliances for a server number, in display order. [] if none/err. */
  async forServer(serverNumber: number): Promise<RosterAllianceEntry[]> {
    try {
      const { data, error } = await this.supabase
        .from('dashboard_alliances')
        .select('tag, name')
        .eq('server_number', serverNumber)
        .eq('is_active', true)
        .order('sort', { ascending: true });
      if (error || !data) return [];
      return (data as { tag: unknown; name: unknown }[])
        .map(a => ({ tag: String(a.tag ?? ''), name: String(a.name ?? '') }))
        .filter(a => a.tag);
    } catch {
      return [];
    }
  }
}
