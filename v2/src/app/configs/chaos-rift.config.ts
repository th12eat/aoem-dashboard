import type { EventDashboardConfig } from '@shared/models/event-dashboard-config.model';

/**
 * Chaos Rift — a 1v1v1 (THREE-kingdom) land war on a triangular "Rift Battlefield".
 * This is a LIVE STUB: scaffolded from the official reveal video while the event
 * is still being learned in-game (see docs/chaos-rift-research/). It registers +
 * routes a working dashboard with the header, banner, staged countdown, the
 * battlefield-open badge, a "what is this" help panel, and two content tabs built
 * from confirmed facts. Map geometry, scouting, live scoreboards, and the PvE
 * guide are intentionally deferred until the mechanics are nailed down — add them
 * the same way the other KvKs do (new tabs/widgets + map config), no new code.
 *
 * Accent: GREEN (kvkTheme 'chaosrift' → _kvk-tokens.scss).
 *
 * CONFIRMED (from video qbXfgAhEFZc, captions burned in):
 *  • 3 kingdoms, triangular map, each starts in a corner.
 *  • Round = 5 days; first 2 days are the Preview phase.
 *  • Rift Battlefield opens daily at 02:00 / 12:00 / 20:00 UTC, 3h each session.
 *  • Up to 2 troops; enter/leave anytime; no unit loss (revive at spawn after 15s).
 *  • Up to 600,000 Merits per event. Currencies: Merits, Chaos Echoes, points.
 *  • Spacetime Sync: heroes → 5★ / Lv.160 (except King Arthur); units ≥ Lv.VIII.
 */
