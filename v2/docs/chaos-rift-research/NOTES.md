# Chaos Rift — research notes (WIP)

Source: official AoEM video `qbXfgAhEFZc` (captions burned in; transcribed from frames).
Reference frames saved alongside this file. User is learning the event live, so this
is provisional — confirm against in-game before shipping.

## One-liner
Chaos Rift is a **1v1v1 (3-kingdom)** land-war KvK on a **triangular map**, each kingdom
starting from one corner. Theme: spacetime rifts / "Chaos". **Accent color: GREEN.**

## Cadence / phases (CONFIRMED by user 2026-12-21)
- **Starts on a Wednesday**, runs **5 days** total.
- **First 2 days = Prep/Preview stage** (Wed–Thu).
- **Last 3 days = Contest/fighting stage** (Fri–Sun): the **Rift Battlefield opens
  daily at 02:00, 12:00, and 20:00 UTC**, each session lasts **3 hours** (3×/day).
- Three Kingdoms clash on the same battlefield. Governors can control **2 troops** and
  enter or leave at any time.
- Config day-offsets: preview 0→2, contest 2→5 (matches). Wednesday start is NOT
  hardcoded — resolves from the occurrence's eventStart.

## Rewards / economy
- Each event, Governors can earn up to **600,000 Merits** from battles (no unit loss —
  troops revive at spawn after 15s).
- Spend **Chaos Echoes** to strengthen Resonance and gain additional buffs.
- Draw on "the chaos of spacetime" for combat power beyond your current era.

## Spacetime Sync Buffs (power normalization — like other KvKs)
1. Advancement level of all owned heroes (**except King Arthur**) is synced to ✦✦✦✦✦ (5-star).
2. Level of all owned heroes is synced to **Lv.160**.
3. Unit Level of all unit types is at least **VIII (8)**.
- Before entering, you must **configure two troops**.

## Map: "Rift Battlefield" (triangular, 3 corners)
- Triangular map; **each of the three kingdoms starts from one corner**.
- Troops enter via their **Faction Spawn Point**; defeated troops revive at the Spawn Point after **15s**.
- An **escort is complete once the Relic is delivered to the designated Invaders' Spawn Point**
  (note: wording varies by panel — "the Governor's own Faction Spawn Point" vs "designated Invaders' Spawn Point").
- **Intruder Spawn Points** are placed along the map's **three edges** — where invading Governors respawn.

### Map Elements (legend)
- **Contest Point** (◇ icon)
- **Gathering Point** (◇ icon) — a random **Gathering Target** appears at each Gathering Point every **5 minutes**.
- **Faction Monsters** (red arrows)
- **Faction Spawn Point** (green) — your kingdom's entry
- **Intruder Spawn Point** (purple) — invaders' respawn, along the three edges
- **Stellar Gift**: picking one up grants **1.08K Chaos Echoes** and **2.16K personal points**.

### Random spawns (every 10 minutes, from the rules text)
After entering, Governors continuously earn Chaos Echoes + points by:
- gathering from **Alchemy Pools**
- picking up **Stellar Gifts**
- defeating **Faction Monsters**
- fighting Governors from other Kingdoms
Every 10 minutes, **Desert Guardians, Wonder Outposts, and Relics** appear at random locations.

### Contest objectives / Faction Monsters (from screenshots, confirmed 2026-12-21)
"Every 10 minutes, **4 objectives** appear on the map." / "The first is contesting key[...]"
/ "You must defeat it before the respawn countdown ends, or the contest is lost."
Named Faction Monsters seen (each **450,000,000 units**, timed "Disappears in mm:ss"):
- **Sandstorm Priest** — Join Contest: +30/s Personal Points, +15/s Chaos Echo. Contest Won: 10,000 Kingdom Points, 10,000 Personal Points, (6,000) Chaos Echo.
- **Redland Rioter** — Join Contest +30/s PP, +15/s Echo. Contest Won: 10,000 Kingdom Points, **12,000** Personal Points, 6,000 Chaos Echo. Actions: Attack / Focus Attack.
- **Roaming Knight** — Join Contest +30/s PP, +15/s Echo. Contest Won: 10,000 Kingdom Points (+…). Attack / Focus Attack.
Smaller gather-mob:
- **Storm Wolf** — Archers 200,000; +750 Personal Points, +375 Chaos Echo (a gathering target, not a contest objective).
So: Contest Points host a timed Faction-Monster contest; "join" tickles points/echo per second, winning the contest grants the lump Kingdom+Personal+Echo rewards. 4 spawn every 10 min; must be beaten before the countdown or the contest is lost.

