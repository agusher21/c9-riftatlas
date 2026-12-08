// RiftAtlas — GRID ETL (real data).
// Streams the GRID starter repo (STL_DATA_DIR, default beside this repo) and builds
// app/data/games.json + app/data/profiles.json in the SAME shape as
// tools/make-sample-pack.mjs, via src/analytics.mjs buildPack.
// Usage: STL_DATA_DIR=~/workspace/cloud9/stl-hackathon-2026-grid-starter node tools/etl-grid.mjs
//   [--min-games 15] [--out-dir app/data] [--limit-series N]
//
// Rules (verified by probes against series 2754505, see RESEARCH.md §2.2):
// - Only games with session_valid=true in meta/games.csv. Never commit GRID data
//   files or decompressed copies; only aggregates (games.json / profiles.json).
// - Game attribution: each event's seriesState.games[0] is the current game
//   (id + sequenceNumber + clock.currentSeconds). Fallback: last game-actor id.
// - Clock: latest seriesState clock per game; kills/objectives/towers timestamped
//   with it. Draft events have clock 0.
// - Kills: player-killed-player only (multikill events are the same kill — ignore).
//   Assists from actor.state.game.killAssistsReceivedFromPlayer[].playerId.
//   Position from the killer's state (fallback: victim's).
// - Objectives: player-completed-slay* events. Voidgrubs from one spawn collapse:
//   same-team grubs within 90s count as one grub objective.
// - Towers: player-destroyed-tower + team-destroyed-tower, deduped by tower id
//   (format "<side>-turret-<lane>-<tier>"). Fortifiers / nexus are not towers.
// - Roles, pass 1: rosters.csv has no role column. Infer per game from median
//   player position in clock [180,300] (roleZone: tight mid band) — the window
//   ends before the first Voidgrub fight (~360s), when all ten players
//   converge on the grubs pit. The two bot-lane players split into bot/support
//   by totalMoneyEarned near 14:00 (lower = support); a roaming support zoned
//   "jungle" is repaired the same way.
// - Roles, pass 2: pro drafts are role-locked, so a champion's role is stable
//   across games. Build a champion->role prior from the position-clean games
//   (>= 5 votes, >= 80% agreement) and resolve every game through a per-team
//   CONSTRAINT ASSIGNMENT (src/roles.mjs): prior is the strong signal, early
//   position the weak tiebreaker, exactly one player per role. This is immune
//   to LANE SWAPS (2025 LCK meta: bot duo starts top, top laner starts bot),
//   which defeat position inference. The old per-player lookup handed out
//   three mids in swap games (56103869) and the wholesale position fallback
//   was wrong in exactly those games, so both are gone.
// - Clock: a handful of series carry one bogus post-game clock (~35,000,000s).
//   Clocks outside [0, 7200] are ignored; duration is capped at 2h and never
//   less than the last real event, so the gold series stays ~10 points/game.
// - Gold: blue-red money diff sampled at 5-min marks from game-actor snapshots.
// - Positions stored: jungler samples near anchors 200/300/420/600/900/1200/1500
//   only (covers the app's phase queries at 420/1170/1500).

import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { createZstdDecompress } from "node:zlib";
import { createInterface } from "node:readline";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPack } from "../src/analytics.mjs";
import { assignRoles } from "../src/roles.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const DATA_DIR = process.env.STL_DATA_DIR || join(HERE, "..", "..", "stl-hackathon-2026-grid-starter");

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const MIN_GAMES = parseInt(opt("--min-games", "15"), 10);
const OUT_DIR = opt("--out-dir", join(ROOT, "app", "data"));
const LIMIT_SERIES = parseInt(opt("--limit-series", "0"), 10);

// ---------- small CSV parser (handles quoted fields) ----------
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; }
        else inQ = false;
      } else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); cur = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else cur += c;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  const header = rows[0];
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

const readMeta = (name) => parseCsv(readFileSync(join(DATA_DIR, "meta", name), "utf8"));
const seriesCsv = parseCsv(readFileSync(join(DATA_DIR, "lol", "series.csv"), "utf8"));

// ---------- load metadata ----------
console.log("loading meta from", DATA_DIR);
const gamesCsv = readMeta("games.csv");
const rostersCsv = readMeta("rosters.csv");
const teamsCsv = readMeta("teams.csv");
const charsCsv = readMeta("characters.csv");
const charName = new Map(charsCsv.map((c) => [c.character_id, c.name]));

