import type { EventDashboardConfig } from '@shared/models/event-dashboard-config.model';

/**
 * Behemoth Conquest — a two-server (1v1) cross-server war, sibling to TME. Two
 * servers each raise a Behemoth: a Beast-Taming phase (farm + donate Awaken
 * Runestones to grow yours) then an Attack-Defense phase (cross-server rallies
 * attack the enemy Behemoth while defending your own). Highest total score wins.
 *
 * Reuses the prep-war family widgets (prepTug for the score/purity races) and
 * the generic reference widgets (specTable/cardGrid/scheduleWindows). No
 * interactive node map — the battlefield is a fixed illustration, so mapGeometry
 * is omitted. Content carried VERBATIM from dashboards/behemoth_conquest.html.
 *
 * Tabs mirror 1.0: Overview · Scouting · Beast Taming · Attack-Defense.
 */
export const BEHEMOTH_CONFIG: EventDashboardConfig = {
  slug: 'behemoth',
  kvkTheme: 'behemoth',
  titleKey: 'behemoth.title',
  titleAccentKey: 'behemoth.titleAccent',
  tagKey: 'behemoth.tag',
  subtitleKey: 'behemoth.subtitle',
  header: {
    backgroundAsset: 'assets/kvk-bg-behemoth.jpg',
    timezone: 'UTC+0',
    calendarStub: true,
    vsAfterIndex: 1,
    eyebrowKey: 'behemoth.header.eyebrow',
    buttons: [
      { glyph: '📜', titleKey: 'behemoth.header.jumpObjectives', jumpToTab: 'overview', jumpToAnchor: 'daily-objectives' },
      { glyph: '❓', titleKey: 'behemoth.header.whatIs', help: true },
    ],
    help: {
      titleKey: 'behemoth.header.whatIs',
      image: 'assets/behemoth/behemoth_cultivation_overview.jpg',
      // v1.0-style: spaced paragraphs with bolded keywords (trusted config HTML).
      body: 'Two servers each raise a Behemoth, cultivating it during Beast Taming, then attacking the enemy’s while defending their own. Highest total score wins.',
      paragraphs: [
        'Two servers each raise a <strong>Behemoth</strong>. During <strong>Beast Taming</strong> you farm <em>Awaken Runestones</em> (Trial of Scion + Cultivation) and donate them to grow yours from Juvenile → Adult — donations also give <strong>10 personal points each</strong>.',
        'Then in <strong>Attack-Defense</strong>, cross-server rallies attack the enemy Behemoth while defending your own. <strong>Highest total score wins.</strong> Milestones (stacks, the kill) dwarf chip damage — be online for the invasion windows.',
      ],
    },
    // Staged countdown (day offsets from eventStart): Matchmaking → Beast Taming
    // → Attack-Defense → recovery. 6-day event + 2-day recovery.
    stages: [
      { id: 'matchmaking', fromLabelKey: 'behemoth.stage.mmStart', toLabelKey: 'behemoth.stage.tamingStart', liveLabelKey: 'behemoth.stage.mmLive', startDayOffset: 0, endDayOffset: 1 },
      { id: 'taming', fromLabelKey: 'behemoth.stage.tamingStart', toLabelKey: 'behemoth.stage.atkDefStart', liveLabelKey: 'behemoth.stage.tamingLive', startDayOffset: 1, endDayOffset: 4 },
      { id: 'atkdef', fromLabelKey: 'behemoth.stage.atkDefStart', toLabelKey: 'behemoth.stage.recoveryStart', liveLabelKey: 'behemoth.stage.atkDefLive', startDayOffset: 4, endDayOffset: 6, endsAtInvasion: true },
      { id: 'recovery', fromLabelKey: 'behemoth.stage.recoveryStart', toLabelKey: 'behemoth.stage.ends', liveLabelKey: 'behemoth.stage.recoveryLive', startDayOffset: 6, endDayOffset: 8, liveDotColor: '#22c55e' },
    ],
    // Trial of Scion — four fixed 30-min windows during Beast Taming (Days 2–4).
    badge: {
      labelKey: 'behemoth.header.scion',
      liveLabelKey: 'behemoth.header.scionLive',
      glyph: '🦄',
      windows: [
        { startMin: 60, endMin: 90 },
        { startMin: 420, endMin: 450 },
        { startMin: 780, endMin: 810 },
        { startMin: 1140, endMin: 1170 },
      ],
      // Trial runs Days 2–4 (offsets 1–3 from eventStart). Day offsets resolve
      // per-occurrence; the fixed dates remain a fallback for older rows.
      startDayOffset: 1,
      endDayOffset: 3,
      startDate: '2026-10-27',
      endDate: '2026-10-29',
      lockedBeforeKey: 'behemoth.header.scionBefore',
      lockedAfterKey: 'behemoth.header.scionAfter',
      jumpToTab: 'overview',
      jumpToAnchor: 'scion-schedule',
      // Once the last Trial window (Day 4, 19:00) closes, the badge becomes an
      // "Invasion" button linking to the Attack-Defense tab (Beast Taming done).
      afterLabelKey: 'behemoth.header.invasion',
      afterGlyph: '⚔️',
      afterJumpToTab: 'atkdef',
    },
  },
  // Persistent bar: the Behemoth Points score race (single us-vs-opponent bar;
  // NOT prepTug — Behemoth has one scoring race, so no redundant stage+Total).
  persistentBar: 'behemothScore',
  dataSource: { kind: 'supabase', typeSlug: 'behemoth' },
  tabs: [
    // ───────────────────────────── OVERVIEW ─────────────────────────────
    {
      id: 'overview',
      labelKey: 'behemoth.tabs.overview',
      widgets: [
        // (Removed the 'Big Picture' callouts — its text duplicates the header's
        // ❓ help popup, which now carries the same prose + the overview image.)
        {
          kind: 'timeline',
          bind: 'meta',
          titleKey: 'behemoth.overview.timeline',
          options: {
            zones: [
              { id: 'mm', label: 'Matchmaking', bright: '#94a3b8', dark: '#3a4256' },
              { id: 'tame', label: 'Beast Taming', bright: '#8a2d54', dark: '#4a1f30' },
              { id: 'atk', label: 'Attack-Defense', bright: '#2dd4bf', dark: '#134e4a' },
            ],
            // One node PER DAY (like v1.0's stageline), grouped by zone band:
            // Day 1 Matchmaking · Days 2–4 Beast Taming · Days 5–6 Attack-Defense.
            // eventStart = the Matchmaking day (dayOffset 0).
            stages: [
              { dayLabel: 'Day 1', label: 'Matchmaking', zone: 'mm', dayOffset: 0 },
              { dayLabel: 'Day 2', label: 'Beast Taming', zone: 'tame', dayOffset: 1 },
              { dayLabel: 'Day 3', label: 'Cultivation', zone: 'tame', dayOffset: 2 },
              { dayLabel: 'Day 4', label: 'Final Taming', zone: 'tame', dayOffset: 3 },
              { dayLabel: 'Day 5', label: 'Attack Phase', zone: 'atk', dayOffset: 4 },
              { dayLabel: 'Day 6', label: 'Defense Phase', zone: 'atk', dayOffset: 5 },
            ],
          },
        },
        {
          // Current Behemoth — stage (editor) + HP/siege derived from blessings,
          // static 3× Undying, us/them toggle (1:1 with v1.0).
          kind: 'behemothCurrent',
          titleKey: 'behemoth.overview.current',
        },
        {
          kind: 'specTable',
          titleKey: 'behemoth.overview.objectives',
          anchor: 'daily-objectives',
          options: {
            intro: 'Resets 00:00 UTC daily. Track your own progress toward each Awaken Runestone cap.',
            columns: [{ header: 'Source' }, { header: 'Daily cap', align: 'right', color: '#c47d9a' }, { header: 'When' }],
            rows: [
              ['Scion damage', '400', 'Days 2–4'],
              ['Scion eliminations (nearby)', '250', 'Days 2–4'],
              ['Cultivation Exploration', '162', '9×18 · Days 2–4'],
              ['Rally vs Tribes', '100', 'Days 2 & 4'],
              ['Alliance Rally vs Tribes', '200', 'Days 2 & 4'],
            ],
            footnote: 'Damage and eliminations are capped and mailed separately. Maxing everything across the 3 days = 3,036 runestones.',
          },
        },
        {
          kind: 'scheduleWindows',
          // Bound to meta so the active window resolves from THIS occurrence's
          // eventStart (via the day offsets below), not a hardcoded calendar.
          bind: 'meta',
          titleKey: 'behemoth.overview.scionSchedule',
          anchor: 'scion-schedule',
          options: {
            intro:
              'Four fixed 30-min windows daily (UTC+0). Blue = on our server, red = on the enemy server. Cross-border tiles open during our windows — zeroing risk. Runs during Beast Taming (Days 2–4).',
            // `side` tags each window ours/them; the widget renders the server-#
            // chip + the blue/red cell colour from this occurrence's kingdoms.
            windows: [
              { label: '01:00 – 01:30 UTC', side: 'us', startMin: 60, endMin: 90 },
              { label: '07:00 – 07:30 UTC', side: 'them', startMin: 420, endMin: 450 },
              { label: '13:00 – 13:30 UTC', side: 'us', startMin: 780, endMin: 810 },
              { label: '19:00 – 19:30 UTC', side: 'them', startMin: 1140, endMin: 1170 },
            ],
            footnote: 'Trial of Scion — tap the "Behemoth Scion" Elite, then Attack/Teleport. Farm Scions for runestones & eliminations.',
            // Days 2–4 (offsets 1–3 from eventStart); fixed dates are a fallback.
            startDayOffset: 1,
            endDayOffset: 3,
            startDate: '2026-10-27',
            endDate: '2026-10-29',
            lockGlyph: '🦄',
            lockedBefore:
              'Trial of Scion hasn’t started yet — it opens on Day 2 (Beast Taming). Daily windows (UTC+0): 01:00 & 13:00 on #008 (ours), 07:00 & 19:00 on the enemy server — each 30 minutes, Days 2–4.',
            lockedAfter: 'The Trial of Scion stage is over (ran Days 2–4).',
          },
        },
      ],
    },

    // ───────────────────────────── SCOUTING ─────────────────────────────
    {
      id: 'research',
      labelKey: 'behemoth.tabs.research',
      widgets: [
        { kind: 'scoutingGrid', bind: 'research', titleKey: 'behemoth.research.alliances', options: { show: 'alliances' } },
        { kind: 'scoutingGrid', bind: 'research', titleKey: 'behemoth.research.players', options: { show: 'players' } },
        { kind: 'tierTable', bind: 'serverTiers', titleKey: 'behemoth.research.tiers', halfWidth: true },
        { kind: 'depthTable', bind: 'serverDepth', titleKey: 'behemoth.research.depth', halfWidth: true, ownTitle: true },
      ],
    },

    // ─────────────────────────── BEAST TAMING ───────────────────────────
    {
      id: 'taming',
      labelKey: 'behemoth.tabs.taming',
      widgets: [
        // (Removed the 'Goal' callouts — redundant; the purity race + blessings
        // table below carry the Beast Taming story.)
        {
          // Bloodline Purity race (us vs opponent runestones donated) — the
          // live per-occurrence tug, mirroring v1.0's Beast Taming purity bar.
          kind: 'purityTug',
          bind: 'purity',
          titleKey: 'behemoth.taming.purity',
          // Labels for the zero-state (before any donations are entered).
          options: { ourLabel: 'Era #008', oppLabel: 'Opponent' },
        },
        {
          // Data-driven blessings table: each Tier I/II cell lights owned
          // (blue us / red them), open (gold pulse = next unlock), or locked
          // (grey) per side — a 1:1 port of v1.0's grid. Binds the whole doc so
          // it can label columns #008 / the live opponent # from meta.kingdoms.
          kind: 'behemothBlessings',
          titleKey: 'behemoth.taming.blessings',
        },
        {
          kind: 'cardGrid',
          titleKey: 'behemoth.taming.doEachDay',
          options: {
            columns: 2,
            cards: [
              { title: 'Trial of Scion', color: '#c47d9a', image: 'assets/behemoth/trial_of_scion.jpg', desc: 'Farm Scions in the 30-min window for runestones & eliminations.' },
              { title: 'Cultivation Exploration', color: '#c47d9a', image: 'assets/behemoth/behemoth_cultivation_exploration.jpg', desc: '3 open at each of 04:00 / 12:00 / 20:00, 18 runestones each.' },
              { title: 'Rally vs Tribes', color: '#c47d9a', desc: 'Join every called rally. Days 2 & 4 only.' },
              { title: 'Donate as you go', color: '#c47d9a', desc: "Don't hoard — donating tips Bloodline Purity our way and earns 10 personal points per runestone." },
            ],
          },
        },
      ],
    },

    // ───────────────────────── ATTACK-DEFENSE ───────────────────────────
    {
      id: 'atkdef',
      labelKey: 'behemoth.tabs.atkdef',
      widgets: [
        {
          kind: 'bulletList',
          titleKey: 'behemoth.atkdef.whatHappens',
          options: {
            items: [
              { text: 'Our server admin locks the invasion time & location by Day 3, 12:00 UTC.' },
              { lead: 'Each Behemoth invades the other server', text: 'at the locked time & location. Each invasion lasts 90 minutes.' },
              { lead: 'Unlimited range, ignores shields', text: '— the invading Behemoth wrecks citadels and alliance buildings; bubbling won’t protect your city.' },
              { lead: 'Be online for the window', text: '— this is where the bulk of the score (and personal points) is won.' },
            ],
          },
        },
        {
          // Battlefield map — v1.0's two-server invasion diagram with the
          // #008/#077 toggle. Invading Behemoth HP derives from blessings;
          // coord/date/time from atkDef; spawn screenshots are live-only.
          kind: 'behemothBattlefield',
          titleKey: 'behemoth.atkdef.battlefield',
          options: { ourTag: '#008', oppTag: '#077' },
        },
        {
          kind: 'bulletList',
          titleKey: 'behemoth.atkdef.attacking',
          options: {
            items: [
              { lead: 'Only rallies damage it', text: '(1,000/sec each — per rally, not per march). More separate rallies = more damage; keep as many on it as possible.' },
              { lead: 'Hold rallies long', text: '— after 5 min, damage ramps +500 every 15s. Don’t let them disband.' },
              { lead: 'Relocate to the enemy server', text: 'to join the offense.' },
            ],
          },
        },
        {
          kind: 'bulletList',
          titleKey: 'behemoth.atkdef.stunCycle',
          options: {
            items: [
              { lead: 'At 0 HP', text: 'it burns 1 Undying Force stack, disbands all rallies, dazes for 30s (can’t attack), then revives full. Dies only when all stacks are gone.' },
              { lead: '3 stacks → ~4 zeroes to kill.', text: 'Coordinate fresh waves to re-zero the moment it revives.' },
              { lead: 'Defenders:', text: 'zeroing theirs scatters their rallies and stops their scoring.' },
            ],
          },
        },
        {
          kind: 'specTable',
          titleKey: 'behemoth.atkdef.scoring',
          options: {
            columns: [{ header: 'Action' }, { header: 'Points', align: 'right', color: '#2dd4bf' }],
            rows: [
              ['Our Behemoth: per 1K durability dmg to a citadel', '300,000'],
              ['Per 100 dmg to the enemy Behemoth', '80,000'],
              ['Deplete one enemy Undying Force stack', '1,000,000,000'],
              ['Completely defeat an enemy Behemoth', '5,000,000,000'],
              ["Invasion end: per 1K of our Behemoth's remaining HP", '2,000,000'],
            ],
            footnote:
              'Milestones dwarf chip damage: a stack (1B) and the kill (5B) are the big swings. Keeping ours alive pays 2M per 1K HP left — defense matters as much as offense.',
          },
        },
        {
          // Score projector — blessing-aware invasion calculator (us/them HP +
          // time sliders → projected points). Max HP/siege read each side's
          // owned Bloodline Blessings via beheStats. Self-contained (whole doc).
          kind: 'behemothCalc',
          titleKey: 'behemoth.atkdef.projector',
          options: { ourLabel: 'Era #008', oppLabel: 'Opponent' },
        },
      ],
    },
  ],
};
