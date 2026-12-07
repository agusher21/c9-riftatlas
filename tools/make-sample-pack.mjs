// RiftAtlas — sample data pack generator.
// Builds a clearly-labelled SAMPLE dataset modelled on the real GRID LoL schema
// (see RESEARCH.md §2.2). Every stat in the app is computed from these generated
// games by src/analytics.mjs — nothing is hand-written. Real GRID data, when the
// ETL (tools/etl-grid.mjs) runs, replaces this pack with the same shape.
// Usage: node tools/make-sample-pack.mjs  -> writes app/data/games.json + app/data/profiles.json

import { writeFileSync, mkdirSync } from "node:fs";
import { buildPack, zoneOf } from "../src/analytics.mjs";

// Deterministic RNG so the pack is reproducible. `rand` is re-seeded per validation attempt.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rand = mulberry32(20261208);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const jitter = (v, amt) => v + (rand() * 2 - 1) * amt;

export const TEAMS = [
  { id: "C9", name: "Cloud9 Kia", tag: "C9", color: "#1e90ff",
    style: { grubs: 0.5, dragon: 0.55, aggression: 0.55, scuttleTop: 0.5, gankTop: 0.35, gankMid: 0.3, gankBot: 0.35, towerTop: 0.4, rotation: 0.65, late: 0.55, strength: 0.58 } },
  { id: "TL", name: "Team Liquid", tag: "TL", color: "#0a2a5e",
    style: { grubs: 0.72, dragon: 0.35, aggression: 0.6, scuttleTop: 0.62, gankTop: 0.45, gankMid: 0.25, gankBot: 0.3, towerTop: 0.45, rotation: 0.6, late: 0.5, strength: 0.6 } },
  { id: "FLY", name: "FlyQuest", tag: "FLY", color: "#0d7a3d",
    style: { grubs: 0.3, dragon: 0.74, aggression: 0.5, scuttleTop: 0.32, gankTop: 0.25, gankMid: 0.3, gankBot: 0.45, towerTop: 0.3, rotation: 0.5, late: 0.8, strength: 0.62 } },
  { id: "100T", name: "100 Thieves", tag: "100T", color: "#8f1d1d",
    style: { grubs: 0.55, dragon: 0.5, aggression: 0.85, scuttleTop: 0.55, gankTop: 0.4, gankMid: 0.35, gankBot: 0.25, towerTop: 0.5, rotation: 0.7, late: 0.35, strength: 0.55 } },
  { id: "SR", name: "Shopify Rebellion", tag: "SR", color: "#7a3fd1",
    style: { grubs: 0.45, dragon: 0.5, aggression: 0.35, scuttleTop: 0.45, gankTop: 0.3, gankMid: 0.25, gankBot: 0.45, towerTop: 0.35, rotation: 0.4, late: 0.85, strength: 0.5 } },
  { id: "DIG", name: "Dignitas", tag: "DIG", color: "#c9a227",
    style: { grubs: 0.6, dragon: 0.45, aggression: 0.55, scuttleTop: 0.65, gankTop: 0.55, gankMid: 0.25, gankBot: 0.2, towerTop: 0.65, rotation: 0.55, late: 0.5, strength: 0.52 } },
  { id: "SEN", name: "Sentinels", tag: "SEN", color: "#d11f2d",
    style: { grubs: 0.5, dragon: 0.55, aggression: 0.6, scuttleTop: 0.5, gankTop: 0.3, gankMid: 0.4, gankBot: 0.3, towerTop: 0.35, rotation: 0.75, late: 0.55, strength: 0.56 } },
  { id: "DSG", name: "Disguised", tag: "DSG", color: "#e8730c",
    style: { grubs: 0.5, dragon: 0.5, aggression: 0.9, scuttleTop: 0.5, gankTop: 0.35, gankMid: 0.35, gankBot: 0.3, towerTop: 0.4, rotation: 0.5, late: 0.4, strength: 0.45 } },
];

