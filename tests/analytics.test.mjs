// RiftAtlas — unit tests for the pure analytics module.
// Run: node --test tests/analytics.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  zoneOf, rate, mean, median, firstObjective, goldDiffAt, junglerSamples,
  medianJunglerPosition, firstGank, tradeProfile, computeTeamProfile,
  fingerprint, styleLabel, gamePlanRules, phaseRoute, buildPack,
} from "../src/analytics.mjs";

const mkGame = (over = {}) => ({
  id: "T1", date: "2026-02-01", patch: "26.3", event: "Test",
  blueId: "A", redId: "B", winnerId: "A", durationS: 1800,
  draft: {
    blue: { picks: [{ role: "jungle", champion: "Sejuani" }], bans: ["Vi"] },
    red: { picks: [{ role: "jungle", champion: "Vi" }], bans: ["Sejuani"] },
  },
  kills: [], objectives: [], towers: [], gold: [{ t: 0, blueDiff: 0 }],
  positions: [],
  ...over,
});

test("zoneOf maps pits, river, lanes and jungle", () => {
  assert.equal(zoneOf(13500, 13500), "baron-pit");
  assert.equal(zoneOf(13500, 1500), "dragon-pit");
  assert.equal(zoneOf(1500, 13500), "grubs-pit");
  assert.equal(zoneOf(7500, 7500), "mid-lane"); // mid river crossing reads as mid lane
  assert.equal(zoneOf(2000, 13000), "top-lane");
  assert.equal(zoneOf(12000, 800), "bot-lane");
  assert.equal(zoneOf(5000, 9000), "river");
  assert.equal(zoneOf(7500, 9000), "mid-lane");
  assert.equal(zoneOf(3000, 9000), "topside-jungle");
  assert.equal(zoneOf(9000, 3000), "botside-jungle");
});

test("rate handles zero denominator", () => {
  assert.equal(rate(3, 0), null);
  assert.equal(rate(1, 2), 50);
  assert.equal(rate(2, 3), 66.7);
});

test("mean and median", () => {
  assert.equal(mean([1, 2, 3]), 2);
  assert.equal(mean([]), null);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
});

test("firstObjective finds the earliest of a type", () => {
  const g = mkGame({ objectives: [
    { t: 900, type: "dragon", subtype: "infernal", teamId: "B" },
    { t: 360, type: "grub", subtype: null, teamId: "A" },
    { t: 400, type: "dragon", subtype: "ocean", teamId: "A" },
  ] });
  assert.deepEqual(firstObjective(g, "dragon"), { t: 400, teamId: "A" });
  assert.equal(firstObjective(g, "baron"), null);
});

test("goldDiffAt interpolates and flips for red side", () => {
  const g = mkGame({ gold: [{ t: 0, blueDiff: 0 }, { t: 900, blueDiff: 900 }, { t: 1800, blueDiff: 1800 }] });
  assert.equal(goldDiffAt(g, "A", 15), 900);
  assert.equal(goldDiffAt(g, "B", 15), -900);
  assert.equal(goldDiffAt(g, "A", 7.5), 450);
});

