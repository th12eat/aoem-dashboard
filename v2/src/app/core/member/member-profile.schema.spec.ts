import { describe, it, expect } from 'vitest';
import {
  LANGS,
  LANGUAGE_OPTIONS,
  GENDERS,
  RANKS,
  langLabel,
  allianceSelectionToStored,
  allianceStoredToSelection,
  ALLIANCE_OTHER,
  ALLIANCE_NONE_VALUE,
  ProfileDetailsSchema,
  NameChangeSchema,
  MemberProfileSchema,
  AccountSchema,
  MemberAccountLinkSchema,
} from './member-profile.schema';

describe('member-profile language mirror', () => {
  it('has all 14 Catherine languages with option rows', () => {
    expect(LANGS).toHaveLength(14);
    expect(LANGUAGE_OPTIONS).toHaveLength(14);
    // every LANG has a matching option (keeps the mirror honest)
    for (const l of LANGS) expect(LANGUAGE_OPTIONS.find(o => o.value === l)).toBeTruthy();
  });
  it('langLabel renders emoji + label, falls back to the raw code', () => {
    expect(langLabel('en')).toBe('🇬🇧 English');
    expect(langLabel('xx')).toBe('xx');
  });
});

describe('alliance sentinel mapping', () => {
  it('maps None selection to null and back', () => {
    expect(allianceSelectionToStored(ALLIANCE_NONE_VALUE)).toBeNull();
    expect(allianceSelectionToStored('')).toBeNull();
    expect(allianceStoredToSelection(null)).toBe(ALLIANCE_NONE_VALUE);
    expect(allianceStoredToSelection(undefined)).toBe(ALLIANCE_NONE_VALUE);
  });
  it('passes real slugs and the Other sentinel through unchanged', () => {
    expect(allianceSelectionToStored('ragewarriors')).toBe('ragewarriors');
    expect(allianceSelectionToStored(ALLIANCE_OTHER)).toBe(ALLIANCE_OTHER);
    expect(allianceStoredToSelection('mythic')).toBe('mythic');
    expect(allianceStoredToSelection(ALLIANCE_OTHER)).toBe(ALLIANCE_OTHER);
  });
});

describe('ProfileDetailsSchema', () => {
  it('defaults gender to n_a and accepts valid langs', () => {
    const r = ProfileDetailsSchema.parse({ primary_lang: 'es', secondary_lang: 'en' });
    expect(r.gender).toBe('n_a');
    expect(r.primary_lang).toBe('es');
  });
  it('rejects an unknown language', () => {
    expect(ProfileDetailsSchema.safeParse({ primary_lang: 'xx' }).success).toBe(false);
  });
  it('rejects an unknown gender', () => {
    expect(ProfileDetailsSchema.safeParse({ gender: 'robot' }).success).toBe(false);
  });
  it('accepts every declared gender', () => {
    for (const g of GENDERS) expect(ProfileDetailsSchema.safeParse({ gender: g }).success).toBe(true);
  });
});

describe('NameChangeSchema', () => {
  it('trims and requires a non-empty name', () => {
    expect(NameChangeSchema.parse({ name: '  Tommy  ' }).name).toBe('Tommy');
    expect(NameChangeSchema.safeParse({ name: '   ' }).success).toBe(false);
  });
  it('rejects names over 32 chars', () => {
    expect(NameChangeSchema.safeParse({ name: 'x'.repeat(33) }).success).toBe(false);
  });
});

describe('MemberProfileSchema (human-only)', () => {
  it('defaults gender from a bare row and carries no game fields', () => {
    const r = MemberProfileSchema.parse({ user_id: 'u1' });
    expect(r.gender).toBe('n_a');
    expect('server_number' in r).toBe(false);
    expect('in_game_name' in r).toBe(false);
  });
});

describe('AccountSchema (game entity)', () => {
  it('defaults server_number to 8 and status to active', () => {
    const r = AccountSchema.parse({ id: 'a1' });
    expect(r.server_number).toBe(8);
    expect(r.status).toBe('active');
    expect(r.rank ?? null).toBeNull();
  });
  it('accepts every rank and rejects a bad one', () => {
    for (const rank of RANKS) expect(AccountSchema.safeParse({ id: 'a1', rank }).success).toBe(true);
    expect(AccountSchema.safeParse({ id: 'a1', rank: 'R6' }).success).toBe(false);
  });
  it('rejects an unknown status', () => {
    expect(AccountSchema.safeParse({ id: 'a1', status: 'ghost' }).success).toBe(false);
  });
});

describe('MemberAccountLinkSchema', () => {
  it('defaults role to owner and accepts pilot', () => {
    expect(MemberAccountLinkSchema.parse({ member_user_id: 'u1', account_id: 'a1' }).role).toBe('owner');
    expect(MemberAccountLinkSchema.safeParse({ member_user_id: 'u1', account_id: 'a1', role: 'pilot' }).success).toBe(true);
  });
  it('rejects a bad link role', () => {
    expect(MemberAccountLinkSchema.safeParse({ member_user_id: 'u1', account_id: 'a1', role: 'admin' }).success).toBe(false);
  });
});