const JUNGLE_CHAMPS = ["Sejuani", "Vi", "Xin Zhao", "Maokai", "Wukong", "Skarner", "Pantheon", "Naafiri", "Kindred", "Nocturne"];
const LANERS = {
  top: ["Renekton", "Gnar", "Jayce", "K'Sante", "Aurora", "Rumble"],
  mid: ["Azir", "Orianna", "Ahri", "Corki", "Taliyah", "Annie"],
  bot: ["Caitlyn", "Kai'Sa", "Varus", "Jinx", "Aphelios", "Lucian"],
  support: ["Nautilus", "Rell", "Renata Glasc", "Neeko", "Alistar", "Rakan"],
};
const ALL_CHAMPS = [...JUNGLE_CHAMPS, ...LANERS.top, ...LANERS.mid, ...LANERS.bot, ...LANERS.support];

// Rift coordinates: x 0..15000 left->right, y 0..15000 bottom->top.
// Lane anchor points for kills/positions.
const LANE_POINTS = {
  top: { x: 2600, y: 12400, sx: 800, sy: 800 },
  mid: { x: 7500, y: 7500, sx: 1100, sy: 1100 },
  bot: { x: 11800, y: 2400, sx: 700, sy: 700 },
  "topside-jungle": { x: 4200, y: 10800, sx: 1600, sy: 1600 },
  "botside-jungle": { x: 10800, y: 4200, sx: 1600, sy: 1600 },
  river: { x: 7500, y: 7500, sx: 2600, sy: 2600 },
};
function pointIn(zone) {
  const z = LANE_POINTS[zone];
  return {
    x: Math.round(clamp(z.x + (rand() * 2 - 1) * z.sx, 400, 14600)),
    y: Math.round(clamp(z.y + (rand() * 2 - 1) * z.sy, 400, 14600)),
  };
}

function genDraft(teamA, teamB) {
  const mkSide = () => {
    const picks = [
      { role: "top", champion: pick(LANERS.top) },
      { role: "jungle", champion: pick(JUNGLE_CHAMPS) },
      { role: "mid", champion: pick(LANERS.mid) },
      { role: "bot", champion: pick(LANERS.bot) },
      { role: "support", champion: pick(LANERS.support) },
    ];
    const bans = [];
    const pool = [...ALL_CHAMPS];
    for (let i = 0; i < 5; i++) bans.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
    return { picks, bans };
  };
  return { blue: mkSide(), red: mkSide() };
}

