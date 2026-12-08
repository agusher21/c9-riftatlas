# RiftAtlas — Automated Macro Scouting for League of Legends

**Cloud9 x JetBrains Hackathon 2026 · Category 2 (LoL) · Automated Macro Scouting Tool**

RiftAtlas is not a macro dashboard. It is a **prescriptive macro game-plan generator**: pick an opponent, and it writes the game plan a coach would hand the players — what the opponent does on the map, when they do it, and exactly what to do about it, with the sample size behind every claim.

**Live demo:** https://c9-riftatlas.vercel.app
**Demo video:** https://youtu.be/6K9lDBypTM8

## The problem

Draft tools tell a coach *who* the opponent picks. Existing macro pages (Oracle's Elixir, gol.gg) tell an analyst *what happened* in aggregate tables. Neither answers the question a coach asks before a match:

> "How do they play the map — and what do we do about it?"

That work is currently VOD review plus spreadsheets. RiftAtlas automates it.

## What it does

1. **How-to-Win game plan (the headline)** — 3–5 prescriptive counter-rules per opponent, each with evidence and sample size. Example: *"They take first Voidgrubs in 62.8% of games (n=43) — contest grubs, give first dragon."* Rules fire only when a tendency clears a threshold over a real sample.
2. **Macro DNA fingerprint** — 8 normalized dimensions (early aggression, dragon/grubs priority, top-side bias, objective control, gold lead @15, mid-game rotations, late-game closing) vs the league average. Recognize an opponent's style in 3 seconds.
3. **Full-game jungle pathing traces** — the opponent jungler's median position per phase (Early 0–14 / Mid 14–25 / Late 25+) drawn as a route on a schematic Summoner's Rift, plus every first gank plotted on the map. Not just the first clear — the whole game.
4. **Objective trade ledger** — what they give vs what they take, all game long ("they take grubs, opponents answer dragon 12 times, give 4").
5. **Phase profiles** — early / mid / late splits: gold, kills, towers, objective control, close-out rate when ahead at 25:00.
6. **Draft context** — macro tied back to draft: their jungle champion pool with win rates, and what opponents ban against them. This keeps the tool inside Category 2's draft framing.
7. **Self-scouting for Cloud9 Kia** — the same profile read from the opponent's chair, including C9's weakest DNA dimension.
8. **Evidence on everything** — every number traces to a match in the dataset; expand any match to see its kills, objectives, draft, and gold curve.

## Why this wins Quality of the Idea

- **vs C9 DraftOracle** (Fearless Draft MCTS + Bayes): a draft simulator answers "who do we pick". RiftAtlas answers "how do they play the map once the game starts". Different question, complementary, zero overlap. DraftOracle already ships Gold@15, objective control %, jungle proximity, and first-gank lanes — those are supporting evidence here, never the headline.
- **vs C9 Fearless Nexus / FEARLESS SCOUT / Fearless Ledger:** all three are draft engines with early-macro (0–8 min) as a side panel. RiftAtlas is full-game macro (0–14 / 14–25 / 25+) with a trade ledger and a How-to-Win playbook as the primary artifact. Nobody covers mid/late-game macro.
- **vs Oracle's Elixir / gol.gg / League of Graphs:** aggregate tables for analysts. RiftAtlas is spatial (map traces), opponent-specific, and action-oriented (a plan, not a table).
- **vs the brief itself:** the Category 2 page asks for "Supporting Macro Context" and "Data-Backed How to Win Insights". RiftAtlas makes the supporting context the product and the How-to-Win card its headline.

**Honest limitation, stated in the app:** GRID's LoL feed has no ward events, so there is no vision/warding score in v1. We do not fake data that does not exist. See `METHODOLOGY.md`.

## Data

**Real GRID data.** 1,697 pro games across 38 teams with ≥ 15 games each (LCK, LEC, LTA North, LTA South, LCS), 15 Jan 2025 – 13 Oct 2026, streamed from 728 series of the official GRID League of Legends feed by `tools/etl-grid.mjs` (8 Dec 2026): 1,573,767 envelopes, 1,746,723 events, 47,125 kills, 15,167 towers, 18,479 objectives. Roles are inferred from a champion-role prior (86 champions) + early positions, resolved by constraint assignment to a valid 1-1-1-2 in all 1,697 games — see `METHODOLOGY.md` §1.2 for the honest coverage numbers.

The GRID feed is proprietary and hackathon-only. The data files (`app/data/*.json`, 10.8 MB) live on this machine only, are gitignored, and are never committed; the repo ships a seeded sample generator (`tools/make-sample-pack.mjs`, 140 games) so anyone can run the app without GRID access. No stat in the app is invented: every number is computed from the games listed in the match evidence trail.

## Tech stack (free only, no paid APIs)

- **App:** plain HTML/CSS/vanilla JS, zero dependencies, static — deploys anywhere (`app/`).
- **Analytics:** one pure ES module (`src/analytics.mjs`) shared by the app, the sample generator, and the tests. No framework, no build step.
- **Tests:** Node's built-in `node:test`, 19 tests (13 analytics + 6 role-assignment) covering zones, gold interpolation, first gank, trade ledger, fingerprint normalization, the game-plan rule engine, and role assignment (including the lane-swap case).
- **Data:** JSON files generated by a seeded Node script (`tools/make-sample-pack.mjs`). Deterministic — same seed, same dataset.
- **Hosting:** Vercel (static). **Repo:** GitHub, MIT license.
- **Built with:** JetBrains WebStorm + Junie (AI coding agent). See `AI_SHOWCASE.md` for the tooling breakdown.

## Run it locally

```bash
# 1. Serve the app (fetch() needs HTTP, not file://)
cd app && python3 -m http.server 8080
# 2. Open http://localhost:8080

# 3. Run the tests
node --test tests/analytics.test.mjs tests/roles.test.mjs

# 4. Regenerate the real dataset (GRID feed, local only — data is gitignored)
STL_DATA_DIR=~/workspace/cloud9/stl-hackathon-2026-grid-starter node tools/etl-grid.mjs
#    Fallback: seeded sample pack (140 games, deterministic, seed 20261209)
node tools/make-sample-pack.mjs

# 5. Sync the analytics module into the deployable app folder
node tools/sync-app.mjs
```

## Project layout

```
c9-riftatlas/
├── app/                  # deployable static site (Vercel root directory)
│   ├── index.html
│   ├── styles.css
│   ├── app.js            # rendering + interactions
│   ├── analytics.mjs     # vendored copy of src/analytics.mjs (see tools/sync-app.mjs)
│   └── data/
│       ├── games.json        # 1,697 real GRID games (local only, gitignored)
│       └── profiles.json     # per-team aggregates + league averages
├── src/
│   ├── analytics.mjs     # canonical analytics module (pure functions)
│   └── roles.mjs         # champion-prior + constraint role assignment
├── tests/
│   ├── analytics.test.mjs
│   └── roles.test.mjs
├── tools/
│   ├── make-sample-pack.mjs  # seeded sample-data generator (fallback)
│   ├── etl-grid.mjs          # GRID ETL (ran 8 Dec 2026; needs the starter repo locally)
│   └── sync-app.mjs          # copies src/analytics.mjs into app/
├── RESEARCH.md           # full research report (brief, GRID data, competition, gaps)
├── METHODOLOGY.md        # how every number is computed + limitations
├── AI_SHOWCASE.md        # JetBrains tooling breakdown (hackathon requirement)
├── LICENSE               # MIT
└── .idea/                # WebStorm project files
```

## Submission status

- [x] Working demo (live on Vercel)
- [x] Public GitHub repo, MIT license
- [x] Methodology write-up (`METHODOLOGY.md`)
- [x] Built with a JetBrains tool (WebStorm + Junie — see `AI_SHOWCASE.md`)
- [x] Demo video (< 3 min, YouTube) — https://youtu.be/6K9lDBypTM8 (Unlisted, 2:03)
- [x] Devpost submission — SUBMITTED 8 Dec 2026: https://devpost.com/software/riftatlas (submission 1341173)

Deadline: 12 Jan 2027, 11:00 AM PT.

## License

MIT — see `LICENSE`.
