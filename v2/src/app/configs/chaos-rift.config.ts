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
  // No mapGeometry yet — the triangular node layout isn't fully mapped, so the
  // Battlefield tab shows the static cropped Map Details image instead of the
  // interactive map. No live kingdom scoreboard data yet, so hide the bar.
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
              ['Format', '1v1v1', 'Three Kingdoms, triangular map, each starts in a corner.'],
              ['Round length', '5 days', '2-day Preview (buildup) + 3-day Contest Stage.'],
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

    // ───────────────────────────── BATTLEFIELD (map + contest objectives) ─────
    {
      id: 'map',
      labelKey: 'chaosrift.tabs.battlefield',
      widgets: [
        {
          kind: 'richText',
          titleKey: 'chaosrift.map.battlefield',
          options: {
            paragraphKeys: ['chaosrift.map.intro'],
            image: 'assets/chaos-rift-map.jpg',
            imageAlt: 'Rift Battlefield — triangular 3-kingdom map, each Kingdom starts in a corner',
          },
        },
        {
          kind: 'specTable',
          titleKey: 'chaosrift.map.elements',
          options: {
            intro: 'Map elements (from the in-game Map Details).',
            columns: [{ header: 'Element' }, { header: 'What it is' }],
            rows: [
              ['Faction Spawn Point', "Your Kingdom's entry; troops revive here 15s after defeat."],
              ['Intruder Spawn Point', 'Along the three edges — where invading Governors respawn.'],
              ['Contest Point', 'Hosts a timed Faction-Monster contest (see below).'],
              ['Gathering Point', 'A random Gathering Target appears every 5 min.'],
              ['Faction Monsters', 'Roaming contest objectives (red routes on the map).'],
            ],
          },
        },
        {
          kind: 'specTable',
          titleKey: 'chaosrift.contest.objectives',
          anchor: 'contest-objectives',
          options: {
            intro:
              'Every 10 minutes, 4 contest objectives (Faction Monsters, ~450M units) appear. Joining a contest tickles points/echo per second; WINNING (defeat it before the respawn countdown) grants the lump reward. Fail to defeat it in time and the contest is lost.',
            columns: [
              { header: 'Objective' },
              { header: 'Join (per sec)', align: 'right', color: '#2fd27a' },
              { header: 'Win reward', align: 'right', color: '#2fd27a' },
            ],
            rows: [
              ['Sandstorm Priest', '+30 pts / +15 echo', '10K kingdom · 10K pts · 6K echo'],
              ['Redland Rioter', '+30 pts / +15 echo', '10K kingdom · 12K pts · 6K echo'],
              ['Roaming Knight', '+30 pts / +15 echo', '10K kingdom · (pts) · (echo)'],
              ['Desert Guardian', 'participate nearby', '~150 echo (stand near the Contest Point to count)'],
              ['Storm Wolf (gather)', '—', '+750 pts · +375 echo (200K archers)'],
            ],
            footnote:
              'A random Contest Target appears at each Contest Point every 10 min. Governors near a Desert Guardian count as participants and earn Chaos Echo.',
          },
        },
      ],
    },

    // ───────────────────────────── SESSIONS (3 days × 3) + our totals ─────────
    // No scouting for CR — this event is light on intel. We track our OWN
    // Kingdom/Alliance points + the 3×3 battlefield sessions instead.
    {
      id: 'sessions',
      labelKey: 'chaosrift.tabs.sessions',
      widgets: [
        {
          kind: 'chaosRiftSessions',
          bind: 'chaosRift',
          titleKey: 'chaosrift.sessions.title',
          options: { intro: 'chaosrift.sessions.intro' },
        },
      ],
    },

    // ───────────────────────────── RESONANCE (upgrades) ─────────────────────────
    {
      id: 'resonance',
      labelKey: 'chaosrift.tabs.resonance',
      widgets: [
        {
          kind: 'richText',
          titleKey: 'chaosrift.resonance.title',
          options: { paragraphKeys: ['chaosrift.resonance.intro'] },
        },
        {
          kind: 'specTable',
          titleKey: 'chaosrift.resonance.title',
          options: {
            intro:
              'Resonance nodes (named stars) — strengthen with Chaos Echoes for event-wide attribute boosts. Values show current → max. Prioritise the biggest Attack/Defense gains.',
            columns: [
              { header: 'Node' },
              { header: 'Boost (→ max)', color: '#2fd27a' },
              { header: 'Strength' },
              { header: 'Echo cost', align: 'right' },
            ],
            rows: [
              ['Sirius', 'Attack +8→20% · Defense +8→20%', '0/4', '1,600'],
              ['Dubhe', 'Attack +5→13% · Defense +5→13%', '0/5', '5,000'],
              ['Aldebaran', 'Defense +12→30% · Damage +0→0.8%', '0/5', '4,800'],
              ['Arcturus', 'Health +6→15% · Might Dmg +0→2%', '0/5', '4,800'],
              ['Altair', 'Health +4→10% · Damage +0→0.8%', '0/4', '1,600'],
            ],
            footnote:
              'Attribute Overview tops out around +25% Attack/Defense/Health across all nodes. Node names/costs transcribed from in-game; confirm as you upgrade.',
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
              [
                'Contest objective (win)',
                '10K kingdom + 10–12K pts + 6K echo',
                'Defeat the Faction Monster before its countdown.',
              ],
              ['Contest objective (join)', '+30 pts/s + 15 echo/s', 'While contesting, even before the win.'],
              ['Stellar Gift pickup', '1.08K echoes + 2.16K pts', 'Spawns on the battlefield; grab them on the move.'],
              ['Storm Wolf (gather)', '+750 pts + 375 echo', 'Smaller gather mob (200K archers).'],
              ['Alchemy Pools', 'echoes + points', 'Gather in-battlefield resource.'],
              ['Relic Contest', 'points', 'Participate in / escort the Relic.'],
              ['PvP eliminations', 'merits + points', 'Fight rival Kingdoms — no troop loss this event.'],
              ['Merits (total cap)', '600,000', 'Maximum from battles over the whole event.'],
            ],
          },
        },
        {
          kind: 'specTable',
          titleKey: 'chaosrift.achievements.title',
          anchor: 'chaos-quests',
          options: {
            intro:
              'Chaos Quests (Event Center → Chaos Rift) — Personal + Kingdom tiers. Point milestones that reward Chaos Echoes + items. A sampling:',
            columns: [{ header: 'Quest' }, { header: 'Do' }, { header: 'Target', align: 'right', color: '#2fd27a' }],
            rows: [
              ['Essence of Dew II / III', 'Earn personal pts gathering Alchemy Pools', '4K / 8K'],
              ['Rising Fortune III', 'Earn personal pts picking up Stellar Gifts', '8K'],
              ['Against Storms I', 'Earn personal pts defeating the Storm Wolf', '750'],
              ['Oath of the Relic I / II', 'Earn personal pts in the Relic Contest', '6K / 15K'],
              ['Domination III / IV', 'Total personal points earned', '180K / 360K'],
              ['Stand Together I–III', 'Invite friends from other kingdoms to assist', '1 / 2 / 3'],
            ],
            footnote:
              'Achievements remain part of this KvK. Targets transcribed from in-game; confirm in the Event Center.',
          },
        },
      ],
    },
  ],
};
