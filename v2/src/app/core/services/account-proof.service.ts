import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';

/** Public Storage bucket for account-creation verification screenshots. Mirrors
 * the event-images pattern. Images are TRANSIENT — the approvals flow deletes
 * them on resolve (approve or deny). */
const BUCKET = 'account-proofs';
const MAX_FILE_BYTES = 5 * 1024 * 1024; // ~5MB per screenshot
const CAP_BYTES = 100 * 1024 * 1024; // 100MB hard app cap (free tier is 1GB; tripwire)

export interface ProofUpload {
  path: string;
  url: string;
}

/**
 * Uploads + removes account-verification screenshots. Pre-upload guards keep the
 * storage footprint tiny and prevent any billing surprise: per-file size + image
 * MIME, plus a 100MB bucket-total cap checked via the account_proofs_bytes() RPC.
 */
@Injectable({ providedIn: 'root' })
export class AccountProofService {
  private readonly supabase = inject(SupabaseService);

  private bucket() {
    return this.supabase.client.storage.from(BUCKET);
  }

  /** Validate, enforce the cap, then upload. Throws a user-facing Error on reject. */
  async upload(file: File): Promise<ProofUpload> {
    if (!file.type.startsWith('image/')) {
      throw new Error('The screenshot must be an image.');
    }
    if (file.size > MAX_FILE_BYTES) {
      throw new Error('That image is too large (max 5 MB).');
    }
    // Hard cap tripwire: reject if this upload would push the bucket over 100 MB.
    const { data: current, error: sizeErr } = await this.supabase.client.rpc('account_proofs_bytes');
    if (!sizeErr && typeof current === 'number' && current + file.size > CAP_BYTES) {
      throw new Error('Screenshot storage is temporarily full — ask an admin to clear the review queue.');
    }

    const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
    // Random object path; the account_requests row holds the authoritative link.
    const path = `req/${cryptoRandom()}.${ext}`;
    const { error } = await this.bucket().upload(path, file, { upsert: true, contentType: file.type || undefined });
    if (error) throw new Error(error.message);
    return { path, url: this.bucket().getPublicUrl(path).data.publicUrl };
  }

  /** The public URL for a stored path (for the reviewer's "view screenshot"). */
  publicUrl(path: string): string {
    return this.bucket().getPublicUrl(path).data.publicUrl;
  }

  /** Delete a screenshot (called after a request is resolved). Best-effort. */
  async remove(path: string): Promise<void> {
    try {
      await this.bucket().remove([path]);
    } catch {
      /* best-effort cleanup */
    }
  }
}

/** A short random token for the object path (avoids collisions; not security). */
function cryptoRandom(): string {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
}