function genGame(id, teamA, teamB, date) {
  const blueFirst = rand() < 0.5;
  const blue = blueFirst ? teamA : teamB;
  const red = blueFirst ? teamB : teamA;
  const strengthDiff = blue.style.strength - red.style.strength;
  const blueWinP = clamp(0.5 + strengthDiff + (rand() * 2 - 1) * 0.12, 0.15, 0.85);
  const blueWon = rand() < blueWinP;
  const winner = blueWon ? blue : red;
  const durationS = Math.round(1440 + rand() * 840); // 24–38 min

  const draft = genDraft(blue, red);
  const kills = [];
  const objectives = [];
  const towers = [];
  const gold = [];
  const positions = [];

  // Kill generation: per-team buckets so style knobs actually drive the output.
  // Early kills (t <= 840) scale with aggression; late kills scale with late-game strength.
  // Pro average is ~12-14 total kills/game, ~2-3 per team before 14:00.
  const earlyKillsFor = (team) => Math.max(0, Math.round((0.8 + team.style.aggression * 3) * (0.8 + rand() * 0.4)));
  const lateKillsFor = (team) => Math.max(0, Math.round((2.2 + team.style.late * 3) * (0.8 + rand() * 0.4)));
  const mkKill = (t, killerTeam) => {
    const victimTeam = killerTeam === blue ? red : blue;
    // Lane: early kills skew to the killer's gank lane; later kills to river/mid.
    let zone;
    const r = rand();
    if (t <= 840) {
      const s = killerTeam.style;
      if (r < s.gankTop) zone = "top";
      else if (r < s.gankTop + s.gankMid) zone = "mid";
      else zone = "bot";
    } else {
      zone = r < 0.45 ? "river" : r < 0.65 ? "mid" : r < 0.82 ? "top" : "bot";
    }
    const p = pointIn(zone);
    const killerRole = rand() < 0.35 ? "jungle" : pick(["top", "mid", "bot", "support"]);
    return {
      t: Math.round(t), killerTeamId: killerTeam.id, killerRole,
      victimTeamId: victimTeam.id, victimRole: pick(["top", "jungle", "mid", "bot", "support"]),
      x: p.x, y: p.y, assists: killerRole === "jungle" ? [] : (rand() < 0.4 ? ["jungle"] : []),
    };
  };
  for (const team of [blue, red]) {
    const nEarly = earlyKillsFor(team);
    for (let i = 0; i < nEarly; i++) kills.push(mkKill(120 + rand() * 720, team));
    const nLate = lateKillsFor(team);
    for (let i = 0; i < nLate; i++) kills.push(mkKill(840 + rand() * (durationS - 960), team));
  }
  kills.sort((a, b) => a.t - b.t);

  // Objectives: grubs ~6:00, dragon ~5:30/11:00/16:30, herald ~14:30, baron 25:00+.
  const obj = (type, t, team) => objectives.push({ t: Math.round(t), type, subtype: type === "dragon" ? pick(["infernal", "ocean", "mountain", "cloud", "hextech", "chemtech"]) : null, teamId: team.id });
  const firstGrubTeam = rand() < (blue.style.grubs / (blue.style.grubs + red.style.grubs)) ? blue : red;
  obj("grub", 360 + rand() * 60, firstGrubTeam);
  if (rand() < 0.7) obj("grub", 900 + rand() * 120, rand() < 0.5 ? blue : red);
  let dT = 330 + rand() * 180;
  while (dT < durationS - 300) {
    obj("dragon", dT, rand() < (blue.style.dragon / (blue.style.dragon + red.style.dragon)) ? blue : red);
    dT += 300 + rand() * 120;
  }
  if (durationS > 900) obj("herald", 870 + rand() * 120, rand() < 0.5 ? blue : red);
  let bT = 1500 + rand() * 180;
  while (bT < durationS - 120) {
    obj("baron", bT, rand() < 0.5 ? blue : red);
    bT += 420 + rand() * 240;
  }
  objectives.sort((a, b) => a.t - b.t);

  // Towers: first tower ~9-13 min; total by tower focus.
  const towerCount = Math.round(3 + rand() * 5);
  for (let i = 0; i < towerCount; i++) {
    const t = Math.round(540 + Math.pow(rand(), 1.2) * (durationS - 700));
    const team = rand() < 0.5 ? blue : red;
    towers.push({ t, teamId: team.id, lane: pick(["top", "mid", "bot"]), tier: 1 + Math.floor(rand() * 2) });
  }
  towers.sort((a, b) => a.t - b.t);

  // Gold trajectory: early edge from aggression/strength, drift by late scaling.
  const earlyEdge = (blue.style.aggression - red.style.aggression) * 900 + (blue.style.strength - red.style.strength) * 1500;
  const lateEdge = (blue.style.late - red.style.late) * 1800;
  for (let m = 0; m <= Math.floor(durationS / 60); m += 5) {
    const frac = m / (durationS / 60);
    const diff = Math.round(earlyEdge * (1 - frac * 0.5) + lateEdge * frac + jitter(0, 350));
    gold.push({ t: m * 60, blueDiff: diff });
  }

  // Jungler position samples: fixed anchors + phase samples.
  const anchors = [95, 150, 200, 900, 1200, 1500];
  for (const anchor of anchors) {
    if (anchor > durationS) continue;
    for (const team of [blue, red]) {
      // Early anchors: jungler near own jungle quadrant by scuttle side; later: river/mid by rotation.
      let zone;
      if (anchor <= 200) {
        zone = rand() < team.style.scuttleTop ? "topside-jungle" : "botside-jungle";
      } else if (anchor < 1000) {
        zone = rand() < team.style.rotation ? "river" : (rand() < 0.5 ? "topside-jungle" : "botside-jungle");
      } else {
        zone = rand() < team.style.rotation ? "river" : pick(["top", "mid", "bot"]);
      }
      const p = pointIn(zone);
      positions.push({ t: Math.round(anchor + jitter(0, 40)), teamId: team.id, role: "jungle", x: p.x, y: p.y });
    }
  }

  return {
    id, date, patch: "26.3", event: "LCS Split 1 2026",
    blueId: blue.id, redId: red.id, winnerId: winner.id, durationS,
    draft, kills, objectives, towers, gold, positions,
  };
}