export const CHAOS_RIFT_CONFIG: EventDashboardConfig = {
  slug: 'chaos-rift',
  kvkTheme: 'chaosrift',
  titleKey: 'chaosrift.title',
  subtitleKey: 'chaosrift.subtitle',
  header: {
    backgroundAsset: 'assets/kvk-bg-chaosrift.jpg',
    timezone: 'UTC+0',
    fightTimeLabelKey: 'chaosrift.header.sessions',
    fightTime: '02:00 / 12:00 / 20:00 UTC',
    calendarStub: true,
    vsAfterIndex: 1,
    // 5-day round: 2-day Preview → 3-day Contest. Day offsets resolve per
    // occurrence from the DB eventStart (no hardcoded dates), like the others.
    stages: [
      {
        id: 'preview',
        fromLabelKey: 'chaosrift.stage.previewStart',
        toLabelKey: 'chaosrift.stage.contestStart',
        liveLabelKey: 'chaosrift.stage.previewLive',
        startDayOffset: 0,
        endDayOffset: 2,
      },
      {
        id: 'contest',
        fromLabelKey: 'chaosrift.stage.contestStart',
        toLabelKey: 'chaosrift.stage.ends',
        liveLabelKey: 'chaosrift.stage.contestLive',
        startDayOffset: 2,
        endDayOffset: 5,
      },
    ],
    buttons: [
      {
        glyph: '📜',
        titleKey: 'chaosrift.header.jumpObjectives',
        jumpToTab: 'overview',
        jumpToAnchor: 'daily-objectives',
      },
      { glyph: '❓', titleKey: 'chaosrift.header.whatIs', help: true },
    ],
    help: {
      titleKey: 'chaosrift.header.whatIs',
      image: 'assets/kvk-bg-chaosrift.jpg',
      // `paragraphs` (below) takes precedence; `body` is the required fallback.
      body: 'Chaos Rift is a 1v1v1 three-kingdom land war on a triangular Rift Battlefield.',
      paragraphs: [
        'Chaos Rift is a <strong>1v1v1 three-kingdom</strong> land war fought on a <strong>triangular Rift Battlefield</strong> — three servers each start from one corner and clash toward the center. As empires and eras collide, the fabric of spacetime tears open: foes from the past, contested buildings, and lost Relics appear at random, while Resonance across spacetime grants powerful support.',
        'A round lasts <strong>5 days</strong>; the first <strong>2 days are the Preview phase</strong>. During the Contest Stage the battlefield opens <strong>daily at 02:00, 12:00 and 20:00 UTC</strong>, each session lasting <strong>3 hours</strong>. Governors can control <strong>2 troops</strong> and enter or leave at any time.',
        '<strong>No units are lost</strong> — defeated troops revive at their Faction Spawn Point after 15s, so you can fight to the fullest. Earn up to <strong>600,000 Merits</strong> per event, plus <strong>Chaos Echoes</strong> (spend to strengthen Resonance for extra buffs) and personal points from gathering Alchemy Pools, picking up Stellar Gifts, defeating Faction Monsters, and fighting rival Governors.',
        '<strong>Spacetime Sync Buffs</strong> normalize power for everyone: all owned heroes are synced to 5★ and Lv.160 (except King Arthur), and every unit type is at least Lv.VIII. Configure your two troops before entering.',
      ],
    },
    // The Rift Battlefield is "live" during the three daily 3-hour windows, and
    // only during the Contest Stage (Day 3–5 → offsets 2..5). 02:00=120min,
    // 12:00=720min, 20:00=1200min; +180min each.
    badge: {
      labelKey: 'chaosrift.header.battlefield',
      liveLabelKey: 'chaosrift.header.battlefieldLive',
      glyph: '🌀',
      windows: [
        { startMin: 120, endMin: 300 },
        { startMin: 720, endMin: 900 },
        { startMin: 1200, endMin: 1380 },
      ],
      startDate: '',
      endDate: '',
      startDayOffset: 2,
      endDayOffset: 5,
      lockedBeforeKey: 'chaosrift.header.battlefieldBefore',
      lockedAfterKey: 'chaosrift.header.battlefieldAfter',
      jumpToTab: 'overview',
      jumpToAnchor: 'session-schedule',
    },
  },
  // No mapGeometry yet — the triangular node layout is still being mapped.
  // No live kingdom scoreboard data yet either, so hide the persistent bar.
  persistentBar: 'none',
  dataSource: { kind: 'supabase', typeSlug: 'chaos-rift' },
  tabs: [
    // ───────────────────────────── OVERVIEW ─────────────────────────────
    {
      id: 'overview',
      labelKey: 'chaosrift.tabs.overview',
      widgets: [
        {
          kind: 'richText',
          titleKey: 'chaosrift.header.whatIs',
          options: { paragraphKeys: ['chaosrift.overview.intro'] },
        },
        {
          kind: 'specTable',
          titleKey: 'chaosrift.tabs.overview',
          anchor: 'daily-objectives',
          options: {
            intro:
              'The Rift Battlefield opens three times a day during the Contest Stage. No troop loss — contest freely. (Provisional — confirm in-client.)',
            columns: [{ header: 'What' }, { header: 'Detail', align: 'right', color: '#2fd27a' }, { header: 'Notes' }],
            rows: [
              ['Format', '1v1v1', 'Three kingdoms, triangular map, each starts in a corner.'],
              ['Round length', '5 days', 'First 2 days are the Preview phase; Contest follows.'],
              ['Troops', '2 marches', 'Enter or leave the battlefield at any time.'],
              ['Respawn', '15 s', 'No units lost — defeated troops revive at your Faction Spawn Point.'],
              ['Merit cap', '600,000', 'Max Merits earnable per event from battles.'],
              ['Stellar Gift', '1.08K + 2.16K', 'Each pickup: 1.08K Chaos Echoes + 2.16K personal points.'],
              [
                'Random spawns',
                'every 10 min',
                'Desert Guardians, Wonder Outposts, and Relics appear at random spots.',
              ],
              ['Gathering Target', 'every 5 min', 'A random target appears at each Gathering Point.'],
            ],
          },
        },
        {
          kind: 'scheduleWindows',
          titleKey: 'chaosrift.header.sessions',
          anchor: 'session-schedule',
          options: {
            intro:
              'During the Contest Stage the Rift Battlefield opens three times daily (all times UTC), each session 3 hours long.',
            windows: [
              { label: '02:00 – 05:00 UTC', startMin: 120, endMin: 300 },
              { label: '12:00 – 15:00 UTC', startMin: 720, endMin: 900 },
              { label: '20:00 – 23:00 UTC', startMin: 1200, endMin: 1380 },
            ],
            footnote:
              'Provisional — times transcribed from the official reveal; confirm in-client once the event is live.',
            lockGlyph: '🌀',
            lockedBefore: 'The Rift Battlefield opens during the Contest Stage (Day 3 of the 5-day round).',
            lockedAfter: 'The Contest Stage is complete — the Rift Battlefield has closed.',
          },
        },
      ],
    },

    // ───────────────────────────── POINTS & REWARDS ─────────────────────────────
    {
      id: 'points',
      labelKey: 'chaosrift.tabs.points',
      widgets: [
        {
          kind: 'richText',
          titleKey: 'chaosrift.tabs.points',
          options: { paragraphKeys: ['chaosrift.points.intro'] },
        },
        {
          kind: 'specTable',
          titleKey: 'chaosrift.tabs.points',
          options: {
            columns: [
              { header: 'Source' },
              { header: 'Reward', align: 'right', color: '#2fd27a' },
              { header: 'Notes' },
            ],
            rows: [
              ['Stellar Gift pickup', '1.08K echoes + 2.16K pts', 'Spawns on the battlefield; grab them on the move.'],
              ['Faction Monsters', 'echoes + points', 'Defeat the roaming monsters (red routes on the map).'],
              ['Alchemy Pools', 'echoes + points', 'Gather in-battlefield resource.'],
              ['PvP eliminations', 'merits + points', 'Fight rival kingdoms — no troop loss this event.'],
              ['Merits (total cap)', '600,000', 'Maximum from battles over the whole event.'],
            ],
          },
        },
      ],
    },
  ],
};
