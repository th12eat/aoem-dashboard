import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@core/services/supabase.service';

/** One admin_tx_log row (supabase/21-roles-rank.sql). */
export interface TxLogEntry {
  id: number;
  actor: string | null;
  actorName: string | null; // enriched from user_profiles (best-effort)
  action: 'INSERT' | 'UPDATE' | 'DELETE' | 'REVERT';
  tableName: string;
  rowPk: Record<string, unknown>;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  revertedOf: number | null;
  createdAt: string;
}

/**
 * Reads the admin transaction log and drives reverts. The log is populated by
 * DB capture triggers (every admin mutation on the sensitive tables) and is
 * admin+ readable via RLS; revert_tx is server_admin+ (enforced in the RPC).
 * Mirrors the CatherineStore/MemberProfileStore pattern.
 */
@Injectable({ providedIn: 'root' })
export class TxLogStore {
  private readonly supabase = inject(SupabaseService);

  /** Most-recent-first page of log entries, with best-effort actor names. */
  async listEntries(limit = 100): Promise<TxLogEntry[]> {
    const { data, error } = await this.supabase
      .from('admin_tx_log')
      .select('id, actor, action, table_name, row_pk, before_row, after_row, reverted_of, created_at')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);

    const rows = (data ?? []) as {
      id: number;
      actor: string | null;
      action: TxLogEntry['action'];
      table_name: string;
      row_pk: Record<string, unknown>;
      before_row: Record<string, unknown> | null;
      after_row: Record<string, unknown> | null;
      reverted_of: number | null;
      created_at: string;
    }[];

    // Best-effort name enrichment (user_profiles RLS may hide some; never fatal).
    const names = new Map<string, string>();
    const ids = [...new Set(rows.map(r => r.actor).filter((v): v is string => !!v))];
    if (ids.length) {
      const { data: profiles } = await this.supabase
        .from('user_profiles')
        .select('id, display_name, username')
        .in('id', ids);
      for (const p of (profiles ?? []) as { id: string; display_name: string | null; username: string | null }[]) {
        names.set(p.id, p.display_name ?? p.username ?? p.id.slice(0, 8));
      }
    }

    return rows.map(r => ({
      id: r.id,
      actor: r.actor,
      actorName: r.actor ? (names.get(r.actor) ?? r.actor.slice(0, 8)) : null,
      action: r.action,
      tableName: r.table_name,
      rowPk: r.row_pk ?? {},
      before: r.before_row,
      after: r.after_row,
      revertedOf: r.reverted_of,
      createdAt: r.created_at,
    }));
  }

  /** Revert a logged change (server_admin+; the RPC is the authority). */
  async revertTx(id: number): Promise<{ success: boolean; error?: string }> {
    const { data, error } = await this.supabase.client.rpc('revert_tx', { p_log_id: id });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    return d['error'] ? { success: false, error: String(d['error']) } : { success: true };
  }
}
