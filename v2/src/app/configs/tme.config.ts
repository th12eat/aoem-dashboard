import type { EventDashboardConfig } from '@shared/models/event-dashboard-config.model';

/**
 * The Mightiest Empire (TME) — a cross-server war in two phases: a six-day
 * Preparation week (five daily scoring stages) followed by an Invasion Sunday
 * on a shared battlefield. Unlike the land-war KvKs it has NO interactive zone
 * map — the battlefield is a fixed diamond (IC centre, four gates, four towers),
 * so this config carries its positions/rules as verbatim reference widgets
 * rather than the deriveMapView engine (mapGeometry is intentionally omitted).
 *
 * CONTENT POLICY (same as Stormlands/Desolate): reference prose + tables are
 * carried VERBATIM from dashboards/tme_command_center.html; only chrome lives in
 * i18n keys; live data (rosters, prep points, tiers, depth) binds to the
 * normalized EventData and is entered per-occurrence by an admin.
 *
 * Tabs mirror the 1.0 rendered set: Overview · Scouting · Battlefield.
 */
export const TME_CONFIG: EventDashboardConfig = {
  slug: 'tme',
  kvkTheme: 'tme',
  titleKey: 'tme.title',
  tagKey: 'tme.tag',
  subtitleKey: 'tme.subtitle',
  header: {
    backgroundAsset: 'assets/kvk-bg-tme.jpg',
    timezone: 'UTC+0',
    calendarStub: true,
    vsAfterIndex: 1,
    // 1.0 TME header: blue "Command Center" eyebrow over a light title.
    eyebrowKey: 'tme.header.eyebrow',
    // Dynamic ATTACKING/DEFENDING badge: the prep-tug leader attacks.
    attackDefense: {
      attackLabelKey: 'tme.header.attacking',
      defendLabelKey: 'tme.header.defending',
      attackGlyph: '⚔️',
      defendGlyph: '🛡️',
    },
    // Stage-aware countdown: cycles Prep → Invasion → Recovery labels. Dates are
    // the occurrence's own; these defaults mirror the committed static TME.
    // Day offsets from eventStart (= Matchmaking Sat). Matchmaking Sat+Sun
    // (0→2), Prep week Mon–Sat (2→8), Invasion Sun (8→9), 2-day recovery (9→11).
    stages: [
      { id: 'matchmaking', fromLabelKey: 'tme.stage.mmStart', toLabelKey: 'tme.stage.prepStart', liveLabelKey: 'tme.stage.mmLive', startDayOffset: 0, endDayOffset: 2 },
      { id: 'prep', fromLabelKey: 'tme.stage.prepStart', toLabelKey: 'tme.stage.invasionStarts', liveLabelKey: 'tme.stage.prepLive', startDayOffset: 2, endDayOffset: 8 },
      { id: 'invasion', fromLabelKey: 'tme.stage.invasionStarts', toLabelKey: 'tme.stage.recoveryStart', liveLabelKey: 'tme.stage.invasionLive', startDayOffset: 8, endDayOffset: 9 },
      { id: 'recovery', fromLabelKey: 'tme.stage.recoveryStart', toLabelKey: 'tme.stage.recoveryEnds', liveLabelKey: 'tme.stage.recoveryLive', startDayOffset: 9, endDayOffset: 11 },
    ],
    buttons: [
      { glyph: '📜', titleKey: 'tme.header.jumpDaily', jumpToTab: 'overview', jumpToAnchor: 'daily-plan' },
      { glyph: '❓', titleKey: 'tme.header.whatIs', help: true },
    ],
    help: {
      titleKey: 'tme.header.whatIs',
      body: 'The Mightiest Empire (TME) is a cross-server war between two kingdoms, run in two phases. Preparation (Mon–Sat): five daily scoring stages — Forging Gear, Enhancing Buildings, Enhancing Technologies, Unit Training, Power Boost. Each server earns points completing that day’s activities; out-score the enemy server day by day to win prep. Invasion (Sunday): the two servers fight on a shared battlefield — alliances teleport in and rally objectives. Each server’s top 3 alliances by prep points teleport in early (30 / 20 / 10 min before start) to seize position. Holding objectives scores the points that decide the war.',
    },
    badge: {
      labelKey: 'tme.header.invasion',
      liveLabelKey: 'tme.header.invasionLive',
      glyph: '⚔️',
      // Invasion is a single same-day window; model it as a wide daytime window
      // on the invasion date (the badge only gates by the start/end date range).
      windows: [{ startMin: 0, endMin: 1439 }],
      startDate: '2026-08-09',
      endDate: '2026-08-09',
      lockedBeforeKey: 'tme.header.invasionBefore',
      lockedAfterKey: 'tme.header.invasionAfter',
      jumpToTab: 'overview',
      jumpToAnchor: 'daily-plan',
    },
  },
  // The persistent bar above the tabs is TME's prep tug (current stage + total,
  // expandable) — not the kingdom-standings bar.
  persistentBar: 'prepTug',
  dataSource: { kind: 'supabase', typeSlug: 'tme' },
  tabs: [
    // ───────────────────────────── OVERVIEW ─────────────────────────────
    {
      id: 'overview',
      labelKey: 'tme.tabs.overview',
      widgets: [
        {
          kind: 'timeline',
          bind: 'meta',
          titleKey: 'tme.overview.timeline',
          options: {
            zones: [
              { id: 'mm', label: 'Matchmaking', bright: '#94a3b8', dark: '#3a4256' },
              { id: 'prep', label: 'Preparation', bright: '#3b82f6', dark: '#1e3355' },
              { id: 'inv', label: 'Invasion', bright: '#ef4444', dark: '#5a2626' },
            ],
            // eventStart = the first MATCHMAKING day (dayOffset 0). Matchmaking
            // runs Sat+Sun, so Stage 1 (Mon) = +2, … Invasion (Sun) = +8.
            stages: [
              { dayLabel: 'Sat & Sun', label: 'Matchmaking', zone: 'mm', dayOffset: 0 },
              { dayLabel: 'Mon', label: 'Stage 1 — Forging Gear', zone: 'prep', dayOffset: 2 },
              { dayLabel: 'Tue', label: 'Stage 2 — Enhancing Buildings', zone: 'prep', dayOffset: 3 },
              { dayLabel: 'Wed', label: 'Stage 3 — Enhancing Technologies', zone: 'prep', dayOffset: 4 },
              { dayLabel: 'Thu', label: 'Stage 4 — Unit Training', zone: 'prep', dayOffset: 5 },
              { dayLabel: 'Fri & Sat', label: 'Stage 5 — Power Boost', zone: 'prep', dayOffset: 6 },
              { dayLabel: 'Sun', label: 'Invasion', zone: 'inv', dayOffset: 8 },
            ],
          },
        },
        {
          // Stage-tabbed plan aligned to the timeline: pick a stage, see its
          // buff schedule + do-list + prep-ahead blurb. Defaults to today.
          // Binds the whole EventData (no `bind`) so the Invasion tab can also
          // render the Imperial City invasion-plan map (needs meta + plan).
          kind: 'stageTabs',
          titleKey: 'tme.overview.plan',
          anchor: 'daily-plan',
          options: {
            tabs: [
              {
                label: 'Matchmaking',
                title: 'Matchmaking — Prep Ahead',
                macro: 'Matchmaking',
                dayOffset: 0,
                blurb: 'No scoring yet — use today to prepare for Stage 1.',
                nextPrep: 'Farm Iron Meteorite and save Stamina for Stage 1.',
              },
              {
                label: 'Stage 1',
                title: 'Stage 1 — Forging Gear',
                macro: 'Preparation Week',
                dayOffset: 2,
                doList: [
                  'Craft gear — rare +10,000 · epic +30,000 · legendary +200,000 (per piece)',
                  'Defeat tribes, scaling by level: Lv.1-4 +4,000 → Lv.25-28 +20,800 → Lv.29-30 +24,000 (per kill)',
                ],
                nextPrep: 'Farm RSS & sign up for Chief Priest (Building) for Stage 2.',
              },
              {
                label: 'Stage 2',
                title: 'Stage 2 — Enhancing Buildings',
                macro: 'Preparation Week',
                dayOffset: 3,
                buff: 'King applies the Building King’s Rights buff from 04:00 UTC today.',
                doList: [
                  'Consume 1h of building speed-ups → +18,000',
                  'Increase building power by 1 → +30',
                  'Gather 100 resources (except armories) → +10',
                ],
                nextPrep: 'Sign up for Court Sage (Research) for Stage 3.',
              },
              {
                label: 'Stage 3',
                title: 'Stage 3 — Enhancing Technologies',
                macro: 'Preparation Week',
                dayOffset: 4,
                buff: 'King applies the Research King’s Rights buff from 04:00 UTC today.',
                doList: [
                  'Participate in Starfall Vein 1 time → +3,000,000',
                  'Consume 1h of research speed-ups → +18,000',
                  'Increase technology power (including Research, Facility, and Animal Research) by 1 → +60',
                ],
                nextPrep: 'Sign up for Tactical Master (Unit Training) for Stage 4.',
              },
              {
                label: 'Stage 4',
                title: 'Stage 4 — Unit Training',
                macro: 'Preparation Week',
                dayOffset: 5,
                buff: 'King applies the Unit Training King’s Rights buff from 04:00 UTC today.',
                doList: [
                  'Initiate 1 legendary merchant ship trade → +1,000,000',
                  'Train units — points scale by tier: Lv.1 +30, Lv.2 +50, Lv.3 +70, Lv.4 +100, Lv.5 +160, Lv.6 +280',
                ],
                nextPrep:
                  'Farm RSS and/or Iron Meteorite. Optionally sign up for Chief Priest, Court Sage, or Tactical Master for Stage 5.',
              },
              {
                label: 'Stage 5',
                title: 'Stage 5 — Power Boost',
                macro: 'Preparation Week',
                dayOffset: 6,
                buff: 'King applies the Gathering King’s Rights buff from 04:00 UTC today.',
                doList: [
                  'Catch-all day — most of the prior stages’ methods score again:',
                  'Initiate 1 legendary merchant ship trade → +1,000,000',
                  'Craft gear — rare +10,000 · epic +30,000 · legendary +200,000',
                  'Defeat tribes: Lv.1-4 +4,000 → Lv.29-30 +24,000 (per kill)',
                  'Gather 100 resources (except armories) → +10',
                  'Increase building power +1 → +30 · technology power (including Research, Facility, and Animal Research) +1 → +60',
                  'Train or promote units to increase power +1 → +30',
                ],
              },
              {
                label: 'Invasion',
                title: 'Invasion Day',
                macro: 'Invasion',
                dayOffset: 8,
                blurb:
                  'Prep is over — today is the battle. Teleport in at your alliance’s window, group up, and rally objectives. Each server’s top 3 alliances (by prep points) may enter early. The plan below shows each alliance’s teleport quarter, Rally / Tower / Siege managers, their march lines (siege dashed), and siege-hazard zones — our half is blue, theirs red (flips if we’re on defence).',
                // Render the Imperial City invasion-plan map under this tab.
                map: 'ic',
              },
            ],
          },
        },
        {
          // Merged us+enemy alliance rankings (sorted by prep points), colour-
          // coded with each alliance's projected teleport offset.
          kind: 'prepRankings',
          bind: 'prep',
          titleKey: 'tme.overview.rankings',
        },
      ],
    },

    // ───────────────────────────── SCOUTING ─────────────────────────────
    {
      id: 'research',
      labelKey: 'tme.tabs.research',
      widgets: [
        { kind: 'scoutingGrid', bind: 'research', titleKey: 'tme.research.alliances', options: { show: 'alliances', crossBorder: true } },
        { kind: 'scoutingGrid', bind: 'research', titleKey: 'tme.research.players', options: { show: 'players' } },
        { kind: 'tierTable', bind: 'serverTiers', titleKey: 'tme.research.tiers', halfWidth: true },
        { kind: 'depthTable', bind: 'serverDepth', titleKey: 'tme.research.depth', halfWidth: true, ownTitle: true },
      ],
    },

    // ─────────────────────────── PvE GUIDE ───────────────────────────
    // The 1:1 port of v1.0's last (Map) tab reference sections — Tower
    // Assignments, War Machines, IC Hold Rules — all rendered by the data-driven
    // icGuide widget (reads our alliances + the invasion plan's tower picks +
    // the resolved attack/defence side). The interactive battlefield map itself
    // lives in the Daily Plan's Invasion tab. Labelled "PvE Guide" to match the
    // sibling KvKs' tab-naming.
    {
      id: 'pve',
      labelKey: 'tme.tabs.pve',
      widgets: [{ kind: 'icGuide', card: false, anchor: 'tme-pve' }],
    },
  ],
};
