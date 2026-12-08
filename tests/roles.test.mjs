// RiftAtlas — unit tests for the per-team role assignment (src/roles.mjs).
// Run: node --test tests/roles.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { ROLES, assignRoles } from "../src/roles.mjs";

const mk = (playerId, prior, position) => ({ playerId, prior, position });
const pr = (role, share = 90) => ({ role, share });
const rolesOf = (players) => Object.fromEntries([...assignRoles(players)].map(([id, r]) => [id, r]));
const isValid = (r) => {
  const vals = Object.values(r).sort();
  return JSON.stringify(vals) === JSON.stringify([...ROLES].sort());
};

test("distinct priors: every player keeps their prior role", () => {
  const r = rolesOf([
    mk("t", pr("top"), "top"),
    mk("j", pr("jungle"), "jungle"),
    mk("m", pr("mid"), "mid"),
    mk("b", pr("bot"), "bot"),
    mk("s", pr("support"), "support"),
  ]);
  assert.deepEqual(r, { t: "top", j: "jungle", m: "mid", b: "bot", s: "support" });
});

test("lane-swap game 56103869 (DRX blue): three mid priors collapse to one mid", () => {
  // Real shape of the bug: Aurora/Wukong/Kai'Sa all read "mid" from position
  // in the swap window, and Galio's prior is mid too. The true roles are
  // Galio top, Wukong jungle, Aurora mid, Kai'Sa bot, Poppy support.
  // Aurora's mid prior is strongest, so she keeps mid; Galio takes the
  // leftover role (top) instead of a second mid.
  const r = rolesOf([
    mk("galio", pr("mid", 80), "jungle"),
    mk("wukong", pr("jungle", 90), "mid"),
    mk("aurora", pr("mid", 95), "mid"),
    mk("kaisa", pr("bot", 92), "mid"),
    mk("poppy", pr("support", 88), "support"),
  ]);
  assert.deepEqual(r, {
    galio: "top",
    wukong: "jungle",
    aurora: "mid",
    kaisa: "bot",
    poppy: "support",
  });
  assert.ok(isValid(r));
});

test("full swap: positions lie, priors win", () => {
  // Bot duo zoned top, top laner zoned bot — position roles are exactly
  // backwards. Priors (100+ points each) outvote positions (10 points).
  const r = rolesOf([
    mk("t", pr("top"), "bot"),
    mk("j", pr("jungle"), "jungle"),
    mk("m", pr("mid"), "mid"),
    mk("b", pr("bot"), "top"),
    mk("s", pr("support"), "top"),
  ]);
  assert.deepEqual(r, { t: "top", j: "jungle", m: "mid", b: "bot", s: "support" });
});

test("no priors: positions decide, result is still a valid 1-1-1-2", () => {
  const r = rolesOf([
    mk("t", null, "top"),
    mk("j", null, "jungle"),
    mk("m", null, "mid"),
    mk("b", null, "bot"),
    mk("s", null, "support"),
  ]);
  assert.deepEqual(r, { t: "top", j: "jungle", m: "mid", b: "bot", s: "support" });
});

test("duplicate prior: contested role goes to the stronger prior, loser takes the leftover", () => {
  const r = rolesOf([
    mk("a", pr("jungle", 95), "jungle"),
    mk("b", pr("jungle", 82), "top"),
    mk("m", pr("mid"), "mid"),
    mk("c", pr("bot"), "bot"),
    mk("d", pr("support"), "support"),
  ]);
  assert.equal(r.a, "jungle");
  assert.equal(r.b, "top");
  assert.ok(isValid(r));
});

test("no signal at all: still assigns a valid 1-1-1-2, never unknown", () => {
  const r = rolesOf([
    mk("a", null, null),
    mk("b", null, null),
    mk("c", null, null),
    mk("d", null, null),
    mk("e", null, null),
  ]);
  assert.ok(isValid(r));
});
