# METHODOLOGY.md — How RiftAtlas computes every number

RiftAtlas is a prescriptive macro scouting tool for League of Legends. This document states exactly how each number on the site is computed, what data it comes from, and what the tool deliberately does **not** claim.

## 1. Data

### 1.1 What the app runs on: real GRID data

1,697 pro games across 38 teams with at least 15 games each (LCK, LEC, LTA North, LTA South, LCS), 15 Jan 2025 – 13 Oct 2026, from the official GRID League of Legends feed (`cloud9esports/stl-hackathon-2026-grid-starter`), aggregated by `tools/etl-grid.mjs` (run 8 Dec 2026):

- 728 series streamed in 128 s: 1,573,767 envelopes, 1,746,723 events.
- Kept: 47,125 kills (0 without a map position), 15,167 towers, 18,479 objectives; 0 games skipped for a missing winner or roster.
- Teams: 38 with ≥ 15 games; largest samples: Karmine Corp 160, Cloud9 Kia 142, Movistar KOI 131, Dplus KIA 129, G2 Esports 117.

The ETL writes `app/data/games.json` (10.8 MB minified) + `app/data/profiles.json` (0.1 MB) in the same shape the app consumes. The GRID feed is proprietary and hackathon-only: data files and extracts are never committed (they are gitignored); only aggregates and this document may leave the machine. A seeded sample generator (`tools/make-sample-pack.mjs`) remains as the dev/fallback path so the app runs without GRID access.

The generator models the real GRID LoL event schema:

