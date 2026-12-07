// RiftAtlas — pure analytics module (no I/O, no dependencies).
// Shared by: tools/make-sample-pack.mjs (sample data), tools/etl-grid.mjs (real GRID data),
// tests/analytics.test.mjs, and the web app (imported as an ES module).
// Every function is deterministic and works on plain game objects in GRID-shaped schema:
//   Game { id, date, patch, event, blueId, redId, winnerId, durationS,
//          draft: { blue: { picks: [{role, champion}], bans: [champion] },
//                   red:  { picks: [{role, champion}], bans: [champion] } },
//          kills: [{ t, killerTeamId, killerRole, victimTeamId, victimRole, x, y, assists }],
//          objectives: [{ t, type, subtype, teamId }],   // type: dragon|herald|baron|grub|atakhan
//          towers: [{ t, teamId, lane, tier }],
//          gold: [{ t, blueDiff }],                      // gold diff (blue - red) at minute marks
//          positions: [{ t, teamId, role, x, y }] }      // jungler samples; x,y in Rift units 0..15000
// Positions use GRID's coordinate space: x 0..15000 left->right, y 0..15000 bottom->top.
// (Top lane is high-y / low-x; bot lane is low-y / high-x; river runs top-left -> bottom-right.)

export const RIFT = { MIN: 0, MAX: 15000 };

export function zoneOf(x, y) {
  // Pits first (small corner zones).
  if (x > 13200 && y > 13200) return "baron-pit";
  if (x > 13200 && y < 1800) return "dragon-pit";
  if (x < 1800 && y > 13200) return "grubs-pit";
  // Lanes before river: the river diagonal crosses all three lanes, and a kill
  // on a lane crossing is a lane gank to a coach, not a river skirmish.
  if (x < 4200 && y > 10800) return "top-lane";
  if (x > 10800 && y < 4200) return "bot-lane";
  if (Math.abs(x - y) < 2600) return "mid-lane";
  // River band: diagonal from top-left (0,15000) to bottom-right (15000,0).
  if (Math.abs(x + y - 15000) < 2200) return "river";
  // Jungle quadrants.
  if (x < 7500 && y > 7500) return "topside-jungle";
  if (x > 7500 && y < 7500) return "botside-jungle";
  if (x < 7500) return "topside-jungle";
  return "botside-jungle";
}

export function rate(part, whole) {
  if (!whole) return null;
  return Math.round((part / whole) * 1000) / 10; // one decimal, percent
}

