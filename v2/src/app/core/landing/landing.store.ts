/**
 * Reads/writes the `landing_config` singleton (migration 36). The public landing
 * page reads it anonymously; the /admin/landing editor (server_admin+) writes it.
 *
 * Reads fail soft: any error or an empty doc yields DEFAULT_LANDING, so the front
 * door always renders. Writes validate through LandingConfigSchema first and are
 * RLS-gated to server_admin+ server-side (client gating is UX only).
 */
import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from '@core/services/supabase.service';
import { DashboardAuthService } from '@core/services/dashboard-auth.service';
import { LandingConfigSchema, DEFAULT_LANDING, type LandingConfig } from './landing.schema';

const ROW_ID = 1;

@Injectable({ providedIn: 'root' })
export class LandingStore {
  private readonly supabase = inject(SupabaseService);
  private readonly auth = inject(DashboardAuthService);

  /** Cached config (null until first load). The page binds this signal. */
  private readonly cfgSig = signal<LandingConfig>(DEFAULT_LANDING);
  readonly config = this.cfgSig.asReadonly();
  private loaded = false;
  private inflight: Promise<LandingConfig> | null = null;

  /** Load the singleton doc (cached). Returns DEFAULT_LANDING on any failure. */
  async load(force = false): Promise<LandingConfig> {
    if (this.loaded && !force) return this.cfgSig();
    if (this.inflight) return this.inflight;
    this.inflight = (async () => {
      try {
        const { data, error } = await this.supabase
          .from('landing_config')
          .select('doc')
          .eq('id', ROW_ID)
          .maybeSingle();
        if (error) throw new Error(error.message);
        const doc = (data?.doc ?? {}) as unknown;
        // Empty doc → defaults; partial doc → schema fills gaps with defaults.
        const parsed = LandingConfigSchema.safeParse(doc);
        const cfg = parsed.success ? parsed.data : DEFAULT_LANDING;
        this.cfgSig.set(cfg);
        this.loaded = true;
        return cfg;
      } catch {
        this.cfgSig.set(DEFAULT_LANDING);
        this.loaded = true;
        return DEFAULT_LANDING;
      } finally {
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  /** Persist the whole doc (server_admin+). Validates, then upserts the singleton. */
  async save(cfg: LandingConfig): Promise<{ error: string | null }> {
    const doc = LandingConfigSchema.parse(cfg);
    const { error } = await this.supabase
      .from('landing_config')
      .update({ doc, updated_by: this.auth.getUserId(), updated_at: new Date().toISOString() })
      .eq('id', ROW_ID);
    if (error) return { error: error.message };
    this.cfgSig.set(doc);
    return { error: null };
  }
}