| GRID event (real) | App field |
|---|---|
| `player-killed-player` (with `position {x, y}`) | `kills[]` — time, killer/victim team + role, x, y, assists |
| `player-completed-slayDragon` (per drake type), `slayVoidGrub`, `slayRiftHerald`, `slayBaron` | `objectives[]` — time, type, subtype, team |
| `player-destroyed-tower` | `towers[]` — time, team, lane, tier (aggregated into profiles at ETL time; not shipped per game) |
| Full-state `money` / per-minute gold | `gold[]` — one snapshot every 5 minutes, blue-side gold difference |
| `team-picked-character` / `team-banned-character`, `draftActions` | `draft` — picks (role + champion) and bans per side |
| Full-state player `position {x, y}` | `positions[]` — jungler position samples (real feed: full states, denser than the sample's ~6 per jungler per game) |
| `team-won-game` | `winner` |

### 1.2 How roles are inferred (the hard part)

The GRID feed does not ship player roles. RiftAtlas infers them in two passes (`tools/etl-grid.mjs` + `src/roles.mjs`):

1. **Pass 1 — position evidence.** For each game, the first 3 minutes of full-state positions vote for a role per player (top/jungle/mid/bot/support zones). Alone this yields a clean 1-1-1-2 draft in only 641 of 1,697 games; 1,056 are messy (lane swaps, flex picks), 0 have no data.
2. **Champion-role prior.** From the 641 clean games, a prior over 86 champions (e.g. Aurora mid 49 / top 39, Galio mid 55 / top 22, Poppy support 44 / jungle 28). The prior is the majority role per champion, with its share.
3. **Constraint assignment.** Each team's 5 players are assigned exactly one role each by brute force over the 120 permutations, scoring champion-prior match (100 + share) over early-position match (+10). The assignment overrides the prior on 241 players and positions on 3,974; the final result is a valid 1-1-1-2 in all 1,697 games, 0 unknown roles.

Two feed quirks are handled honestly in the ETL, not hidden:

- **Bogus post-game clocks.** 83 games carry a clock value up to 35,304,743 seconds, which poisoned the gold sampling (an early run produced a 135 MB `games.json` with gold arrays up to 117,683 points). Clocks outside [0, 7200] s are ignored (35,489 values); duration is the max sane clock, capped at 2 h. Final max duration: 3,556 s; max gold points per game: 12.
- **Substitute roster rows.** 64 roster rows list a substitute who did not play in that game (player present, no champion recorded). They are dropped at load; every valid game then has exactly 5 players per side. (Checked: the 2 team-games with 6 championed players and the 1 with 4 live in games with `session_valid=false` or title `val`, which are excluded.)

## 2. Computation rules

All functions live in `src/analytics.mjs` (pure, tested — 13 tests in `tests/analytics.test.mjs`; role assignment has 6 more in `tests/roles.test.mjs`).

- **Gold@15** — gold difference at 15:00, linearly interpolated between per-minute snapshots; sign flipped when the team played red side.
- **Objective rates** — share of a team's games in which they took the *first* dragon / grubs / herald / baron (from objective events).
- **First gank** — earliest kill before 8:00 in which *this team's* jungler was killer or assister. Lane comes from the kill's map zone (`zoneOf`).
- **Map zones** — Summoner's Rift units (0–15000). Pits first (Baron x>13200/y>13200, Dragon x>13200/y<1800, Grubs x<1800/y>13200), then lanes (top x<4200/y>10800, bot x>10800/y<4200, mid |x−y|<2600 — lanes are checked before the river because a kill on a lane crossing is a lane gank to a coach), then the river band (|x+y−15000|<2200), then jungle quadrants.
- **Trade ledger** — for each objective a team takes, did the opponent take a *different* objective within ±150 seconds? Counted per game, both directions (e.g. grubs→dragon, dragon→grubs, herald→dragon, dragon→herald). The ledger table shows the most frequent take/give pairs.
- **Jungle pathing** — median jungler position at one anchor per phase (Early ≈ 7:00, Mid ≈ 19:30, Late ≈ 25:00), each from samples within ±240 s, connected into a full-game route. First-gank kills are plotted as diamonds, colored by lane. Single-phase view adds that phase's raw jungler samples as faint dots.
- **Macro DNA fingerprint** — 8 dimensions, each normalized 0–100 against the league's min–max across all 38 teams in the dataset: early aggression, dragon priority, grubs priority, top-side bias, objective control, gold lead @15, mid-game rotations, late-game closing.
- **Game-plan rules** — a rule fires only when a tendency clears a threshold over a real sample (e.g. first-grubs rate ≥ 55% over ≥ 20 games; first-gank lane share ≥ 40%). Every rule carries its evidence (value + label) and its sample size n. No rule is generated from a single game.
- **Close-out rate** — of the games where a team was ahead on gold at 25:00, the share they went on to win.
- **Phase profiles** — kills, towers, and objective rates computed inside each phase window (0–14 / 14–25 / 25+), not across the whole game.

## 3. What the tool does NOT do (honest limitations)

- **No vision / warding score.** GRID's LoL feed has no ward events (verified in the official starter README's LoL event table). Vision stats on Oracle's Elixir / gol.gg come from Riot data, not GRID. Shipping a ward heatmap would mean inventing data, so v1 has none. If a ward signal is found during real ETL, it becomes a v2 feature — not a v1 promise.
- **No draft prediction.** DraftOracle already does Fearless Draft simulation; RiftAtlas prescribes *macro*, not draft. The Draft Context panel exists to tie macro findings back to draft actions, not to simulate drafts.
- **No pre-14-minute heatmap as a headline.** Fearless Nexus already ships one. Kill density before 14:00 exists in the data and is shown as first-gank markers on the pathing map — as supporting evidence, not as the product.
- **Roles are inferred, not official.** The GRID feed ships no roles; RiftAtlas infers them from a champion prior + early positions with constraint assignment (§1.2). The result is a valid 1-1-1-2 in all 1,697 games and matches the spot-checked games (e.g. LCK Cup 2025 DRX vs OKSavingsBank BRION, 15 Jan 2025: Galio top, Wukong jungle, Aurora mid, Kai'Sa bot, Poppy support), but a role is still an estimate — a flex pick the prior has never seen can be misread. Any number that depends on a role carries that caveat.
- **Real GRID data, not a sample.** Every number is computed from the 1,697 real games listed in the match evidence trail — nothing is invented. The seeded sample generator (`tools/make-sample-pack.mjs`) is only a dev fallback; the app on this machine runs the real feed.

## 4. Reproducibility

```bash
# Real data (GRID feed, local only — data files are gitignored, never committed)
STL_DATA_DIR=~/workspace/cloud9/stl-hackathon-2026-grid-starter node tools/etl-grid.mjs
# Fallback: seeded sample pack (140 games, deterministic, seed 20261209)
node tools/make-sample-pack.mjs
node --test tests/analytics.test.mjs tests/roles.test.mjs
node tools/sync-app.mjs           # copies src/analytics.mjs into app/
```