export function mean(xs) {
  if (!xs.length) return null;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// First objective of a given type in a game (by time). Returns { t, teamId } or null.
export function firstObjective(game, type) {
  const list = game.objectives.filter((o) => o.type === type).sort((a, b) => a.t - b.t);
  return list.length ? { t: list[0].t, teamId: list[0].teamId } : null;
}

// Which team took the first objective of each type across a team's games.
function firstObjectiveRates(teamId, games) {
  const types = ["grub", "dragon", "herald", "baron"];
  const out = {};
  for (const type of types) {
    let played = 0;
    let took = 0;
    for (const g of games) {
      const first = firstObjective(g, type);
      if (!first) continue;
      played++;
      if (first.teamId === teamId) took++;
    }
    out[type] = { rate: rate(took, played), n: played, took };
  }
  return out;
}

// Gold diff (team perspective) at a given minute mark, interpolated from gold points.
export function goldDiffAt(game, teamId, minute) {
  const target = minute * 60;
  const pts = game.gold;
  if (!pts.length) return null;
  const blue = teamId === game.blueId;
  let before = pts[0];
  let after = pts[pts.length - 1];
  for (const p of pts) {
    if (p.t <= target) before = p;
    if (p.t >= target) { after = p; break; }
  }
  const span = after.t - before.t || 1;
  const w = (target - before.t) / span;
  const diff = before.blueDiff + (after.blueDiff - before.blueDiff) * Math.max(0, Math.min(1, w));
  return Math.round(blue ? diff : -diff);
}

// Jungler position samples for one team in one game, sorted by time.
export function junglerSamples(game, teamId) {
  return game.positions
    .filter((p) => p.teamId === teamId && p.role === "jungle")
    .sort((a, b) => a.t - b.t);
}

// Median jungler position at (or nearest to) a target time, across games.
export function medianJunglerPosition(teamId, games, targetT, windowS = 75) {
  const xs = [];
  const ys = [];
  for (const g of games) {
    const samples = junglerSamples(g, teamId).filter((p) => Math.abs(p.t - targetT) <= windowS);
    if (!samples.length) continue;
    const nearest = samples.reduce((a, b) => (Math.abs(b.t - targetT) < Math.abs(a.t - targetT) ? b : a));
    xs.push(nearest.x);
    ys.push(nearest.y);
  }
  if (!xs.length) return null;
  return { x: Math.round(median(xs)), y: Math.round(median(ys)), n: xs.length };
}

// First gank: first kill before 8:00 with THIS team's jungler as killer or assister.
export function firstGank(game, teamId) {
  const kills = game.kills
    .filter((k) => k.t <= 480 && k.killerTeamId === teamId &&
      (k.killerRole === "jungle" || (k.assists || []).includes("jungle")))
    .sort((a, b) => a.t - b.t);
  if (!kills.length) return null;
  const k = kills[0];
  return { t: k.t, teamId: k.killerTeamId, lane: zoneOf(k.x, k.y), x: k.x, y: k.y };
}

// Objective trade: for each objective a team takes, what did the other team take within +/-150s?
export function tradeProfile(teamId, games) {
  const trades = {}; // "give:dragon|take:grub" -> count
  let grubTakes = 0;
  let grubGiveDragon = 0;
  let dragonTakes = 0;
  let dragonGiveGrub = 0;
  for (const g of games) {
    for (const o of g.objectives) {
      if (o.teamId !== teamId) continue;
      const window = g.objectives.filter(
        (p) => p.teamId !== teamId && p.type !== o.type && Math.abs(p.t - o.t) <= 150,
      );
      for (const w of window) {
        const key = `take:${o.type}|give:${w.type}`;
        trades[key] = (trades[key] || 0) + 1;
      }
      if (o.type === "grub") {
        grubTakes++;
        if (window.some((w) => w.type === "dragon")) grubGiveDragon++;
      }
      if (o.type === "dragon") {
        dragonTakes++;
        if (window.some((w) => w.type === "grub")) dragonGiveGrub++;
      }
    }
  }
  const top = Object.entries(trades)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([key, count]) => ({ key, count }));
  return {
    top,
    grubTakes,
    grubGiveDragonRate: rate(grubGiveDragon, grubTakes),
    dragonTakes,
    dragonGiveGrubRate: rate(dragonGiveGrub, dragonTakes),
  };
}

