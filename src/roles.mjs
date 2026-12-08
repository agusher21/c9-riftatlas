// RiftAtlas — per-team role assignment (constraint assignment).
// One player per role, always: 1 top / 1 jungle / 1 mid / 1 bot / 1 support.
//
// Why not per-player lookup: a champion's prior role is stable across games,
// but two players on the same team can share a prior role (flex picks, and
// the lane-swap meta: bot duo starts top, top laner starts bot). A per-player
// lookup then hands out three mids and no top — the bug that shipped in the
// first ETL run (game 56103869, DRX blue: Aurora/Wukong/Kai'Sa all "mid").
// The fix is a bijection: score every player for every role and take the
// assignment with the highest total score.
//
// Scoring: the champion prior is the strong signal (a lane swap moves
// players, not roles — the prior is immune to swaps), the early-position
// role is only a weak tiebreaker.
//   prior match:  100 + share (share 0-100, so 100-200)
//   position match: +10
// Brute force over 5! = 120 permutations; 5 players is tiny.

export const ROLES = ["top", "jungle", "mid", "bot", "support"];

export function scoreRole(player, role) {
  let s = 0;
  if (player.prior && player.prior.role === role) s += 100 + (player.prior.share || 0);
  if (player.position === role) s += 10;
  return s;
}

function permutations(arr) {
  if (arr.length <= 1) return [arr.slice()];
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const rest = arr.slice(0, i).concat(arr.slice(i + 1));
    for (const p of permutations(rest)) out.push([arr[i], ...p]);
  }
  return out;
}

// players: [{ playerId, prior: { role, share } | null, position: role | null }]
// Returns Map playerId -> role. Always a valid 1-1-1-2 when players.length is 5.
export function assignRoles(players) {
  if (players.length !== ROLES.length) {
    // Should not happen (the ETL only resolves 10-player rosters). Fall back
    // to each player's best single role rather than crashing the run.
    const roles = new Map();
    for (const p of players) {
      roles.set(p.playerId, p.prior?.role || p.position || "unknown");
    }
    return roles;
  }
  let best = null;
  let bestScore = -Infinity;
  for (const perm of permutations(ROLES)) {
    let total = 0;
    for (let i = 0; i < players.length; i++) total += scoreRole(players[i], perm[i]);
    if (total > bestScore) {
      bestScore = total;
      best = perm;
    }
  }
  const roles = new Map();
  players.forEach((p, i) => roles.set(p.playerId, best[i]));
  return roles;
}