test("firstGank finds the earliest jungle kill before 8:00", () => {
  const g = mkGame({ kills: [
    { t: 500, killerTeamId: "B", killerRole: "mid", victimTeamId: "A", victimRole: "top", x: 2000, y: 13000, assists: [] },
    { t: 300, killerTeamId: "A", killerRole: "jungle", victimTeamId: "B", victimRole: "bot", x: 12000, y: 800, assists: [] },
    { t: 700, killerTeamId: "A", killerRole: "jungle", victimTeamId: "B", victimRole: "mid", x: 7500, y: 7500, assists: [] },
  ] });
  const gk = firstGank(g, "A");
  assert.equal(gk.t, 300);
  assert.equal(gk.lane, "bot-lane");
  const g2 = mkGame({ kills: [
    { t: 400, killerTeamId: "A", killerRole: "jungle", victimTeamId: "B", victimRole: "top", x: 2000, y: 13000, assists: [] },
  ] });
  assert.equal(firstGank(g2, "A").t, 400);
  // Opponent's earlier jungle kill must NOT count as our first gank.
  const g3 = mkGame({ kills: [
    { t: 200, killerTeamId: "B", killerRole: "jungle", victimTeamId: "A", victimRole: "top", x: 2000, y: 13000, assists: [] },
    { t: 400, killerTeamId: "A", killerRole: "jungle", victimTeamId: "B", victimRole: "bot", x: 12000, y: 800, assists: [] },
  ] });
  assert.equal(firstGank(g3, "A").t, 400);
  assert.equal(firstGank(g3, "A").lane, "bot-lane");
  assert.equal(firstGank(g3, "B").t, 200);
  assert.equal(firstGank(g2, "B"), null);
  assert.equal(firstGank(mkGame(), "A"), null);
});

test("tradeProfile counts give/take pairs inside the window", () => {
  const g = mkGame({ objectives: [
    { t: 360, type: "grub", subtype: null, teamId: "A" },
    { t: 420, type: "dragon", subtype: "infernal", teamId: "B" },
    { t: 1500, type: "baron", subtype: null, teamId: "A" },
  ] });
  const tp = tradeProfile("A", [g]);
  assert.equal(tp.grubTakes, 1);
  assert.equal(tp.grubGiveDragonRate, 100);
  assert.equal(tp.dragonTakes, 0);
  assert.equal(tp.top[0].key, "take:grub|give:dragon");
});

test("computeTeamProfile aggregates a tiny season", () => {
  const games = [
    mkGame({ id: "G1", winnerId: "A",
      objectives: [{ t: 360, type: "grub", subtype: null, teamId: "A" }, { t: 400, type: "dragon", subtype: "infernal", teamId: "B" }],
      kills: [{ t: 300, killerTeamId: "A", killerRole: "jungle", victimTeamId: "B", victimRole: "bot", x: 13000, y: 2000, assists: [] }],
      towers: [{ t: 700, teamId: "A", lane: "top", tier: 1 }],
      gold: [{ t: 0, blueDiff: 0 }, { t: 900, blueDiff: 1000 }, { t: 1800, blueDiff: 2000 }],
      positions: [{ t: 195, teamId: "A", role: "jungle", x: 4000, y: 11000 }],
    }),
    mkGame({ id: "G2", winnerId: "B",
      objectives: [{ t: 380, type: "grub", subtype: null, teamId: "B" }, { t: 420, type: "dragon", subtype: "ocean", teamId: "A" }],
      kills: [{ t: 200, killerTeamId: "B", killerRole: "jungle", victimTeamId: "A", victimRole: "top", x: 2000, y: 13000, assists: [] }],
      towers: [{ t: 800, teamId: "B", lane: "bot", tier: 1 }],
      gold: [{ t: 0, blueDiff: 0 }, { t: 900, blueDiff: -500 }, { t: 1800, blueDiff: -1000 }],
      positions: [{ t: 195, teamId: "A", role: "jungle", x: 11000, y: 4000 }],
    }),
  ];
  const p = computeTeamProfile("A", games, games);
  assert.equal(p.n, 2);
  assert.equal(p.winRate, 50);
  assert.equal(p.firstObjective.grub.rate, 50);
  assert.equal(p.firstObjective.dragon.rate, 50);
  assert.equal(p.killsBefore14PerGame, 0.5);
  assert.equal(p.firstBloodRate, 50);
  assert.equal(p.goldDiffAt15, 250);
  assert.equal(p.scuttleTopRate, 50);
  assert.equal(p.phases.early.killsPerGame, 0.5);
  assert.ok(Array.isArray(p.gamePlan));
  assert.ok(p.gamePlan.length <= 5);
});