// Full team profile computed from that team's games.
export function computeTeamProfile(teamId, games, allGames) {
  const teamGames = games.filter((g) => g.blueId === teamId || g.redId === teamId);
  const n = teamGames.length;
  const wins = teamGames.filter((g) => g.winnerId === teamId).length;
  const firstObj = firstObjectiveRates(teamId, teamGames);

  // Kills before 14:00 (per game) and first-blood rate.
  let killsEarly = 0;
  let firstBloods = 0;
  let fbGames = 0;
  for (const g of teamGames) {
    const early = g.kills.filter((k) => k.t <= 840 && k.killerTeamId === teamId);
    killsEarly += early.length;
    const sorted = [...g.kills].sort((a, b) => a.t - b.t);
    if (sorted.length) {
      fbGames++;
      if (sorted[0].killerTeamId === teamId) firstBloods++;
    }
  }

  // First gank lanes.
  const ganks = teamGames.map((g) => firstGank(g, teamId)).filter(Boolean);
  const gankLanes = { "top-lane": 0, "mid-lane": 0, "bot-lane": 0, other: 0 };
  for (const gk of ganks) {
    if (gk.lane in gankLanes) gankLanes[gk.lane]++;
    else gankLanes.other++;
  }
  const gankTimes = ganks.map((g) => g.t);

  // Towers: first tower time + plates proxy (towers taken before 14:00).
  let firstTowerTimes = [];
  let towersEarly = 0;
  for (const g of teamGames) {
    const ours = g.towers.filter((t) => t.teamId === teamId).sort((a, b) => a.t - b.t);
    if (ours.length) firstTowerTimes.push(ours[0].t);
    towersEarly += g.towers.filter((t) => t.teamId === teamId && t.t <= 840).length;
  }

  // Gold at 15 + win rate when ahead/behind at 15.
  const gd15s = teamGames.map((g) => goldDiffAt(g, teamId, 15)).filter((v) => v !== null);
  let aheadWins = 0;
  let aheadN = 0;
  let behindWins = 0;
  let behindN = 0;
  for (const g of teamGames) {
    const gd = goldDiffAt(g, teamId, 15);
    if (gd === null) continue;
    const won = g.winnerId === teamId;
    if (gd >= 0) { aheadN++; if (won) aheadWins++; }
    else { behindN++; if (won) behindWins++; }
  }

  // Phase splits: kills/towers/objectives per phase, per game.
  const phases = {
    early: { from: 0, to: 840 },
    mid: { from: 840, to: 1500 },
    late: { from: 1500, to: 99999 },
  };
  const phaseStats = {};
  for (const [name, { from, to }] of Object.entries(phases)) {
    let kills = 0;
    let deaths = 0;
    let towers = 0;
    let objectives = 0;
    for (const g of teamGames) {
      kills += g.kills.filter((k) => k.t > from && k.t <= to && k.killerTeamId === teamId).length;
      deaths += g.kills.filter((k) => k.t > from && k.t <= to && k.victimTeamId === teamId).length;
      towers += g.towers.filter((t) => t.t > from && t.t <= to && t.teamId === teamId).length;
      objectives += g.objectives.filter((o) => o.t > from && o.t <= to && o.teamId === teamId).length;
    }
    phaseStats[name] = {
      killsPerGame: n ? Math.round((kills / n) * 10) / 10 : null,
      deathsPerGame: n ? Math.round((deaths / n) * 10) / 10 : null,
      towersPerGame: n ? Math.round((towers / n) * 10) / 10 : null,
      objectivesPerGame: n ? Math.round((objectives / n) * 10) / 10 : null,
    };
  }

  // Draft context: first-pick rate, most-banned-against, jungler champion pool.
  let firstPicks = 0;
  let firstPickGames = 0;
  const banCounts = {};
  const junglePool = {};
  for (const g of teamGames) {
    const side = g.blueId === teamId ? "blue" : "red";
    const draft = g.draft[side];
    const oppDraft = g.draft[side === "blue" ? "red" : "blue"];
    if (draft.picks.length) {
      firstPickGames++;
      // Blue side picks first in pro play.
      if (side === "blue") firstPicks++;
    }
    for (const b of oppDraft.bans) banCounts[b] = (banCounts[b] || 0) + 1;
    for (const p of draft.picks) {
      if (p.role === "jungle") junglePool[p.champion] = (junglePool[p.champion] || 0) + 1;
    }
  }
  const mostBanned = Object.entries(banCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([champion, count]) => ({ champion, count }));
  const jungleChampions = Object.entries(junglePool)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([champion, count]) => ({ champion, count, rate: rate(count, n) }));

  // Scuttle direction: jungler position at ~3:15 (top vs bot half).
  let scuttleTop = 0;
  let scuttleN = 0;
  for (const g of teamGames) {
    const pos = medianJunglerPosition(teamId, [g], 195, 45);
    if (!pos) continue;
    scuttleN++;
    if (pos.y > 7500) scuttleTop++;
  }

  // Mid/late rotation: jungler zone at 20:00 (river/mid vs side lanes).
  let midRotations = 0;
  let midN = 0;
  for (const g of teamGames) {
    const pos = medianJunglerPosition(teamId, [g], 1200, 90);
    if (!pos) continue;
    midN++;
    const z = zoneOf(pos.x, pos.y);
    if (z === "river" || z === "mid-lane") midRotations++;
  }

  const profile = {
    teamId,
    n,
    winRate: rate(wins, n),
    firstObjective: firstObj,
    killsBefore14PerGame: n ? Math.round((killsEarly / n) * 10) / 10 : null,
    firstBloodRate: rate(firstBloods, fbGames),
    firstGank: {
      n: ganks.length,
      lanes: {
        top: rate(gankLanes["top-lane"], ganks.length),
        mid: rate(gankLanes["mid-lane"], ganks.length),
        bot: rate(gankLanes["bot-lane"], ganks.length),
      },
      avgTimeS: gankTimes.length ? Math.round(mean(gankTimes)) : null,
    },
    avgFirstTowerTimeS: firstTowerTimes.length ? Math.round(mean(firstTowerTimes)) : null,
    towersBefore14PerGame: n ? Math.round((towersEarly / n) * 10) / 10 : null,
    goldDiffAt15: gd15s.length ? Math.round(mean(gd15s)) : null,
    winRateWhenAheadAt15: rate(aheadWins, aheadN),
    winRateWhenBehindAt15: rate(behindWins, behindN),
    phases: phaseStats,
    scuttleTopRate: rate(scuttleTop, scuttleN),
    midRotationRate: rate(midRotations, midN),
    trades: tradeProfile(teamId, teamGames),
    draft: {
      firstPickRate: rate(firstPicks, firstPickGames),
      mostBannedAgainst: mostBanned,
      jungleChampions,
    },
  };
  profile.fingerprint = fingerprint(profile, null); // raw values; normalized later vs league
  profile.gamePlan = gamePlanRules(profile);
  return profile;
}