const validGames = new Map(); // game_id -> meta
for (const g of gamesCsv) {
  if (String(g.session_valid).toLowerCase() !== "true") continue;
  validGames.set(g.game_id, {
    id: g.game_id, seriesId: g.series_id, number: parseInt(g.game_number, 10),
    patch: g.patch, startedAt: g.started_at,
    winnerId: g.winner_team_id || null,
    team1Id: g.team1_id, team1Side: g.team1_side,
    team2Id: g.team2_id, team2Side: g.team2_side,
  });
}
console.log(`valid games: ${validGames.size} / ${gamesCsv.length} rows`);

const rosters = new Map(); // game_id -> [{playerId, teamId, side, charId, charName}]
let emptyRosterRows = 0;
for (const r of rostersCsv) {
  if (!validGames.has(r.game_id)) continue;
  // Some games list a 6th roster row for a substitute who did not play in
  // that game: player_id is present but no champion is recorded (empty
  // character_name AND character_id). Keeping it makes the team 6 players,
  // which breaks the 1-1-1-2 role assignment (4 valid-game drafts came out
  // with duplicate roles because of it). Drop rows with no champion.
  // (Checked: in the valid-game set, every team has exactly 5 championed
  // players after this filter; the 2 >5 and 1 <5 cases live in games with
  // session_valid=false or title=val, which are excluded.)
  const resolvedChamp = r.character_name || charName.get(r.character_id) || "";
  if (!resolvedChamp) { emptyRosterRows++; continue; }
  const list = rosters.get(r.game_id) || [];
  list.push({
    playerId: r.player_id, teamId: r.team_id, side: r.side,
    charId: r.character_id, charName: r.character_name || charName.get(r.character_id) || "?",
  });
  rosters.set(r.game_id, list);
}
if (emptyRosterRows) console.log(`dropped ${emptyRosterRows} substitute roster rows (no champion recorded)`);

const seriesMeta = new Map(seriesCsv.map((s) => [s.series_id, s]));
const teamName = new Map(teamsCsv.map((t) => [t.team_id, t.name]));

// Series whose files we must stream: only those with >= 1 valid game.
const seriesToRun = [...seriesMeta.values()].filter((s) => {
  const has = [...validGames.values()].some((g) => g.seriesId === s.series_id);
  return has && s.file;
});
console.log(`series to stream: ${seriesToRun.length}`);
if (LIMIT_SERIES > 0) seriesToRun.length = Math.min(seriesToRun.length, LIMIT_SERIES);