test("gamePlanRules fires on strong grub tendency", () => {
  const p = {
    n: 20,
    firstObjective: {
      grub: { rate: 70, n: 20, took: 14 },
      dragon: { rate: 30, n: 20, took: 6 },
      herald: { rate: 50, n: 20, took: 10 },
      baron: { rate: 50, n: 20, took: 10 },
    },
    scuttleTopRate: 50, killsBefore14PerGame: 1.5, goldDiffAt15: 0,
    winRateWhenBehindAt15: 30,
  };
  const rules = gamePlanRules(p);
  assert.ok(rules.some((r) => r.title.includes("Voidgrubs")));
  assert.ok(rules.every((r) => r.evidence && r.n === 20));
});

test("styleLabel picks the strongest signals", () => {
  const p = {
    firstObjective: { grub: { rate: 70 }, dragon: { rate: 30 } },
    killsBefore14PerGame: 1, scuttleTopRate: 50, midRotationRate: 50,
    goldDiffAt15: 0, winRateWhenBehindAt15: 30,
  };
  assert.match(styleLabel(p), /Grubs-first/);
});

test("fingerprint normalizes against the league", () => {
  const mk = (kills, grubs) => ({
    killsBefore14PerGame: kills,
    firstObjective: { grub: { rate: grubs }, dragon: { rate: 50 } },
    scuttleTopRate: 50, firstGank: { n: 5 }, n: 10,
    towersBefore14PerGame: 1, midRotationRate: 50,
    phases: { late: { killsPerGame: 1, objectivesPerGame: 1 } },
  });
  const league = [mk(1, 30), mk(2, 50), mk(3, 70)];
  const fp = fingerprint(mk(3, 70), league);
  const aggr = fp.find((d) => d.key === "earlyAggression");
  assert.equal(aggr.norm, 100);
  assert.equal(aggr.leagueAvg, 50);
});

test("medianJunglerPosition and phaseRoute", () => {
  const games = [
    mkGame({ positions: [{ t: 200, teamId: "A", role: "jungle", x: 4000, y: 11000 }] }),
    mkGame({ positions: [{ t: 190, teamId: "A", role: "jungle", x: 4200, y: 10800 }] }),
  ];
  const pos = medianJunglerPosition("A", games, 195, 45);
  assert.equal(pos.x, 4100);
  assert.equal(pos.y, 10900);
  assert.equal(pos.n, 2);
  const route = phaseRoute("A", games, [195]);
  assert.equal(route.length, 1);
  assert.equal(route[0].t, 195);
});

test("buildPack normalizes fingerprints and labels styles", () => {
  const teams = [{ id: "A", name: "Alpha", tag: "A" }, { id: "B", name: "Beta", tag: "B" }];
  const games = [
    mkGame({ id: "G1", winnerId: "A",
      objectives: [{ t: 360, type: "grub", subtype: null, teamId: "A" }],
      kills: [{ t: 300, killerTeamId: "A", killerRole: "jungle", victimTeamId: "B", victimRole: "bot", x: 13000, y: 2000, assists: [] }],
      gold: [{ t: 0, blueDiff: 0 }, { t: 900, blueDiff: 500 }],
      positions: [{ t: 195, teamId: "A", role: "jungle", x: 4000, y: 11000 }],
    }),
    mkGame({ id: "G2", winnerId: "B",
      objectives: [{ t: 360, type: "grub", subtype: null, teamId: "B" }],
      kills: [{ t: 300, killerTeamId: "B", killerRole: "jungle", victimTeamId: "A", victimRole: "top", x: 2000, y: 13000, assists: [] }],
      gold: [{ t: 0, blueDiff: 0 }, { t: 900, blueDiff: -500 }],
      positions: [{ t: 195, teamId: "B", role: "jungle", x: 11000, y: 4000 }],
    }),
  ];
  const pack = buildPack(teams, games);
  assert.equal(pack.teams.length, 2);
  for (const t of pack.teams) {
    assert.equal(t.fingerprint.length, 8);
    assert.ok(t.style);
    assert.ok(Array.isArray(t.gamePlan));
  }
  assert.ok(pack.league.earlyAggression !== undefined);
});