// Normalize fingerprint dimensions 0..100 across the league (min-max), with league average marked.
export const FINGERPRINT_DIMS = [
  { key: "earlyAggression", label: "Early aggression", get: (p) => p.killsBefore14PerGame, higherIsMore: true },
  { key: "grubsPriority", label: "Grubs priority", get: (p) => p.firstObjective.grub.rate, higherIsMore: true },
  { key: "dragonPriority", label: "Dragon priority", get: (p) => p.firstObjective.dragon.rate, higherIsMore: true },
  { key: "topsideBias", label: "Top-side bias", get: (p) => p.scuttleTopRate, higherIsMore: true },
  { key: "gankFrequency", label: "Gank frequency", get: (p) => (p.firstGank.n && p.n ? Math.round((p.firstGank.n / p.n) * 1000) / 10 : null), higherIsMore: true },
  { key: "towerFocus", label: "Tower focus", get: (p) => p.towersBefore14PerGame, higherIsMore: true },
  { key: "midRotation", label: "Mid-game rotation", get: (p) => p.midRotationRate, higherIsMore: true },
  { key: "lateScaling", label: "Late scaling", get: (p) => (p.phases.late.killsPerGame ?? 0) + (p.phases.late.objectivesPerGame ?? 0), higherIsMore: true },
];

export function fingerprint(profile, leagueProfiles) {
  return FINGERPRINT_DIMS.map((dim) => {
    const value = dim.get(profile);
    let norm = null;
    let leagueAvg = null;
    if (leagueProfiles && leagueProfiles.length) {
      const vals = leagueProfiles.map((p) => dim.get(p)).filter((v) => v !== null && v !== undefined);
      if (vals.length >= 2) {
        const lo = Math.min(...vals);
        const hi = Math.max(...vals);
        leagueAvg = Math.round((mean(vals) - lo) / ((hi - lo) || 1) * 100);
        norm = value === null ? null : Math.round(((value - lo) / ((hi - lo) || 1)) * 100);
      }
    }
    return { key: dim.key, label: dim.label, value, norm, leagueAvg };
  });
}

// Style label from the profile's strongest signals.
export function styleLabel(profile) {
  const tags = [];
  if ((profile.firstObjective.grub.rate ?? 0) >= 60) tags.push("Grubs-first traders");
  if ((profile.firstObjective.dragon.rate ?? 0) >= 60) tags.push("Dragon stackers");
  if ((profile.killsBefore14PerGame ?? 0) >= 2.5) tags.push("Early brawlers");
  if ((profile.scuttleTopRate ?? 50) >= 65) tags.push("Top-side focused");
  if ((profile.scuttleTopRate ?? 50) <= 35) tags.push("Bot-side focused");
  if ((profile.midRotationRate ?? 50) >= 65) tags.push("Mid-game rotators");
  if ((profile.goldDiffAt15 ?? 0) <= -400) tags.push("Slow starters");
  if ((profile.winRateWhenBehindAt15 ?? 0) >= 45) tags.push("Comeback team");
  if (!tags.length) return "Balanced macro";
  return tags.slice(0, 2).join(" · ");
}

