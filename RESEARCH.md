# RiftAtlas — Cloud9 x JetBrains Hackathon 2026, Category 2 Research

**Concept:** RiftAtlas — *an atlas of how every LCS / LCK / LEC / LTA opponent actually plays the map.*
**One-line hook:** Jungle routes, objective trades, and mid-game rotations from official GRID data, turned into a one-page game plan for Cloud9's coaches.
**Entrant:** Toni Suherman (solo, @tonibanzai). **Category:** 2 — League of Legends Macro Scouting & Draft Management.
**Deadline:** 12 Jan 2027 11:00 AM PT. **Judging:** 27 Jan–3 Feb 2027. **Winners:** ~8 Feb 2027.
**Research date:** 8 Dec 2026. **Status:** research → build (Toni: "Gas macro", 8 Dec ~01:28 WIB).

---

## 1. What Category 2 actually asks for

Source: [submission specifics](https://cloud9.devpost.com/details/submission-specifics), [official rules](https://cloud9.devpost.com/rules).

- Build a LoL coaching platform that helps Cloud9's coaches "eliminate spreadsheet chaos and elevate draft preparation". Before every match coaches track opponent macro strategies, warding tendencies, and massive amounts of pick/ban data.
- Two featured blueprints: **Automated Macro Scouting Tool** OR **Modular Draft Organizer supporting Fearless Draft rules** — or your own pro-tier coaching/analytics innovation.
- Core capabilities listed by the organizers:
  - Draft Tendency Analysis & Recommendations (champion pools, patch data, recent game history → opponent pick/ban patterns → C9-specific draft strategies).
  - Modular Draft Organizer (Fearless Draft ready; shrinking champion pools in Game 3/5).
  - **Supporting Macro Context:** "Analyze recent opponent matches to find macro-level patterns (such as jungle pathing tendencies and early-game objective setups) specifically to provide supporting context for draft insights."
- "Take it to the next level":
  - **Data-Backed "How to Win" Insights** — counter-strategies, e.g. "Opponent X picks Sejuani 70% of the time in Game 1. If we ban Sejuani, their Fearless Draft win-rate in Game 2 drops by 15%. Recommend banning Sejuani early."
  - **Live Draft Winrate Impact** — predicted win-rate % as the draft progresses.
- **What judges look for (Cat 2):** "Your submission must demonstrate how the tool supports Cloud9 draft preparation through draft-tendency analysis, draft organization, or another clearly useful draft capability." Coaching questions to answer: "What pick/ban tendencies repeat most often for this opponent?" / "How does the opponent's draft strategy shift in a Fearless Draft Game 3, 4, or 5 scenario?"
- **Critical implication:** even the macro blueprint is framed as *supporting draft prep*. A pure macro tool must explicitly tie its macro findings back to draft decisions (e.g. "they play for early grubs → their jungler pool is X → ban/pick accordingly") or it risks failing the judges' Cat 2 test. RiftAtlas does this via the Draft Context panel (feature 8) and the How-to-Win card (feature 5), which is phrased in draft-action terms.
- Submission requirements: working demo link, public GitHub repo with open-source license, demo video < 3 min on YouTube, methodology write-up, tooling explanation, all materials in English. Multiple submissions allowed if substantially different from the entrant's other submissions (Toni's Flick Shot and Reflex Rush are both Cat 3 mini-games — a Cat 2 coaching tool is clearly different).
- Judging: Stage 1 pass/fail (fits category theme + genuinely uses a JetBrains tool). Stage 2 scores five equally weighted criteria: Technological Implementation, Design, Potential Impact, Quality of the Idea, Presentation.
- Prizes Cat 2: Best $6,000 + GDC ticket + trip + JetBrains All Products Pack (1 yr) + GRID Premium Media Package (1 yr) + $100 C9 store card. Runner-up $2,000 + pack + card. Bonus: Best AI-Powered Workflow Story $1,000.

---

## 2. GRID data — what actually exists for LoL