// ---------- team tags / colors ----------
const TAG_OVERRIDES = {
  "47351": "C9", "47497": "100T", "47855": "TL", "52661": "BDS",
};
const KNOWN_TAGS = {
  "Cloud9 Kia": "C9", "100 Thieves": "100T", "Team Liquid": "TL", "FlyQuest": "FLY",
  "Dignitas": "DIG", "Sentinels": "SEN", "Disguised": "DSG", "Shopify Rebellion": "SR",
  "T1": "T1", "Gen.G": "GEN", "Hanwha Life Esports": "HLE", "Dplus KIA": "DK",
  "KT Rolster": "KT", "G2 Esports": "G2", "Fnatic": "FNC", "Karmine Corp": "KC",
  "Team Vitality": "VIT", "Team Heretics": "TH", "Bilibili Gaming": "BLG",
  "JD Gaming": "JDG", "Top Esports": "TES", "Weibo Gaming": "WBG", "LNG Esports": "LNG",
  "Invictus Gaming": "IG", "MAD Lions KOI": "MKOI", "GIANTX": "GX", "SK Gaming": "SK",
  "Natus Vincere": "NAVI", "Team BDS": "BDS", "FUT Esports": "FUT",
};
const PALETTE = ["#1e90ff", "#0a2a5e", "#0d7a3d", "#8f1d1d", "#7a3fd1", "#c9a227", "#d11f2d", "#e8730c", "#0ea5a5", "#e11d74", "#65a30d", "#2563eb", "#9333ea", "#dc2626", "#0891b2", "#ca8a04", "#4d7c0f", "#be185d", "#0369a1", "#b45309", "#15803d", "#6d28d9", "#9f1239", "#0f766e"];
function tagFor(teamId, name) {
  if (TAG_OVERRIDES[teamId]) return TAG_OVERRIDES[teamId];
  if (KNOWN_TAGS[name]) return KNOWN_TAGS[name];
  const words = name.replace(/[^A-Za-z0-9 ]/g, "").split(/\s+/).filter(Boolean);
  let tag = words.slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  if (tag.length < 2) tag = (name.slice(0, 3) || "T").toUpperCase();
  return tag;
}
function colorFor(tag) {
  let h = 0;
  for (const c of tag) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

// ---------- per-game accumulator ----------
const MAX_CLOCK = 7200; // a LoL game never runs past 2h; anything above is a bogus clock
const ANCHORS = [200, 300, 420, 600, 900, 1200, 1500];
const OBJ_MAP = {
  "player-completed-slayVoidGrub": ["grub", null],
  "player-completed-slayRiftHerald": ["herald", null],
  "player-completed-slayBaron": ["baron", null],
  "player-completed-slayVoraciousAtakhan": ["atakhan", null],
  "player-completed-slayOceanDrake": ["dragon", "ocean"],
  "player-completed-slayInfernalDrake": ["dragon", "infernal"],
  "player-completed-slayHextechDrake": ["dragon", "hextech"],
  "player-completed-slayCloudDrake": ["dragon", "cloud"],
  "player-completed-slayMountainDrake": ["dragon", "mountain"],
  "player-completed-slayChemtechDrake": ["dragon", "chemtech"],
};

function newGameAcc(meta) {
  return {
    meta,
    draft: { blue: { picks: [], bans: [] }, red: { picks: [], bans: [] } },
    kills: [], objectives: [], towers: [], towerSeen: new Set(),
    goldSnaps: [], // {t, blue, red}
    playerPos: new Map(), // playerId -> [{t,x,y}]
    playerMoney: new Map(), // playerId -> latest {t, total}
    maxClock: 0,
    seenClock: false,
  };
}

const games = [];
const inters = []; // pass-1 intermediates; resolved to `games` in pass 2
const stats = {
  seriesStreamed: 0, envelopes: 0, events: 0,
  gamesFinalized: 0, gamesSkippedNoWinner: 0, gamesSkippedNoRoster: 0,
  killsKept: 0, killsNoPos: 0, towersKept: 0, objectivesKept: 0,
  roleClean: 0, roleMessy: 0, roleNoData: 0, draftPicksUnresolved: 0,
};

function medianPos(points) {
  if (!points.length) return null;
  const xs = points.map((p) => p.x).sort((a, b) => a - b);
  const ys = points.map((p) => p.y).sort((a, b) => a - b);
  const mid = (arr) => arr.length % 2 ? arr[(arr.length - 1) / 2] : (arr[arr.length / 2 - 1] + arr[arr.length / 2]) / 2;
  return { x: Math.round(mid(xs)), y: Math.round(mid(ys)) };
}

// Role zone with a TIGHT mid band. The shared zoneOf() mid band (|x-y|<2600)
// is too fat for role inference: botside-jungle spots like (2586,4736) land
// in it. Mid lane proper is |x-y|<1200 in the middle of the map.
function roleZone(x, y) {
  if (x < 4200 && y > 10800) return "top";
  if (x > 10800 && y < 4200) return "bot";
  if (Math.abs(x - y) < 1200 && x >= 4200 && x <= 10800) return "mid";
  return "jungle";
}

function rolesForWindow(acc, t0, t1) {
  // Returns Map playerId -> role, plus a clean flag (1 top / 1 jungle / 1 mid /
  // 1 bot / 1 support per team).
  const roster = rosters.get(acc.meta.id) || [];
  const roles = new Map();
  const byTeam = {};
  for (const p of roster) (byTeam[p.teamId] = byTeam[p.teamId] || []).push(p);
  let clean = true;
  for (const [teamId, players] of Object.entries(byTeam)) {
    const zoneRoles = new Map();
    for (const p of players) {
      const pts = (acc.playerPos.get(p.playerId) || []).filter((q) => q.t >= t0 && q.t <= t1);
      const med = medianPos(pts);
      if (!med) { zoneRoles.set(p.playerId, null); continue; }
      zoneRoles.set(p.playerId, roleZone(med.x, med.y));
    }
    // Repair: a roaming support is often zoned "jungle" (river/bot-jungle) while
    // the real jungler is also "jungle", leaving support empty. The support
    // earns the least gold on the team: move the lowest-money jungle-zoned
    // player to support.
    const counts0 = { top: 0, jungle: 0, mid: 0, bot: 0, support: 0 };
    for (const p of players) { const r = zoneRoles.get(p.playerId); if (r) counts0[r]++; }
    if (counts0.jungle > 1 && counts0.support === 0) {
      const junglers = players.filter((p) => zoneRoles.get(p.playerId) === "jungle");
      const money = junglers.map((p) => ({ p, m: acc.playerMoney.get(p.playerId)?.total ?? Infinity }));
      money.sort((a, b) => a.m - b.m);
      zoneRoles.set(money[0].p.playerId, "support");
    }
    // Split the two bot-lane players into bot/support by money near 14:00.
    // (If the support was already repaired from the jungle, only the ADC is
    // left zoned "bot" — that is fine, not a failure.)
    const bots = players.filter((p) => zoneRoles.get(p.playerId) === "bot");
    if (bots.length === 2) {
      const money = bots.map((p) => ({ p, m: acc.playerMoney.get(p.playerId)?.total ?? Infinity }));
      money.sort((a, b) => a.m - b.m);
      zoneRoles.set(money[0].p.playerId, "support");
      zoneRoles.set(money[1].p.playerId, "bot");
    } else if (bots.length > 2) {
      clean = false;
    }
    const counts = { top: 0, jungle: 0, mid: 0, bot: 0, support: 0 };
    for (const p of players) {
      const r = zoneRoles.get(p.playerId);
      if (!r) { clean = false; continue; }
      counts[r]++;
      roles.set(p.playerId, r);
    }
    if (!(counts.top === 1 && counts.jungle === 1 && counts.mid === 1 && counts.bot === 1 && counts.support === 1)) clean = false;
  }
  return { roles, clean };
}

function inferRoles(acc) {
  // Try several early windows; the first that yields a clean 1-1-1-2 per team
  // wins. Early snapshots are sparse (first in-game snapshot ~207s) and a
  // single window can catch a jungler mid-gank or a roaming support.
  // NOTE: windows must end before the first Voidgrub fight (~360s), when all
  // ten players converge on the grubs pit and positions stop meaning lanes.
  const windows = [[180, 300], [180, 240], [200, 300]];
  let best = null;
  for (const [t0, t1] of windows) {
    const r = rolesForWindow(acc, t0, t1);
    if (process.env.RIFT_DEBUG) {
      const roster = rosters.get(acc.meta.id) || [];
      const desc = roster.map((p) => `${p.charName}:${r.roles.get(p.playerId) || "?"}`).join(" ");
      console.log(`  [debug] game ${acc.meta.id.slice(0, 8)} window [${t0},${t1}] clean=${r.clean} ${desc}`);
    }
    if (r.clean) return r;
    if (!best) best = r;
  }
  return best || { roles: new Map(), clean: false };
}

function finalizeGame(acc) {
  const meta = acc.meta;
  if (!meta.winnerId) { stats.gamesSkippedNoWinner++; return null; }
  const roster = rosters.get(meta.id) || [];
  if (roster.length < 10) { stats.gamesSkippedNoRoster++; return null; }
  const { roles, clean } = inferRoles(acc);
  if (roles.size === 0) { stats.roleNoData++; return null; }
  if (clean) stats.roleClean++; else stats.roleMessy++;

  const blueId = meta.team1Side === "blue" ? meta.team1Id : meta.team2Id;
  const redId = blueId === meta.team1Id ? meta.team2Id : meta.team1Id;

  // Draft stays raw (champions per side); roles resolve in pass 2 (resolveGame)
  // via the champion prior, with position roles as fallback.

  // Collapse Voidgrub spawns: one spawn = 3 grubs, often split 2-1 between
  // teams and sometimes contested for 2+ minutes. Group consecutive grubs
  // with gaps <= 150s into one objective, attributed to the majority team
  // (tie -> the team of the first grub).
  const objectives = [];
  const sortedObj = [...acc.objectives].sort((a, b) => a.t - b.t);
  let grubGroup = null;
  const flushGrubs = () => {
    if (!grubGroup) return;
    const counts = {};
    for (const g of grubGroup) counts[g.teamId] = (counts[g.teamId] || 0) + 1;
    const teamId = Object.entries(counts).sort((a, b) => b[1] - a[1] || grubGroup.findIndex((g) => g.teamId === a[0]) - grubGroup.findIndex((g) => g.teamId === b[0]))[0][0];
    objectives.push({ t: grubGroup[0].t, type: "grub", subtype: null, teamId });
    grubGroup = null;
  };
  for (const o of sortedObj) {
    if (o.type === "grub") {
      if (!grubGroup) grubGroup = [o];
      else if (o.t - grubGroup[grubGroup.length - 1].t <= 150) grubGroup.push(o);
      else { flushGrubs(); grubGroup = [o]; }
    } else {
      flushGrubs();
      objectives.push(o);
    }
  }
  flushGrubs();
  objectives.sort((a, b) => a.t - b.t);

  // Kills stay raw (player ids); roles map in pass 2 (resolveGame).

  // Gold: 5-min samples from snapshots (latest snapshot <= mark).
  const snaps = [...acc.goldSnaps].sort((a, b) => a.t - b.t);
  const gold = [];
  // Duration: the max sane clock, but never less than the last real event
  // (a game whose clocks are all missing still lasted until its last kill),
  // capped at 2h so one bogus clock can't explode the gold series.
  const lastEventT = Math.max(0, ...acc.kills.map((k) => k.t), ...acc.objectives.map((o) => o.t), ...acc.goldSnaps.map((s) => s.t));
  const durationS = Math.min(Math.max(acc.maxClock, lastEventT, 60), MAX_CLOCK);
  for (let m = 0; m * 60 <= durationS; m += 5) {
    const t = m * 60;
    let s = null;
    for (const snap of snaps) { if (snap.t <= t) s = snap; else break; }
    if (!s) s = snaps[0];
    if (!s) break;
    gold.push({ t, blueDiff: s.blue - s.red });
  }

  // Jungler positions resolve in pass 2 (resolveGame), once final roles exist.

  const series = seriesMeta.get(meta.seriesId);
  return {
    meta, blueId, redId, winnerId: meta.winnerId, durationS,
    date: (meta.startedAt || "").slice(0, 10),
    patch: meta.patch || "?",
    event: series ? (series.stage ? `${series.event} · ${series.stage}` : series.event) : "?",
    draftRaw: acc.draft, killsRaw: acc.kills, objectives, towers: acc.towers, gold,
    playerPos: acc.playerPos, rolesPos: roles, cleanPos: clean, roster,
  };
}

// Champion -> role prior, built from position-clean games only.
// A champion needs >= 5 votes with >= 80% agreement to earn a prior.
function buildPrior(inters) {
  const votes = new Map(); // champ -> {role: count}
  let cleanGames = 0;
  for (const inter of inters) {
    if (!inter.cleanPos) continue;
    cleanGames++;
    for (const p of inter.roster) {
      const r = inter.rolesPos.get(p.playerId);
      if (!r) continue;
      const m = votes.get(p.charName) || {};
      m[r] = (m[r] || 0) + 1;
      votes.set(p.charName, m);
    }
  }
  const prior = new Map();
  for (const [champ, counts] of votes) {
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const [role, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    if (total >= 5 && n / total >= 0.8) prior.set(champ, { role, votes: total, share: Math.round((n / total) * 100) });
  }
  console.log(`champion prior: ${prior.size} champions from ${cleanGames} clean games`);
  const ambiguous = [...votes.entries()].filter(([champ]) => !prior.has(champ)).map(([champ, counts]) => `${champ} ${JSON.stringify(counts)}`);
  if (ambiguous.length) console.log(`ambiguous champions (position fallback): ${ambiguous.slice(0, 25).join("; ")}${ambiguous.length > 25 ? ` (+${ambiguous.length - 25} more)` : ""}`);
  return prior;
}

// Pass 2: resolve a game's final roles through a per-team constraint
// assignment (src/roles.mjs): the champion prior is the strong signal, the
// early-position role the weak tiebreaker, exactly one player per role.
// The old per-player lookup handed out three mids in lane-swap games
// (56103869) and the wholesale position fallback was wrong in exactly those
// games, so both are gone. No role is ever "unknown" anymore: a player with
// no signal at all still takes the leftover role.
function resolveGame(inter, prior) {
  const roles = new Map();
  const byTeam = {};
  for (const p of inter.roster) (byTeam[p.teamId] = byTeam[p.teamId] || []).push(p);
  for (const [teamId, players] of Object.entries(byTeam)) {
    const assigned = assignRoles(players.map((p) => ({
      playerId: p.playerId,
      prior: prior.get(p.charName) || null,
      position: inter.rolesPos.get(p.playerId) || null,
    })));
    for (const [playerId, role] of assigned) {
      roles.set(playerId, role);
      const p = players.find((q) => q.playerId === playerId);
      const pr = prior.get(p.charName);
      if (pr && pr.role !== role) stats.rolePriorOverridden = (stats.rolePriorOverridden || 0) + 1;
      const pos = inter.rolesPos.get(playerId);
      if (pos && pos !== role) stats.rolePositionOverridden = (stats.rolePositionOverridden || 0) + 1;
    }
  }
  stats.roleFinalValid = (stats.roleFinalValid || 0) + 1;
  const charToRole = new Map();
  for (const p of inter.roster) {
    const r = roles.get(p.playerId);
    if (r && r !== "unknown") charToRole.set(p.charName, r);
  }
  const draft = { blue: { picks: [], bans: [] }, red: { picks: [], bans: [] } };
  for (const side of ["blue", "red"]) {
    for (const champ of inter.draftRaw[side].picks) {
      const role = charToRole.get(champ) || null;
      if (!role) stats.draftPicksUnresolved++;
      draft[side].picks.push({ role: role || "unknown", champion: champ });
    }
    draft[side].bans = [...inter.draftRaw[side].bans];
  }
  const kills = inter.killsRaw.map((k) => ({
    t: k.t, killerTeamId: k.killerTeamId,
    killerRole: roles.get(k.killerId) || "unknown",
    victimTeamId: k.victimTeamId,
    victimRole: roles.get(k.victimId) || "unknown",
    x: k.x, y: k.y,
    assists: (k.assistIds || []).map((id) => roles.get(id)).filter((r) => r && r !== "unknown"),
  }));
  const positions = [];
  const junglers = inter.roster.filter((p) => roles.get(p.playerId) === "jungle");
  for (const j of junglers) {
    const pts = inter.playerPos.get(j.playerId) || [];
    for (const anchor of ANCHORS) {
      const near = pts.filter((q) => Math.abs(q.t - anchor) <= 120);
      if (!near.length) continue;
      const best = near.reduce((a, b) => (Math.abs(b.t - anchor) < Math.abs(a.t - anchor) ? b : a));
      positions.push({ t: best.t, teamId: j.teamId, role: "jungle", x: best.x, y: best.y });
    }
  }
  return {
    id: inter.meta.id, date: inter.date, patch: inter.patch, event: inter.event,
    blueId: inter.blueId, redId: inter.redId, winnerId: inter.winnerId, durationS: inter.durationS,
    draft, kills, objectives: inter.objectives, towers: inter.towers, gold: inter.gold, positions,
  };
}

async function streamSeries(seriesRow) {
  const file = join(DATA_DIR, seriesRow.file);
  if (!existsSync(file)) { console.warn("missing file", file); return; }
  const accs = new Map(); // game_id -> acc
  let currentGameId = null;
  let lastClock = 0;

  const rl = createInterface({ input: createReadStream(file).pipe(createZstdDecompress()) });
  for await (const line of rl) {
    let env;
    try { env = JSON.parse(line); } catch { continue; }
    stats.envelopes++;
    for (const ev of env.events || []) {
      stats.events++;
      // --- game + clock tracking ---
      const ssGame = ev.seriesState?.games?.[0] || ev.seriesStateDelta?.games?.[0];
      if (ssGame?.id) {
        currentGameId = ssGame.id;
        const c = ssGame.clock?.currentSeconds;
        if (typeof c === "number" && c >= 0 && c <= MAX_CLOCK) lastClock = c;
        else if (typeof c === "number") stats.clocksIgnored = (stats.clocksIgnored || 0) + 1;
      }
      if (ev.actor?.type === "game" && ev.actor.id) {
        currentGameId = ev.actor.id;
        const c = ev.actor.state?.clock?.currentSeconds;
        if (typeof c === "number" && c >= 0 && c <= MAX_CLOCK) lastClock = c;
        else if (typeof c === "number") stats.clocksIgnored = (stats.clocksIgnored || 0) + 1;
      }
      if (!currentGameId || !validGames.has(currentGameId)) continue;
      let acc = accs.get(currentGameId);
      if (!acc) { acc = newGameAcc(validGames.get(currentGameId)); accs.set(currentGameId, acc); }
      if (lastClock > 0) { acc.maxClock = Math.max(acc.maxClock, lastClock); acc.seenClock = true; }
      const t = lastClock;

      const actorTeam = ev.actor?.state?.teamId || ev.actor?.state?.game?.teamId || null;
      const type = ev.type;

      // --- game-actor snapshots: gold + positions + money ---
      if (ev.actor?.type === "game" && ev.actor.state?.teams) {
        const teams = ev.actor.state.teams;
        const meta = acc.meta;
        const blueId = meta.team1Side === "blue" ? meta.team1Id : meta.team2Id;
        const redId = blueId === meta.team1Id ? meta.team2Id : meta.team1Id;
        const byId = Object.fromEntries(teams.map((tm) => [String(tm.id), tm]));
        if (byId[blueId] && byId[redId] && t >= 0) {
          acc.goldSnaps.push({ t, blue: byId[blueId].money ?? 0, red: byId[redId].money ?? 0 });
        }
        for (const tm of teams) {
          for (const pl of tm.players || []) {
            if (!pl.position) continue;
            const list = acc.playerPos.get(String(pl.id)) || [];
            list.push({ t, x: pl.position.x, y: pl.position.y });
            acc.playerPos.set(String(pl.id), list);
            if (typeof pl.totalMoneyEarned === "number" && t >= 600 && t <= 1000) {
              acc.playerMoney.set(String(pl.id), { t, total: pl.totalMoneyEarned });
            }
          }
        }
        continue;
      }

      // --- draft ---
      if (type === "team-picked-character" || type === "team-banned-character") {
        const teamId = String(ev.actor?.id || "");
        const side = ev.actor?.state?.side || null;
        const champ = ev.target?.state?.name || ev.target?.stateDelta?.name;
        if (!teamId || !side || !champ) continue;
        const draftSide = acc.draft[side];
        if (!draftSide) continue;
        if (type === "team-picked-character") {
          if (!draftSide.picks.includes(champ)) draftSide.picks.push(champ);
        } else if (!draftSide.bans.includes(champ)) draftSide.bans.push(champ);
        continue;
      }

      // --- kills ---
      if (type === "player-killed-player") {
        const killerId = String(ev.actor?.id || "");
        const victimId = String(ev.target?.id || "");
        const killerTeam = ev.actor?.state?.teamId ? String(ev.actor.state.teamId) : null;
        const victimTeam = ev.target?.state?.teamId ? String(ev.target.state.teamId) : null;
        const assists = (ev.actor?.state?.game?.killAssistsReceivedFromPlayer || []).map((a) => String(a.playerId));
        const kp = ev.actor?.state?.game?.position || null;
        const vp = ev.target?.state?.game?.position || null;
        const pos = kp || vp;
        if (!killerId || !victimId || !killerTeam || !victimTeam || !pos) { stats.killsNoPos++; continue; }
        acc.kills.push({ t, killerId, victimId, killerTeamId: killerTeam, victimTeamId: victimTeam, assistIds: assists, x: pos.x, y: pos.y });
        stats.killsKept++;
        continue;
      }

      // --- objectives (grubs collapse into spawn groups at finalize) ---
      if (OBJ_MAP[type]) {
        const [oType, subtype] = OBJ_MAP[type];
        if (!actorTeam) continue;
        acc.objectives.push({ t, type: oType, subtype, teamId: String(actorTeam) });
        stats.objectivesKept++;
        continue;
      }

      // --- towers ---
      if (type === "player-destroyed-tower" || type === "team-destroyed-tower") {
        const towerId = ev.target?.id || "";
        const m = /^([a-z]+)-turret-(top|mid|bot)-(\d+)$/.exec(towerId);
        if (!m || !actorTeam) continue;
        if (acc.towerSeen.has(towerId)) continue;
        acc.towerSeen.add(towerId);
        acc.towers.push({ t, teamId: String(actorTeam), lane: m[2], tier: parseInt(m[3], 10) });
        stats.towersKept++;
        continue;
      }
    }
  }
  stats.seriesStreamed++;
  for (const acc of accs.values()) {
    const g = finalizeGame(acc);
    if (g) { inters.push(g); stats.gamesFinalized++; }
  }
}

// ---------- run ----------
const t0 = Date.now();
for (const s of seriesToRun) {
  await streamSeries(s);
  if (stats.seriesStreamed % 100 === 0) console.log(`... ${stats.seriesStreamed} series, ${inters.length} games, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}
console.log(`streamed ${stats.seriesStreamed} series in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
console.log("stats (pass 1):", JSON.stringify(stats, null, 1));

// Pass 2: champion prior + role resolution.
const prior = buildPrior(inters);
for (const inter of inters) games.push(resolveGame(inter, prior));
console.log(`resolved ${games.length} games (final roles valid 1-1-1-2: ${stats.roleFinalValid || 0}; prior overridden on ${stats.rolePriorOverridden || 0} players, position overridden on ${stats.rolePositionOverridden || 0} players; bogus clocks ignored: ${stats.clocksIgnored || 0})`);

games.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

// Teams with >= MIN_GAMES.
const gameCounts = {};
for (const g of games) {
  gameCounts[g.blueId] = (gameCounts[g.blueId] || 0) + 1;
  gameCounts[g.redId] = (gameCounts[g.redId] || 0) + 1;
}
const usedTags = new Map();
const teams = Object.entries(gameCounts)
  .filter(([, n]) => n >= MIN_GAMES)
  .map(([teamId, n]) => {
    let tag = tagFor(teamId, teamName.get(teamId) || teamId);
    if (usedTags.has(tag) && usedTags.get(tag) !== teamId) {
      // Collision: disambiguate with the team name's second word initial.
      const name = teamName.get(teamId) || "";
      const words = name.replace(/[^A-Za-z0-9 ]/g, "").split(/\s+/).filter(Boolean);
      tag = (words[0]?.[0] || "T") + (words[1]?.[0] || "") + (words[2]?.[0] || "");
      tag = tag.toUpperCase();
    }
    usedTags.set(tag, teamId);
    return { id: teamId, name: teamName.get(teamId) || teamId, tag, color: colorFor(tag), n };
  })
  .sort((a, b) => b.n - a.n);
console.log(`teams >= ${MIN_GAMES} games: ${teams.length}`);
for (const t of teams) console.log(`  ${t.tag} ${t.name} n=${t.n}`);

const pack = buildPack(teams, games);
const dates = games.map((g) => g.date).filter(Boolean).sort();
const metaBase = {
  label: "REAL GRID DATA",
  source: "Official GRID League of Legends feed (cloud9esports/stl-hackathon-2026-grid-starter), aggregated by tools/etl-grid.mjs. Licensed for hackathon use only; data files are NOT redistributed.",
  generated: new Date().toISOString(),
  games: games.length,
  teams: teams.map((t) => t.id),
  leagues: "LCK / LEC / LTA North / LTA South / LCS",
  dateRange: dates.length ? `${dates[0]}..${dates[dates.length - 1]}` : null,
  minGamesPerTeam: MIN_GAMES,
};
mkdirSync(OUT_DIR, { recursive: true });
// Shipped games omit towers: buildPack already aggregated them into the
// profiles, and the app never reads per-game towers at runtime. Minified:
// pretty-printing the gold series alone used to cost ~80 MB.
const shippedGames = games.map(({ towers, ...g }) => g);
writeFileSync(join(OUT_DIR, "games.json"), JSON.stringify({ meta: metaBase, games: shippedGames }));
writeFileSync(join(OUT_DIR, "profiles.json"), JSON.stringify({ meta: metaBase, teams: pack.teams, league: pack.league }));
const mb = (p) => (statSync(p).size / 1e6).toFixed(1);
console.log(`wrote ${OUT_DIR}/games.json (${games.length} games, ${mb(join(OUT_DIR, "games.json"))} MB) + profiles.json (${pack.teams.length} teams, ${mb(join(OUT_DIR, "profiles.json"))} MB)`);
