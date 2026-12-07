import { describe, it, expect } from 'vitest';
import { GuildConfigSchema, type GuildConfig } from '@core/catherine/catherine.schema';
import { toDraft, fromDraft } from './guild-config-editor.component';

/**
 * A config loaded → draft → assembled → validated must come back identical, so
 * an edit of one field never silently drops the nested legion/rotation/stage-msg
 * structures. Snowflake ids must survive as strings.
 */
describe('guild-config editor draft ⇄ config round-trip', () => {
  function roundTrip(cfg: GuildConfig): GuildConfig {
    const parsed = GuildConfigSchema.parse(cfg);
    return GuildConfigSchema.parse(fromDraft(toDraft(parsed), parsed));
  }

  it('round-trips a full config including nested legion + rotation + stage msgs', () => {
    const cfg: GuildConfig = GuildConfigSchema.parse({
      server_member_role_id: '111111111111111111',
      board_channel_id: '222222222222222222',
      board_message_id: '333333333333333333',
      kvk_default_url: 'https://example.com',
      alliances: {
        WC1: { r4_role_id: '444444444444444444', member_role_id: '555555555555555555' },
      },
      legion: {
        slots: { lead: '666666666666666666' },
        seed: { anchor: '2026-01-05', event: 'kvk1' },
        roster: { WC1: { d1: ['alice', 'bob'], d2: ['carol'] } },
      },
      tmg: { anchor: '2026-01-05' },
      rotation: { anchors: { main: { date: '2026-01-05', idx: 2 } } },
      city_clash_targets: { round1: [['a', 'b'], ['c', 'd']] },
      wc_vanguard: { lead: 'WC1' },
      kvk_stage_msgs: { s1: ['777777777777777777', ['888888888888888888', '999999999999999999']] },
    });
    expect(roundTrip(cfg)).toEqual(cfg);
  });

  it('keeps snowflake ids as strings', () => {
    const cfg = GuildConfigSchema.parse({ board_channel_id: '123456789012345678' });
    const back = roundTrip(cfg);
    expect(back.board_channel_id).toBe('123456789012345678');
    expect(typeof back.board_channel_id).toBe('string');
  });

  it('preserves unmanaged passthrough keys (e.g. _migrations)', () => {
    const cfg = GuildConfigSchema.parse({
      board_channel_id: '1',
      _migrations: { python_import: true },
    });
    const back = fromDraft(toDraft(cfg), cfg);
    expect(back._migrations).toEqual({ python_import: true });
  });

  it('produces an empty object for a blank config', () => {
    const back = fromDraft(toDraft({}), {});
    expect(back).toEqual({});
  });
});