Source: [official hackathon GRID starter repo](https://github.com/cloud9esports/stl-hackathon-2026-grid-starter) (README + AGENTS.md, read in full 8 Dec 2026), [GRID LoL page](https://grid.gg/data/games/league-of-legends/).

### 2.1 The dataset
- **745 LoL series / 1,741 games**, 2025–2026 seasons: LCK, LEC, LTA North/South, LCS. Cloud9 appears as **Cloud9 Kia** (LCS). Repo is ~1.4 GB total (both games); no single file over 3 MB.
- One file per series: `lol/events_{seriesId}_grid.jsonl.zst` (Zstandard-compressed JSON Lines). `meta/` holds 6 CSV lookup tables: tournaments, teams, players, characters, games, rosters. `lol/series.csv` indexes every match (series_id, event, stage, scheduled_start, teams, file).
- **License (hard rule):** data is proprietary, licensed ONLY for building the hackathon project during the hackathon. No redistribution, no commercial use, no betting. **Never commit data files — or decompressed/extracted copies (`.jsonl`, `.parquet`, `.sqlite`, `.duckdb`, `meta/` copies) — to the project repo, public or private.** Clone the data repo *next to* the project, point code at it via `STL_DATA_DIR`, add `stl-hackathon-2026-grid-starter/`, `*.zst`, `*.jsonl`, `*.parquet`, `*.sqlite`, `*.duckdb` to `.gitignore`. Aggregate results/charts are fine to commit. Judges get the data from the starter repo themselves.
- **Caveats:** 18 LoL series are invalid (`session_valid=false` — check before counting). One LoL file (`2885343`, LCS Split 1 2026) contains two feed sessions; session 2 is a short invalid fragment — treat sessions separately. `!` events roll back earlier events (e.g. `series-!started-game`); replay must undo them. Team names change between events — join on team IDs, not names. Times are UTC.

### 2.2 The event format (verified from the starter README)
- Each line is an envelope: `{id, correlationId, occurredAt (UTC ms), seriesId, sequenceNumber, events[]}`. Envelopes are in `sequenceNumber` order within a session.
- Event types read as sentences: `{actor}-{action}-{target}`, e.g. `player-killed-player`. `seriesState` is complete only when `includesFullState=true` (arrives at structural moments; the last full state holds the final box score). Otherwise merge partial states / `seriesStateDelta` into the latest full state by ID.
- **LoL event types listed in the README** (this is the ground truth for feature design):
  - `player-purchased-item`, `player-used-ability`, `player-completed-increaseLevel`
  - `player-killed-player`, `game-respawned-player`, `player-multikilled-player`
  - `player-destroyed-tower`, `player-destroyed-fortifier`, `player-destroyed-base`
  - `player-completed-slayDragon` (and each drake type), `player-completed-slayBaron`, `player-completed-slayVoidGrub`, `player-completed-slayRiftHerald`
  - `team-picked-character`, `team-banned-character` (also in `draftActions`)
  - `series-started-game`, `team-won-game`, `series-ended-game`, `team-won-series`
- **Player state (full states):** name, character, kills, deaths, inventory, abilities, **position {x, y}**, alive, currentHealth. Team state: name, side, score, won, kills, **money**. Positions are in Summoner's Rift units; each game's `map.bounds` gives the playable area.
- **Atakhan:** 2026 feeds include `slayVoraciousAtakhan` / `slayRuinousAtakhan` events (reported by FEARLESS SCOUT's AI_SHOWCASE; verify in first feed inspection — the README table does not list them).
- **Scuttle crab:** the README table does not list a scuttle event, but C9 Fearless Nexus reports `slayRiftScuttlerTop` / `slayRiftScuttlerBot` from the feeds — treat as *to verify in first feed inspection*; fallback is inferring scuttle direction from the jungler's position at ~3:15.
- **WARDS — IMPORTANT NEGATIVE FINDING:** the README's LoL event table contains **no ward event** (no `player-placed-ward` / `player-destroyed-ward`). Riot's match-v5 timeline *does* have `WARD_PLACED` / `WARD_KILL`, but the GRID starter feed does not list them. **Therefore a ward-placement heatmap cannot be built from GRID data.** Vision features are out of scope for v1 unless a ward signal is found during ETL discovery; do not promise them. (Oracle's Elixir / gol.gg vision aggregates come from Riot data, not GRID.)
- **What GRID's commercial LoL feed adds** (grid.gg): champion select, live gold/XP differentials, objective timers, kill events, turret state, real-time win probability. The starter repo is the offline subset of this.
- **Access patterns (from other entries, patterns only):** stream `.jsonl.zst` line-by-line — never decompress to disk (data is 50–150× larger uncompressed). Python 3.14 has built-in `zstd`; Python ≤3.13 needs `pip install zstandard`; Node 24 has built-in `createZstdDecompress()` (zero npm deps). Honour `session_valid`, handle multi-session resets, filter `!` rollback events. Schema-first discovery: stream one real feed and inspect exact field names before writing the parser (FEARLESS SCOUT pattern).

---

## 3. Competition scan — Category 2 entries (as of 8 Dec 2026)

Method: Devpost search + GitHub search. Note: the hackathon's Devpost project gallery is **not published yet** ("The hackathon managers haven't published this gallery yet"), so this scan is search-based and may miss unindexed entries. Four Cat 2 entries found; **all four are draft-first with early-macro as a side panel**.

| # | Entry | What it does | Macro depth |
|---|-------|--------------|-------------|
| 1 | **C9 DraftOracle** — [Devpost](https://devpost.com/software/c9-draftoracle) / [GitHub](https://github.com/DaoHuuTrong2404/c9-draftoracle) (pub. 21 Nov) | Hard Fearless Draft: exact 20-step ban/pick sequence, Minimax-PUCT Monte-Carlo Tree Search + Empirical Bayes (Beta-Binomial) priors, flex-pick role assignment, Expected Win % / Synergy / Counter Edge decomposition, live booth minigame mode. Kotlin Multiplatform + Ktor, IntelliJ + Junie. | Draft-only. No macro. |
| 2 | **FEARLESS SCOUT** — [GitHub](https://github.com/ngominhtam1998/fearless-scout) | "Macro Scouting & Hard Fearless Bo3/Bo5 Draft Management". 745 series / 728 valid / 1,697 games (LCK, LEC, LTA N/S, LCS incl. Cloud9 Kia). Fearless lockout engine + Bayesian recommender, Markdown pre-match Fearless Playbook export, synthetic sandbox + local GRID drop loader. Node 24 zero-dep streaming ETL. | Macro = supporting context to draft. Early-game focused. |
| 3 | **Fearless Ledger** — [GitHub](https://github.com/Khozhijon/fearless-ledger) | Draft + early-macro scouting for Cloud9 Kia. First-pick on blue, bans per phase, picks G1→G5, **jungler start + gank lane before 8:00**, jungler positions at 1:35/2:30/3:20, ban recommendations. Python-stdlib-only ETL; validation: jungler takes first scuttle in 99.5% of games. 1,739 games. | Early game only (pre-8:00 / kills pre-14:00). |
| 4 | **C9 Fearless Nexus** — [GitHub](https://github.com/jalnanco/c9-fearless-nexus) | Draft simulator + Pool Pinch Matrix (Pool Share Depletion, Shannon Entropy Drop, Dirichlet-smoothed win-rate delta → Pinch Index 0–100) + Early-Macro Tactical Canvas: scuttle direction vectors, Void Grubs vs First Dragon trade, early skirmish hotspots. C9 Kia 142 games, 63.4% WR. | Early macro canvas only. |

**The gap (RiftAtlas's opening):** nobody builds a **pure macro** tool. All four are draft engines; macro is a side panel and stops at ~8–14 minutes. Nobody covers: mid-game (14–25 min) and late-game (25+) macro, full-game objective-trade ledgers, side-lane/rotation patterns, baron-dance setup windows, opponent **macro identity** across a split, or a **"How to Win" game-plan dossier as the primary artifact**. RiftAtlas owns exactly that space, and frames it in draft terms (feature 8) so it still passes the Cat 2 judges' test.

For contrast, Category 1 (VALORANT) is saturated with the same idea done six times: [Cirrus](https://devpost.com/software/cirrus), [ValoSight](https://devpost.com/software/valosight-739wgi), [C9 StratForge](https://devpost.com/software/c9-stratforge), [SentinelScope](https://devpost.com/software/sentinelscope-3208sw), [Strata9](https://devpost.com/software/strata9), [Sightline](https://github.com/saintzak/sightline-c9) — all utility heatmap + Operator profiler + counter-strat. Cat 2 has 4 entries vs Cat 1's 6+, and Cat 2's macro half is the emptiest lane in the whole hackathon.

---

## 4. GitHub research — patterns worth stealing (never copy verbatim)

| Repo | Pattern it teaches |
|------|-------------------|
| [Fearless Ledger](https://github.com/Khozhijon/fearless-ledger) (Khozhijon) | **ETL pattern:** replay `.jsonl.zst` event-by-event with Python stdlib only; extract 20-step draft, first objectives, kills before 14:00 with zone + assists, jungler positions at fixed timestamps (1:35/2:30/3:20). **Validation pattern:** sanity-check the extraction against known invariants (jungler takes first scuttle 99.5%, stands in jungle at 1:35 in 94.5%). **Pack pattern:** public pack holds counts/rates only; local pack holds full data. |
| [FEARLESS SCOUT](https://github.com/ngominhtam1998/fearless-scout) (ngominhtam1998) | **Streaming pattern:** Node 24 built-in `createZstdDecompress()`, zero npm deps, stream line-by-line. **Schema-first discovery:** inspect one real feed's exact field names before writing the parser (caught 2025-vs-2026 schema drift: unordered `team.players[]` in 2026 feeds). **Isomorphic engine:** pure analytics module shared by Node tests and browser UI. **Sandbox pattern:** clearly-labelled Synthetic Pro Sandbox when no `STL_DATA_DIR`; never commit GRID data. |
| [C9 Fearless Nexus](https://github.com/jalnanco/c9-fearless-nexus) (jalnanco) | **Quantified pressure:** Pinch Index 0–100 from Pool Share Depletion + Shannon Entropy Drop + Dirichlet-smoothed win-rate delta. **Trade-preference pattern:** scuttle direction → first-objective control (e.g. "paths Top Scuttle 58.8% for 66.7% First Void Grub control"). **Canvas pattern:** early-macro tactical canvas with vectors + hotspots on a Summoner's Rift map. |
| [C9 DraftOracle](https://github.com/DaoHuuTrong2404/c9-draftoracle) (DaoHuuTrong2404) | **Deterministic engine:** Minimax-PUCT MCTS + Empirical Bayes (Beta-Binomial) priors; exact 20-step sequence; decomposable recommendations (Expected Win %, Win Δ%, Synergy, Counter Edge, Opponent Comfort Denial). **Zero-dep static runtime:** same engine runs in Node tests and in the browser at zero server cost. |
| [lol-history-api](https://pypi.org/project/lol-history-api/0.4.2/) (PyPI; Riot timeline data, not GRID) | **Jungle pathing profile pattern:** infer first camp + invade detection, minute-by-minute positions, first-5-minute route, top/mid/bot activity preference (first 14 min), first-gank time + lane, level-3/4 early-gank detection, objective participation, multi-game aggregates with confidence. Model our pathing features on this shape. |
| [JungleGG](https://github.com/Miguel-Wanzeler/JungleGG) (Miguel-Wanzeler) | **Jungle analytics UX:** champion performance, pick/ban, runes/builds, jungle clear routes, matchup insights, map-impact visualization — for solo-queue players, not pro scouting. Lesson: route visualization + matchup framing is proven UX; our twist is pro-opponent scouting. |
| [grid-lol-client / pygrid](https://pypi.org/project/grid-lol-client/0.2.4/) (PyPI) | **GRID API client pattern:** rate-limited GraphQL access (Central Data, Series State, Stats Feed), File Download REST (`events-grid` .jsonl.zip), automatic pagination, API key via env. Useful if live API access is ever needed; the starter repo is the offline path. |
| [gridgg](https://docs.rs/gridgg/latest/gridgg/) (Rust SDK) | **Typed GRID access:** async Rust SDK for all five GRID APIs (Central/Series State/Stats/File Download/Events WebSocket), prebuilt typed queries, game-specific typing for LoL and Valorant. Reference for the GRID data model, not a build dependency. |

Also useful vocabulary: [MOBA Trainer macro patterns](https://www.mobatrainer.gg/patterns) — 51 named macro patterns (economy, vision, tempo, etc.) with definitions; use its language for feature naming, not its content.

---

## 5. Existing non-hackathon tools — what they do, and the gaps

| Tool | What it does | Gap RiftAtlas fills |
|------|--------------|---------------------|
| **Oracle's Elixir** ([oracleselixir.com](https://oracleselixir.com), data dict: [lol.timsevenhuysen.com](https://lol.timsevenhuysen.com/matchdata/match-data-dictionary/)) | Downloadable per-player/per-team CSV aggregates from Riot data: GD@15, first blood/dragon/herald/baron rates, KDA, CS, gold, damage, wards (wards, wpm, wardkills, wcpm, visionwards, clear rates), monster kills own/enemy jungle. The pro scene's standard dataset. | Aggregate tables only. No spatial visualization, no jungle pathing vectors, no per-opponent game plan, no draft linkage. Built for analysts, not a coach's pre-match workflow. |
| **gol.gg** ([gol.gg](https://gol.gg)) | Team stat pages: GPM, GD@15, first tower/blood rates, dragons/herald/nashor per game + control %, plates per lane, vision score/min, wards/min, wards cleared/min, % wards cleared, side win rates, elemental dragon priority. | Same aggregate-table pattern. No map, no pathing, no time-series, no "what do we do about it" output. |
| **League of Graphs** | Aggregate pro stats site in the same pattern as gol.gg (not directly inspected in this research; listed here only as a known member of the same category). | Same gaps as gol.gg. |
| **JungleGG / tracker sites** | Solo-queue jungle analytics (routes, builds, matchups) and ranked stat trackers. | Ranked players, not pro opponents; no series/draft context; no coaching dossier. |
| **RiftWise** ([riftwise.gg](https://riftwise.gg)) | Pro stats pages built on Oracle's Elixir data: early-game numbers, win-rate-when-first-objective tables, GD@15 buckets. | Tables again — excellent at "what happened", silent on "where on the map" and "what should Cloud9 do". |

**Net:** every existing tool answers "what are their numbers". None answers "how do they play the map, and what is our plan against it" — in one spatial, opponent-specific, evidence-backed view. That is RiftAtlas.

---

## 6. Concept: RiftAtlas

**Name:** RiftAtlas (repo: `c9-riftatlas`).
**Hook:** "An atlas of how every LCS / LCK / LEC / LTA opponent actually plays the map — jungle routes, objective trades, and mid-game rotations, turned into a one-page game plan for Cloud9's coaches."

### 6.1 Core features (prioritized)

**Must-have (v1 — the judging slice), in display order — the plan leads, the dashboard is its evidence:**
1. **"How to Win" Game Plan card (THE headline artifact)** — 3–5 prescriptive counter-rules with evidence and sample size ("They take first Voidgrubs in 68% of games (n=31) — contest grubs, give first dragon; their jungler ganks top before 8:00 in 55% of games — ward topside at 7:30"). This is the organizers' own "take it to the next level" item, and the thing no competitor ships as the primary output. Exportable as one-page Markdown (copy/download).
2. **Macro Identity Fingerprint** — a compact visual "macro DNA" strip: ~8 normalized dimensions vs league average (early aggression, grubs priority, dragon priority, scuttle direction, gank frequency, tower focus, mid-game rotation, late scaling) plus a one-line style label ("Grubs-first traders", "Dragon stackers", "Early brawlers"). Lets a coach recognize an opponent's style in 3 seconds.
3. **Opponent Macro Identity card** — per team, per split: style label + key rates with n. Grounded in: first-objective rates from `player-completed-slayDragon/slayVoidGrub/slayRiftHerald/slayBaron` events; aggression from `player-killed-player` before 14:00 with zone; tempo from first tower time (`player-destroyed-tower`) and GD trajectory (team `money` in full states). Every number shows its sample size (n games).
4. **Full-Game Jungle Pathing Traces** — the opponent jungler's routes across the WHOLE game, not just the first clear: early clear vectors → mid-game rotations (14–25) → late-game positioning (25+), drawn as traces on a schematic Summoner's Rift map, filterable by phase and side. First-gank lane/time shown as supporting evidence only (DraftOracle already ships it). Grounded in: player `position` states at fixed timestamps (1:35 / 2:30 / 3:20 — Fearless Ledger's validated anchors) + position samples at 15:00/20:00/25:00 + kill-event positions + scuttle events if present in feeds (verify in ETL discovery; fallback: infer direction from jungler position ~3:15).
5. **Objective Trade Ledger (full game)** — every objective with time, taker, and what the other team took in exchange; a "trade preference" profile per team (e.g. "gives first dragon for grubs in 70% of games"). Grounded in: `slayDragon` (per drake type), `slayBaron`, `slayVoidGrub`, `slayRiftHerald`, Atakhan events in 2026 feeds (verify).
6. **Game-Phase Macro Profile** — Early (0–14) / Mid (14–25) / Late (25+) splits: gold-diff trajectory, tower counts, objective control per phase, win rate when ahead/behind at 15. Grounded in: team `money`/`score` in full states, `player-destroyed-tower`, `team-won-game`, game clock from `occurredAt`. (Gold@15 and objective control % are supporting evidence here, not headline features — DraftOracle already ships them.)
7. **Evidence on everything** — every stat shows n (games), split, and side split where relevant. Judges explicitly demand sample sizes; this is also what makes the tool trustworthy to a real coach.

**Nice-to-have (v2, if time before 12 Jan):**
7. **Self-scouting** — the same profile for Cloud9 Kia, with predictability alerts ("C9 takes first dragon in 71% of games — opponents know this").
8. **Draft Context panel** — opponent first-pick tendencies + which champions they play when they want early grubs vs scaling, so macro findings convert into draft actions. Grounded in: `team-picked-character` / `team-banned-character` + `draftActions`. (This is what keeps the entry inside the Cat 2 judges' draft framing.)
9. **Single-game 2D replay scrubber** — kill/objective markers on a map timeline for one game (Cirrus does this for VALORANT; nobody does it for LoL in this hackathon).
10. **Mid-game rotation analysis** — lane assignments after 14:00 from position samples (stretch; depends on position sampling density in LoL feeds).
11. **Objective-setup windows** — team positions in the 60 s before each baron/dragon (stretch).
12. **Side-by-side opponent compare** — two teams' macro identities on one screen (cheap once profiles exist).

**Explicitly out of scope (data does not exist):** ward-placement heatmaps, vision-control maps, sweeper tracking — GRID's LoL feed has no ward events (§2.2). Do not fake these. If a ward signal is found during ETL discovery, it becomes a v2 feature, not a v1 promise.

### 6.2 Why this wins Quality of the Idea
- **vs DraftOracle:** a draft simulator answers "who do we pick". RiftAtlas answers "how do they play the map once the game starts". Different question, complementary, zero overlap.
- **vs FEARLESS SCOUT / Fearless Ledger / C9 Fearless Nexus:** all three are draft engines with early-macro (0–8 min) as a side panel. RiftAtlas is full-game macro (0–14 / 14–25 / 25+) with an objective-trade ledger and a How-to-Win playbook as the primary artifact. Nobody covers mid/late-game macro.
- **vs Oracle's Elixir / gol.gg / League of Graphs:** aggregate tables for analysts. RiftAtlas is spatial (map vectors), opponent-specific, and action-oriented (a plan, not a table).
- **vs Cat 1 entries:** different game, different category, no overlap.
- **vs the brief itself:** the organizers' Cat 2 page literally asks for "Supporting Macro Context" and "Data-Backed How to Win Insights". RiftAtlas makes the supporting context the product and the How-to-Win card its headline.

### 6.2b Competition flag — sharpened differentiation (8 Dec ~01:31 WIB, before build)
A parallel research pass found the macro lane more crowded than first assumed. Verified overlaps:
- **C9 DraftOracle** already ships Gold@15, objective control %, jungle proximity, and first-gank lanes.
- **C9 Fearless Nexus** already ships an early-macro canvas: jungle clear vectors, objective snowball rates, pre-14m kill-density heatmap.
- A generic macro dashboard (rates + early heatmap + first-gank table) would therefore be a me-too product. The following are explicitly **de-emphasized to supporting evidence, not headline features**: Gold@15, objective control %, first-gank lane/time, pre-14m kill heatmap, first-clear vectors.

**Candidate differentiators — checked against the data:**
- **Warding tendencies / vision control scoring — REJECTED, not buildable.** GRID's official LoL feed has no ward events (verified in the starter README's LoL event table, §2.2). Vision stats in Oracle's Elixir / gol.gg come from Riot data, not GRID. Shipping a ward heatmap would mean inventing data. It stays out of v1 by design; the limitation is stated honestly in the methodology write-up.
- **Full-game jungle pathing traces — KEPT, sharp.** Nexus covers the first clear and pre-14m only. Nobody traces the jungler's routes across the whole game: mid-game rotations (14–25), side-lane assignments, and late-game (25+) positioning. Grounded in player `position` states sampled at phase timestamps + kill/objective positions.
- **Per-team macro identity fingerprint — KEPT, sharp.** A compact visual "macro DNA" strip (~8 normalized dimensions vs league average) that lets a coach recognize an opponent's style in 3 seconds. Nobody ships an identity fingerprint as the primary artifact.
- **Prescriptive layer ("what should the coach change next game") — KEPT, sharpest.** The How-to-Win game plan is the product, not a side panel: concrete counter-rules with evidence and sample size ("contest grubs, give first dragon — they take first grubs in 68% of games, n=31"). DraftOracle prescribes *draft*; nobody prescribes *macro*. This is also the organizers' own "take it to the next level" item (Data-Backed How to Win Insights).
- **Objective trade ledger (full game) — KEPT.** Nexus has objective *snowball rates* (a number). A ledger answers a different question: "what do they trade for what, all game long" — every objective with the exchange that happened alongside it, rolled into a trade-preference profile.
- **Mid/late-game macro (14–25, 25+) — KEPT.** All four Cat 2 entries stop at ~14 minutes. Full-game phase profiles are uncontested.
- **Self-scouting for Cloud9 Kia — KEPT.** No Cat 2 entry self-scouts C9's own macro predictability.

**Sharpened positioning (locked for the build):** RiftAtlas is NOT a macro dashboard. It is a **prescriptive macro game-plan generator**. Input: pick an opponent. Output: (1) their macro identity fingerprint, (2) full-game jungle pathing traces, (3) a full-game objective trade ledger, (4) a How-to-Win plan — the rules the coach should apply next game, each with evidence + n. The dashboard elements that duplicate DraftOracle/Nexus exist only as the evidence behind the plan.

### 6.3 Data model sketch
```
Series   { series_id, event, stage, scheduled_start, team1_id, team2_id, format, file }
Game     { game_id, series_id, game_number, patch, blue_team_id, red_team_id,
           winner_team_id, duration_s, session_valid }
DraftAction { game_id, order, phase, team_id, action: pick|ban, character_id }
KillEvent   { game_id, game_time_s, killer_id, victim_id, x, y, zone, assists[] }
ObjectiveEvent { game_id, game_time_s, type: dragon|herald|baron|grub|atakhan,
                 subtype, team_id, player_id }
TowerEvent  { game_id, game_time_s, team_id, lane, tier }
PositionSample { game_id, game_time_s, player_id, x, y }   # fixed timestamps 1:35/2:30/3:20 + kill positions
TeamProfile (aggregate, computed) {
  team_id, split, n_games,
  first_grub_rate, first_dragon_rate, first_herald_rate, first_baron_rate,
  scuttle_top_rate, first_gank_lane_dist, avg_first_gank_time_s,
  kills_before_14_per_game, avg_first_tower_time_s,
  gold_diff_at_15, win_rate_when_ahead_at_15, win_rate_when_behind_at_15,
  trade_preferences: { give_dragon_for_grubs_rate, ... },
  phase: { early: {...}, mid: {...}, late: {...} },
  game_plan_rules: [{ rule, evidence, n }]
}
```
Aggregates are computed offline by the ETL and shipped as static JSON (`data/profiles.json`, counts/rates only — legal to commit). Raw feeds are never shipped.

### 6.4 Tech stack (free only, no paid APIs)
- **App:** static web app — plain HTML/CSS/vanilla JS, zero dependencies, zero build step (same proven pattern as the strongest Cat 1/Cat 2 entries' static demos). Summoner's Rift map drawn as an original schematic SVG (zones + river + lanes) — no Riot artwork, no Riot trademarks in assets.
- **Data pipeline:** Node 24 script (built-in `createZstdDecompress`, zero npm deps) or Python 3.12 stdlib + `zstandard`, streaming `lol/*.jsonl.zst` from a sparse clone of the starter repo next to the project; outputs `data/profiles.json` (aggregates only). **Fallback:** if GRID data cannot be accessed, a clearly-labelled sample dataset generated to the real GRID LoL schema (`data/sample-pack.json`, labelled "SAMPLE DATA — modelled on the GRID LoL schema, not real GRID data"); every stat still traces to a match in the sample set.
- **Tests:** `node:test` unit tests for the pure analytics functions (rates, trade ledger, pathing vectors, game-plan rules); deployed-app checks (all views, filters, interactions, zero console errors) with screenshots proving different states.
- **Deploy:** Vercel (static). **Repo:** `github.com/agusher21/c9-riftatlas`, MIT license at root, `.idea/` WebStorm project + Junie run configs committed, `AI_SHOWCASE.md` for the bonus prize.
- **JetBrains:** WebStorm 2026.3 (IDE) + Junie (AI coding agent) + Air (workspace orchestration) — documented in README + `AI_SHOWCASE.md`; judges check genuine JetBrains usage, so the `.idea/` folder and workflow notes are part of the deliverable, not an afterthought.
- **Demo video (later, on Toni's approval):** < 3 min, public YouTube: 0:00–0:20 the problem (coaches drown in spreadsheets), 0:20–1:30 pick an opponent → identity card → pathing map → trade ledger → game plan, 1:30–2:30 evidence/sample sizes + draft-context link, 2:30–3:00 export + close. Real motion, screen capture of the working app, no static slides.

### 6.5 Judging-criteria map
- **Technological Implementation:** a real ETL over 745 official GRID series (1,741 games) streamed with zero dependencies, replaying the event feed with rollback handling, `session_valid` filtering, and validation invariants (cf. Fearless Ledger's 99.5% scuttle check); deterministic, test-covered analytics; zero-dependency static runtime that runs anywhere. Scores on genuine engineering, not a chatbot wrapper.
- **Design:** one screen per opponent, coach-first: identity card → map → ledger → plan, in that order; every number carries its sample size; no technical jargon in the UI; schematic map with vectors and hard numbers ("Top scuttle 58.8% · n=34") instead of decoration. Complete, coherent product, not a proof of concept.
- **Potential Impact:** this is literally the workflow Cloud9's LoL coaches do before every match — currently VOD review + spreadsheets. A tool that answers "how do they play the map and what do we do about it" in one page, with evidence, is directly usable by a real coaching staff. The How-to-Win card is the impact, stated as actions.
- **Quality of the Idea:** the only pure-macro entry in Cat 2; the only entry covering mid/late-game macro; the only entry whose primary artifact is a game plan rather than a draft board. Differs from DraftOracle (draft), from the three Fearless entries (draft-first, early-macro side panel), and from Oracle's Elixir/gol.gg (aggregate tables, no map, no plan).
- **Presentation:** demo video shows the tool answering a real coaching question end-to-end in under 3 minutes: pick Team Liquid → identity → pathing → trades → plan → export. Methodology write-up explains the ETL, the validation checks, and the data limits (including the honest ward-data limitation).

### 6.6 Build risks
1. **GRID data access / scale.** The starter repo is public and clonable, but the LoL slice is large (745 `.zst` files; uncompressed data is 50–150× the compressed size — stream, never decompress to disk). Mitigation: sparse checkout (`lol` + `meta` only), streaming ETL, aggregates-only output. If the clone or ETL fails, fall back to the labelled sample dataset (§6.4).
2. **Schema drift.** 2025 vs 2026 feeds differ (e.g. unordered `team.players[]` in 2026). Mitigation: schema-first discovery on one real feed per season before writing the parser; defensive field access; tests on both seasons.
3. **Scuttle / Atakhan events unverified.** The README table omits them; other entries report them. Mitigation: count event types in the first feed inspection; fall back to position-inference if absent; never ship a feature whose source event doesn't exist.
4. **Ward data does not exist in GRID LoL feeds.** Mitigation: excluded from v1 by design (§6.1); state the limitation honestly in the methodology write-up — judges reward honesty about data limits.
5. **Scope creep (draft simulator).** DraftOracle already owns draft simulation; rebuilding it splits focus. Mitigation: draft appears only as the context panel (feature 8), not a simulator.
6. **Time.** Deadline 12 Jan 2027; solo build. Mitigation: build order below; v1 slice first, v2 only if the slice is solid and tested.

### 6.7 Suggested build order (first working slice first)
1. **ETL slice:** clone starter repo (sparse `lol` + `meta`); stream 10 series; count event types; verify scuttle/Atakhan/position fields; write the parser + validation checks.
2. **Aggregates:** full-corpus ETL → `profiles.json` (identity + pathing + trades + phases) for all teams, C9 Kia included.
3. **App shell + Identity card + Trade ledger** (the readable core; works on aggregates alone).
4. **Pathing map** (schematic SVG + vectors from position samples).
5. **How-to-Win card + Markdown export.**
6. **Draft Context panel** (ties macro to draft; satisfies the Cat 2 judges' framing).
7. **Tests + deploy (Vercel) + E2E check with screenshots.**
8. **Docs:** README, METHODOLOGY.md, AI_SHOWCASE.md (bonus prize), LICENSE (MIT).
9. **Hold for Toni's approval → demo video → Devpost submit.**

---

## 7. Sources

- Hackathon: https://cloud9.devpost.com/ · https://cloud9.devpost.com/details/submission-specifics · https://cloud9.devpost.com/rules · https://cloud9.devpost.com/project-gallery (gallery unpublished as of 8 Dec 2026)
- JetBrains announcement: https://blog.jetbrains.com/blog/2026/11/17/sky-s-the-limit-the-cloud9-jetbrains-global-hackathon-is-back/
- GRID data: https://github.com/cloud9esports/stl-hackathon-2026-grid-starter · https://grid.gg/data/games/league-of-legends/ · https://docs.rs/gridgg/latest/gridgg/ · https://pypi.org/project/grid-lol-client/0.2.4/
- Cat 2 competitors: https://devpost.com/software/c9-draftoracle · https://github.com/DaoHuuTrong2404/c9-draftoracle · https://github.com/ngominhtam1998/fearless-scout · https://github.com/Khozhijon/fearless-ledger · https://github.com/jalnanco/c9-fearless-nexus
- Cat 1 (contrast): https://devpost.com/software/cirrus · https://devpost.com/software/valosight-739wgi · https://devpost.com/software/c9-stratforge · https://devpost.com/software/sentinelscope-3208sw · https://devpost.com/software/strata9 · https://github.com/saintzak/sightline-c9
- Existing tools: https://oracleselixir.com · https://lol.timsevenhuysen.com/matchdata/match-data-dictionary/ · https://gol.gg · https://riftwise.gg · https://github.com/Miguel-Wanzeler/JungleGG · https://pypi.org/project/lol-history-api/0.4.2/ · https://www.mobatrainer.gg/patterns

## Decision log
- **8 Dec ~01:31 WIB — competition flag:** a parallel pass found DraftOracle already ships Gold@15, objective control %, jungle proximity, first-gank lanes; Fearless Nexus ships an early-macro canvas (clear vectors, snowball rates, pre-14m heatmap). Generic macro dashboard = me-too. Differentiators sharpened in §6.2b (prescriptive How-to-Win plan as the product; full-game pathing; macro DNA fingerprint; trade ledger; mid/late phases; self-scout). Warding/vision rejected — no ward events in GRID's LoL feed.
- **8 Dec ~01:36 WIB — Toni: "LANJUT MACRO, TAJEMIN BEDANYA".** Continue the Cat 2 macro scouting tool, no pivot to the alternative "Coach's Call" idea. Differentiator sharp and explicit in RESEARCH.md and in the app itself.
