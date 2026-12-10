import { describe, it, expect } from 'vitest';
import { roleHas, parseRole } from './access.model';

describe('roleHas', () => {
  it('member can only view dashboards', () => {
    expect(roleHas('member', 'view-dashboard')).toBe(true);
    expect(roleHas('member', 'edit-live-state')).toBe(false);
    expect(roleHas('member', 'edit-geometry')).toBe(false);
  });

  it('strategist edits live state AND geometry + views governors, but no admin caps', () => {
    expect(roleHas('strategist', 'edit-live-state')).toBe(true);
    expect(roleHas('strategist', 'edit-geometry')).toBe(true);
    expect(roleHas('strategist', 'view-governors')).toBe(true);
    expect(roleHas('strategist', 'view-migration')).toBe(false);
    expect(roleHas('strategist', 'manage-members')).toBe(false);
    expect(roleHas('strategist', 'delete-event')).toBe(false);
  });

  it('admin adds member management + migration VIEW but NOT migration/governor MANAGE, event delete, revert, bot, site', () => {
    expect(roleHas('admin', 'edit-geometry')).toBe(true);
    expect(roleHas('admin', 'manage-members')).toBe(true);
    expect(roleHas('admin', 'view-migration')).toBe(true);
    expect(roleHas('admin', 'view-governors')).toBe(true);
    expect(roleHas('admin', 'manage-migration')).toBe(false);
    expect(roleHas('admin', 'manage-governors')).toBe(false);
    expect(roleHas('admin', 'delete-event')).toBe(false);
    expect(roleHas('admin', 'revert-tx')).toBe(false);
    expect(roleHas('admin', 'manage-catherine')).toBe(false);
    expect(roleHas('admin', 'manage-site')).toBe(false);
  });

  it('server_admin adds event delete + revert + manage migration/governors, but NOT Catherine / site', () => {
    expect(roleHas('server_admin', 'manage-members')).toBe(true);
    expect(roleHas('server_admin', 'delete-event')).toBe(true);
    expect(roleHas('server_admin', 'revert-tx')).toBe(true);
    expect(roleHas('server_admin', 'manage-migration')).toBe(true);
    expect(roleHas('server_admin', 'manage-governors')).toBe(true);
    expect(roleHas('server_admin', 'manage-catherine')).toBe(false);
    expect(roleHas('server_admin', 'manage-site')).toBe(false);
  });

  it('super_admin can do everything (cumulative superset)', () => {
    expect(roleHas('super_admin', 'edit-geometry')).toBe(true);
    expect(roleHas('super_admin', 'delete-event')).toBe(true);
    expect(roleHas('super_admin', 'revert-tx')).toBe(true);
    expect(roleHas('super_admin', 'manage-members')).toBe(true);
    expect(roleHas('super_admin', 'manage-catherine')).toBe(true);
    expect(roleHas('super_admin', 'manage-site')).toBe(true);
  });
});

describe('parseRole', () => {
  it('maps known role strings case-insensitively', () => {
    expect(parseRole('Strategist')).toBe('strategist');
    expect(parseRole('admin')).toBe('admin');
    expect(parseRole('server_admin')).toBe('server_admin');
    expect(parseRole('member')).toBe('member');
    expect(parseRole('super_admin')).toBe('super_admin');
    expect(parseRole('Owner')).toBe('super_admin');
  });

  it('maps the retired developer tier to admin', () => {
    expect(parseRole('Developer')).toBe('admin');
    expect(parseRole('dev')).toBe('admin');
  });

  it('defaults unknown / empty / nullish to the least-privileged member', () => {
    expect(parseRole('wizard')).toBe('member');
    expect(parseRole('')).toBe('member');
    expect(parseRole(null)).toBe('member');
    expect(parseRole(undefined)).toBe('member');
  });
});