## Resonance (upgrades) — from resonance screenshots 2026-12-23
"CHAOS RIFT → ATTRIBUTE OVERVIEW": a constellation of named STAR nodes, each
upgradable with Chaos Echoes (0/N Resonance Strength) granting attribute boosts.
Overview totals seen: All Unit Types' Attack/Defense/Health +25%, Damage +0%,
Strategy Damage, Might Damage. Node examples (name · strength · boosts · cost):
- **Altair** 0/4 · Damage +0→+0.8%, Health +4→+10% · 1,600
- **Dubhe** 0/5 · Attack +5→+13%, Defense +5→+13% · 5,000
- **Sirius** 0/4 · Attack +8→+20%, Defense +8→+20% · 1,600
- **Aldebaran** 0/5 · Damage +0→+0.8%, Defense +12→+30% · 4,800
- **Arcturus** 0/5 · Might Damage +0→+2%, Health +6→+15% · 4,800
(Named after real stars. Spend Chaos Echoes earned in battle to strengthen
Resonance → permanent-for-the-event attribute buffs.)

## Achievements — "Chaos Quests" (Event Center → Chaos Rift), PERSONAL + KINGDOM tabs
Examples (name · requirement · target):
- Essence of Dew II/III — earn 4K/8K personal pts by gathering Alchemy Pools
- Rising Fortune III — 8K personal pts by picking up Stellar Gifts
- Against Storms I — 750 personal pts by defeating the Storm Wolf
- Oath of the Relic I/II — 6K/15K pts by participating in the Relic Contest
- Domination III/IV — total 180K/360K personal points
- Stand Together I/II/III — invite N friends from other kingdoms to assist
(Confirms point sources: Alchemy Pools, Stellar Gifts, Storm Wolf, Relic Contest,
and friend-invites. Achievements stay part of this KvK.)

## Map (updated 2026-12-23)
Hi-res battlefield map WAS in the resonance/achievements folder after all —
"WhatsApp Image 2026-12-23 at 2.47.01 PM.jpeg" (1560x720). Cropped the Map Details
panel out cleanly → chaos-rift-map.jpg (700x660, replaces the earlier lower-res
crop). Full source saved as map-hires-source.jpeg.
Its Map Details text added two facts:
- **Contest Target**: a random contest target appears at each Contest Point every 10 min.
- **Desert Guardian**: Governors near a Desert Guardian count as contest participants
  and earn ~150 Chaos Echo (stand near the Contest Point to count).

## Other mechanics (from rules text)
- Formidable foes from the past, Buildings once fought over, and lost Relics appear at random.
- Resonance across spacetime provides powerful support.

## Catalog / integration decisions (provisional)
- Short code: **CR**
- totalDays: **5** (round length) — NOT 7; confirm stage split (2 preview + 3 contest?).
- Battlefield session times: 02:00 / 12:00 / 20:00 UTC, 3h each.
- kvkTheme: `chaosrift`, accent **green**.
- slug: `chaos-rift`
- 3 server badges (triangle corners), not 4.

## TODO / open questions
- [x] Confirm the 5-day structure → 2 prep + 3 contest, Wed start. (user 2026-12-21)
- [x] Which day(s) is the Rift Battlefield live → the 3 contest days, 3×/day.
- [ ] Final map node layout (symmetric per corner — like DD, 3-fold instead of 4-fold).
- [ ] Buffs/SE-per-hr per node type (if any) — may not apply; this reads more "arena" than land-grab.
- [ ] Merits vs points vs Chaos Echoes — three currencies; clarify what the dashboard tracks.
- [ ] Final banner crop/export to kvk-bg-chaosrift.jpg.