function buildSamplePack() {
  const games = [];
  let gid = 1;
  const startDate = new Date("2026-01-24T00:00:00Z").getTime();
  // Round-robin-ish: each team plays ~24 games vs random opponents.
  const opponents = TEAMS.map((t) => t.id);
  const pairCounts = {};
  for (const team of TEAMS) {
    const target = 28;
    let played = games.filter((g) => g.blueId === team.id || g.redId === team.id).length;
    while (played < target) {
      const opp = pick(TEAMS.filter((t) => t.id !== team.id));
      const key = [team.id, opp.id].sort().join("-");
      pairCounts[key] = (pairCounts[key] || 0) + 1;
      if (pairCounts[key] > 8) continue; // cap repeats per pairing
      const date = new Date(startDate + Math.floor(rand() * 150) * 86400000).toISOString().slice(0, 10);
      games.push(genGame(`S${String(gid++).padStart(4, "0")}`, team, opp, date));
      played++;
    }
  }
  // Deduplicate: the loop above can double-count pairings (both teams generate the same fixture).
  // Games are unique by id, but the same pairing may appear twice — that is fine (a series has
  // multiple games), so we keep them all. Sort by date.
  games.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  return games;
}

const games = buildSamplePack();
let pack = buildPack(TEAMS, games);

// Validation (Fearless Ledger pattern): the pack must actually reflect the designed
// styles. If a team's computed rates drift too far from its knobs (small-sample noise),
// re-seed and regenerate. Deterministic per seed.
function validatePack(pack) {
  const meanGrubs = TEAMS.reduce((a, t) => a + t.style.grubs, 0) / TEAMS.length;
  const meanStrength = TEAMS.reduce((a, t) => a + t.style.strength, 0) / TEAMS.length;
  const problems = [];
  for (const t of TEAMS) {
    const p = pack.teams.find((x) => x.teamId === t.id);
    const expGrubs = (t.style.grubs / (t.style.grubs + meanGrubs)) * 100;
    const expWr = (0.5 + (t.style.strength - meanStrength)) * 100;
    const expKills = 0.8 + t.style.aggression * 3;
    if (Math.abs(p.firstObjective.grub.rate - expGrubs) > 18) problems.push(`${t.id} grubs ${p.firstObjective.grub.rate}% vs exp ${expGrubs.toFixed(0)}%`);
    if (Math.abs(p.winRate - expWr) > 18) problems.push(`${t.id} WR ${p.winRate}% vs exp ${expWr.toFixed(0)}%`);
    if (Math.abs(p.killsBefore14PerGame - expKills) > 1.0) problems.push(`${t.id} kills<14 ${p.killsBefore14PerGame} vs exp ${expKills.toFixed(1)}`);
  }
  return problems;
}
let seed = 20261208;
let problems = validatePack(pack);
while (problems.length && seed < 20261258) {
  seed++;
  rand = mulberry32(seed);
  const g2 = buildSamplePack();
  const p2 = buildPack(TEAMS, g2);
  const prob2 = validatePack(p2);
  if (prob2.length < problems.length) { games.splice(0, games.length, ...g2); pack = p2; problems = prob2; }
}
if (problems.length) console.warn("WARN pack validation still failing:", problems.join("; "));
else console.log(`pack validated (seed ${seed})`);

mkdirSync(new URL("../app/data", import.meta.url), { recursive: true });
writeFileSync(
  new URL("../app/data/games.json", import.meta.url),
  JSON.stringify({ meta: {
    label: "SAMPLE DATA",
    source: "Modelled on the official GRID League of Legends schema (cloud9esports/stl-hackathon-2026-grid-starter). NOT real GRID data.",
    generated: new Date().toISOString(),
    games: games.length,
    teams: TEAMS.map((t) => t.id),
  }, games }, null, 2),
);
writeFileSync(
  new URL("../app/data/profiles.json", import.meta.url),
  JSON.stringify({ meta: {
    label: "SAMPLE DATA",
    source: "Aggregates computed from the sample games pack by src/analytics.mjs. NOT real GRID data.",
    generated: new Date().toISOString(),
    games: games.length,
  }, teams: pack.teams, league: pack.league }, null, 2),
);

for (const t of pack.teams) {
  console.log(`${t.team.tag} n=${t.n} WR=${t.winRate}% style="${t.style}" grubs=${t.firstObjective.grub.rate}% dragon=${t.firstObjective.dragon.rate}% scuttleTop=${t.scuttleTopRate}% planRules=${t.gamePlan.length}`);
}
console.log(`games=${games.length} -> app/data/games.json + app/data/profiles.json`);
