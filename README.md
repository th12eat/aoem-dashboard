# AoEM Era8 Command Center

Event dashboards, coordination tools, and reference for Age of Empires Mobile — Era8 server.

**Live site:** https://th12eat.github.io/aoem-dashboard/

## What's here

### DKP Tracker (external)
DKP standings & activity tracking now live in an external tool:
**https://guillomef06.github.io/activity-tracker/app/** (linked from the home page).
The former internal `/app` (DKP + TMG board) was retired and removed; the two may be
merged into one app later.

### Dashboards (`/dashboards`)
- **Primordial Conflict Dashboard** — Interactive KvK event coordination dashboard.

### Flyers (`/flyers`)
Flyer pages still exist in the repo but are **not linked from the home page** (WIP).

## DKP System

DKP (Dragon Kill Points) is a metascore that determines TMG slot priority. Players earn points by:

| Event | Points |
|-------|--------|
| Wonders (attendance) | 50 per event |
| Battle of Dawns (attendance) | 50 per event |
| GEE (attendance/placement) | 50-100 |
| KvK (prep + participation) | 50-100 each |
| Deserts (placement) | 25-100 |
| Regularity bonus | 50 (6+ attendances) |

Penalties apply for absences, consecutive absences, and TMG medal gains (since winners already benefited).

### Status Tiers
ELITE > STRONG WARRIOR > TRY-HARD AMATEUR > WATER BOY > CANNON FODDER > OFFICIAL DOORMAT

## TMG (The Mightiest Governor)

A 7-day PvE event where top 50 finishers earn hero tokens. The DKP system coordinates who gets which slot to avoid internal competition:

- Slots 1-5: individual spend targets
- Slots 6-50: grouped into tiers with shared spend targets
- **Breakers** = players who push past their assigned rank, displacing someone above them
- Breakers are penalized; displaced players receive restitution

## Data Structure

All data lives in `/data` as JSON:

```
data/
├── players.json              # Full roster with DKP scores
├── incidents.json            # Breaker/kick log
├── events/
│   ├── wonders.json
│   ├── dawns.json
│   ├── gee.json
│   ├── kvk.json
│   └── deserts.json
└── tmg/
    ├── season6.json          # Historical TMG slots + results
    ├── season6_records.json  # End-of-season DKP snapshot
    └── season7.json          # Current season (announced + completed)
```

## Alliances

| Tag | Name | Color |
|-----|------|-------|
| WC1 | Worldclass | Gold |
| MyT | Mythic | Blue |
| REU | Reunions | Green |
| AGC | AuroraGodCourt | Orange |

## Contributing

This is a coordination tool for Era8 allied alliances.
