// ETL: GRID series files -> the JSON shape the RiftAtlas app consumes.
// PLANNED, NOT RUN. Do not run without GRID access + the entrant's go-ahead:
// the GRID starter repo clone was stopped by an execution-safety notice during
// research, and GRID data is proprietary / hackathon-only (never commit data
// files or derived extracts; aggregates are OK).
//
// Input : one GRID .jsonl.zst file per series (envelopes with occurredAt,
//         sequenceNumber, events[]), plus the series manifest.
// Output: app/data/games.json + app/data/profiles.json in the same shape
//         tools/make-sample-pack.mjs produces, so the app needs no changes.
//
// Mapping (verified against the official starter README's LoL event table):
//   player-killed-player            -> kills[]  { t, killerTeamId, killerRole,
//                                      victimTeamId, victimRole, x, y, assists[] }
//                                      (position from the killer's full state)
//   player-completed-slayDragon     -> objectives[] { t, type: "dragon",
//                                      subtype: <drake>, teamId }
//   slayVoidGrub / slayRiftHerald / slayBaron
//                                   -> objectives[] { t, type, teamId }
//   player-destroyed-tower          -> towers[] { t, teamId, lane, tier }
//   full-state money (per minute)   -> gold[] { t, blueDiff }
//   team-picked/banned-character,
//   draftActions                    -> draft { blue/red: { picks[], bans[] } }
//   full-state player position      -> positions[] (sampled every 30 s, jungler)
//   team-won-game                   -> winner
//
// Caveats from the starter README (handle in the ETL, do not ignore):
//   - 18 LoL series are invalid (session_valid=false) — skip them.
//   - File 2885343 has two sessions; session 2 is an invalid fragment.
//   - Events marked "!" roll back earlier events — apply rollbacks.
//   - Join on team IDs, never on team names.
//   - Positions are Summoner's Rift units (0-15000), y bottom->top.
//   - NO ward events exist in the LoL feed — do not invent a vision signal.
//
// Usage (once GRID access is available):
//   node tools/etl-grid.mjs --series-dir ./grid-series --out app/data
//   node tools/sync-app.mjs
//   node --test tests/analytics.test.mjs
console.error("etl-grid.mjs is a planned stub: GRID access is not wired up yet.");
console.error("See METHODOLOGY.md §1.2 and RESEARCH.md §2 for the mapping.");
process.exit(1);