// Prescriptive game-plan rules, each with evidence + n. Ranked by edge (deviation from 50%).
export function gamePlanRules(profile) {
  const rules = [];
  const n = profile.n;
  const grub = profile.firstObjective.grub.rate;
  const dragon = profile.firstObjective.dragon.rate;
  const herald = profile.firstObjective.herald.rate;
  const baron = profile.firstObjective.baron.rate;
  if (grub !== null && grub >= 60) {
    rules.push({
      title: "Contest Voidgrubs — give first dragon if you must",
      action: `They take first Voidgrubs in ${grub}% of games. Meet them at grubs; their dragon stack rate is only ${dragon ?? "?"}%.`,
      evidence: `First grubs ${grub}% (n=${profile.firstObjective.grub.n})`,
      n, edge: Math.abs(grub - 50),
    });
  }
  if (dragon !== null && dragon >= 60) {
    rules.push({
      title: "Contest the second dragon — do not let them stack",
      action: `They take first dragon in ${dragon}% of games. Fight for dragon 2 or trade herald while they commit bot.`,
      evidence: `First dragon ${dragon}% (n=${profile.firstObjective.dragon.n})`,
      n, edge: Math.abs(dragon - 50),
    });
  }
  if ((profile.scuttleTopRate ?? 50) >= 60) {
    rules.push({
      title: "Expect top-side pressure — ward topside at 7:30",
      action: `Their jungler paths top scuttle ${profile.scuttleTopRate}% of games. Top ganks follow; keep topside warded before 8:00.`,
      evidence: `Top scuttle ${profile.scuttleTopRate}% (n=${n})`,
      n, edge: Math.abs(profile.scuttleTopRate - 50),
    });
  }
  if ((profile.scuttleTopRate ?? 50) <= 40) {
    rules.push({
      title: "Expect bot-side pressure — protect bot lane early",
      action: `Their jungler paths bot scuttle ${100 - profile.scuttleTopRate}% of games. Bot ganks follow; track the jungler from 3:00.`,
      evidence: `Bot scuttle ${100 - profile.scuttleTopRate}% (n=${n})`,
      n, edge: Math.abs(profile.scuttleTopRate - 50),
    });
  }
  if ((profile.killsBefore14PerGame ?? 0) >= 2.5) {
    rules.push({
      title: "Do not brawl early — they want the fight",
      action: `They average ${profile.killsBefore14PerGame} kills before 14:00. Play for picks, not 5v5s, until first item spikes.`,
      evidence: `${profile.killsBefore14PerGame} kills before 14:00 per game (n=${n})`,
      n, edge: Math.min(30, profile.killsBefore14PerGame * 10),
    });
  }
  if ((profile.killsBefore14PerGame ?? 99) <= 1.2) {
    rules.push({
      title: "Force the pace — they play passively early",
      action: `They average only ${profile.killsBefore14PerGame} kills before 14:00. Invade and set the tempo; they will not answer.`,
      evidence: `${profile.killsBefore14PerGame} kills before 14:00 per game (n=${n})`,
      n, edge: 20,
    });
  }
  if ((profile.goldDiffAt15 ?? 0) <= -400) {
    rules.push({
      title: "Punish the slow start — they bleed gold early",
      action: `They are ${Math.abs(profile.goldDiffAt15)} gold behind at 15:00 on average. Invade topside and take first herald; do not let them scale for free.`,
      evidence: `Avg ${profile.goldDiffAt15} gold at 15:00 (n=${n})`,
      n, edge: 25,
    });
  }
  if (baron !== null && baron >= 55) {
    rules.push({
      title: "Set Baron vision 60 seconds early",
      action: `They take first Baron in ${baron}% of games. Start vision control around the pit a full minute before it spawns.`,
      evidence: `First Baron ${baron}% (n=${profile.firstObjective.baron.n})`,
      n, edge: Math.abs(baron - 50),
    });
  }
  if (herald !== null && herald >= 60) {
    rules.push({
      title: "Respect the Herald play — they cash it top",
      action: `They take first Herald in ${herald}% of games and convert it into towers. Do not leave top lane exposed at 14:00.`,
      evidence: `First Herald ${herald}% (n=${profile.firstObjective.herald.n})`,
      n, edge: Math.abs(herald - 50),
    });
  }
  if ((profile.winRateWhenBehindAt15 ?? 0) >= 45) {
    rules.push({
      title: "Close the game — they come back",
      action: `They win ${profile.winRateWhenBehindAt15}% of games even when behind at 15:00. Do not stall after taking a lead; push the advantage.`,
      evidence: `Win rate when behind at 15:00: ${profile.winRateWhenBehindAt15}% (n=${n})`,
      n, edge: 15,
    });
  }
  rules.sort((a, b) => b.edge - a.edge);
  return rules.slice(0, 5);
}

// Median jungler route for a phase: median position at each anchor time.
export function phaseRoute(teamId, games, anchors) {
  return anchors
    .map((t) => ({ t, ...medianJunglerPosition(teamId, games, t, 90) }))
    .filter((p) => p.x !== undefined);
}

// All per-game jungler sample points for a phase (faint dots on the map).
export function phaseSamples(teamId, games, from, to) {
  const pts = [];
  for (const g of games) {
    for (const p of junglerSamples(g, teamId)) {
      if (p.t >= from && p.t <= to) pts.push({ x: p.x, y: p.y, gameId: g.id, t: p.t });
    }
  }
  return pts;
}

// Build the whole pack: profiles for every team + league normalization.
export function buildPack(teams, games) {
  const raw = teams.map((t) => {
    const p = computeTeamProfile(t.id, games, games);
    return { ...p, team: t };
  });
  for (const p of raw) {
    p.fingerprint = fingerprint(p, raw);
    p.style = styleLabel(p);
  }
  const league = {};
  for (const dim of FINGERPRINT_DIMS) {
    const vals = raw.map((p) => dim.get(p)).filter((v) => v !== null && v !== undefined);
    league[dim.key] = vals.length ? Math.round(mean(vals) * 10) / 10 : null;
  }
  return { teams: raw, league };
}
