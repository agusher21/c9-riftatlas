// RiftAtlas — Automated Macro Scouting (real GRID data build)
// Loads the dataset, renders the prescriptive game plan, macro DNA,
// pathing map, trade ledger, phase profiles, draft context, self-scout and
// the match-by-match evidence trail.
//
// Data shapes (see METHODOLOGY.md):
//   games.json:  { meta, games: [{ id, date, patch, blueId, redId, winnerId,
//                  durationS, draft, kills, objectives, towers, gold, positions }] }
//   profiles.json: { meta, teams: [profile], league: {dim: rawAvg} }
//   profile: { teamId, n, winRate (%), firstObjective: {grub,dragon,herald,baron:
//              {rate (%), n, took}}, killsBefore14PerGame, firstGank: {n, lanes:
//              {top,mid,bot} (%), avgTimeS}, goldDiffAt15, phases, scuttleTopRate,
//              midRotationRate, trades, draft, fingerprint: [{key,label,value,norm,
//              leagueAvg}], gamePlan: [{title, action, evidence, n, edge}],
//              team: {id,name,tag,color}, style }
// All rates in the data are already percentages (0-100), not fractions.
import {
  zoneOf,
  goldDiffAt,
  firstGank,
  medianJunglerPosition,
  phaseSamples,
} from "./analytics.mjs";

const $ = (id) => document.getElementById(id);
// Rates in the dataset are already percentages — format, do not rescale.
const pct1 = (x) => (x === null || x === undefined ? "—" : x.toFixed(1) + "%");
const pct0 = (x) => (x === null || x === undefined ? "—" : Math.round(x) + "%");
const fmtTime = (s) => (s === null || s === undefined ? "—" : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`);
const fmtGold = (g) => (g === null || g === undefined ? "—" : (g >= 0 ? "+" : "") + Math.round(g).toLocaleString("en-US"));

let GAMES = [];
let PROFILES = null;
let TEAM_BY_ID = {};
let state = { team: null, phase: "full" };

const PHASES = { early: "Early (0–14)", mid: "Mid (14–25)", late: "Late (25+)", full: "Full game" };
const PHASE_COLORS = { early: "#3fce7c", mid: "#f2b234", late: "#ff5d5d" };
// One median jungler position per phase (seconds).
const PHASE_ANCHORS = { early: 420, mid: 1170, late: 1500 }; // seconds; samples run to ~1540s
const PHASE_WINDOWS = { early: [0, 840], mid: [840, 1500], late: [1500, 99999] };

async function load() {
  const [gamesDoc, profiles] = await Promise.all([
    fetch("data/games.json").then((r) => r.json()),
    fetch("data/profiles.json").then((r) => r.json()),
  ]);
  GAMES = Array.isArray(gamesDoc) ? gamesDoc : gamesDoc.games;
  PROFILES = profiles;
  for (const p of PROFILES.teams) TEAM_BY_ID[p.teamId] = p.team;
  // Default team: Cloud9 Kia by tag (team ids are numeric GRID ids, not tags).
  state.team = (PROFILES.teams.find((t) => t.team.tag === "C9") || PROFILES.teams[0]).teamId;
  // Shareable scout links: ?team=DIG&phase=early&open=S0075
  const q = new URLSearchParams(location.search);
  if (q.get("team") && TEAM_BY_ID[q.get("team")]) state.team = q.get("team");
  if (q.get("phase") && PHASES[q.get("phase")]) state.phase = q.get("phase");
  state.openMatch = q.get("open") || null;
  buildTeamPicker();
  renderAll();
}

function syncUrl() {
  const q = new URLSearchParams();
  q.set("team", state.team);
  q.set("phase", state.phase);
  if (state.openMatch) q.set("open", state.openMatch);
  history.replaceState(null, "", `${location.pathname}?${q}`);
}

function teamGames(teamId) {
  return GAMES.filter((g) => g.blueId === teamId || g.redId === teamId);
}
function sideOf(game, teamId) {
  return game.blueId === teamId ? "blue" : "red";
}
function profileOf(teamId) {
  return PROFILES.teams.find((t) => t.teamId === teamId);
}

function buildTeamPicker() {
  const picker = $("teamPicker");
  picker.innerHTML = "";
  for (const t of PROFILES.teams) {
    const b = document.createElement("button");
    b.className = "team-btn" + (t.teamId === state.team ? " active" : "");
    b.textContent = t.team.tag;
    b.title = t.team.name;
    b.onclick = () => { state.team = t.teamId; state.openMatch = null; syncUrl(); buildTeamPicker(); renderAll(); };
    picker.appendChild(b);
  }
  document.querySelectorAll("#phaseToggle .phase-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.phase === state.phase);
    btn.onclick = () => { state.phase = btn.dataset.phase; syncUrl(); renderAll(); };
  });
}

function renderAll() {
  const teamId = state.team;
  const prof = profileOf(teamId);
  const games = teamGames(teamId);
  renderPlan(prof);
  renderIdentity(prof);
  renderFingerprint(prof);
  renderMap(teamId, games);
  renderLedger(prof);
  renderDraft(prof, games);
  renderPhases(prof, teamId, games);
  renderSelfScout();
  renderMatches(teamId, games);
}

// ---- 1. How-to-Win game plan (the differentiator headline) ----
function renderPlan(prof) {
  $("planTitle").textContent = `How to beat ${prof.team.name} — game plan from ${prof.n} games`;
  const rules = prof.gamePlan || [];
  const body = $("planBody");
  if (!rules.length) {
    body.innerHTML = `<p class="plan-none">No tendency in these ${prof.n} games clears the evidence threshold — this team plays balanced macro with no single exploitable habit. That itself is the read: win on execution, not on a pattern.</p>`;
    return;
  }
  body.innerHTML = rules.map((r) => `
    <div class="plan-rule">
      <div class="rule-text">${r.title}</div>
      <div>${r.action}</div>
      <div class="evidence">
        <span class="chip">${r.evidence}</span>
        <span class="chip">n = ${r.n} games</span>
      </div>
    </div>`).join("") +
    `<p class="small muted" style="margin-top:10px">Rules fire only when a tendency clears a threshold over ${prof.n} games (see Method). Nothing here is a guess: each line is a counted behavior in the ${prof.n} games below.</p>`;
}

// ---- 2. Identity ----
function renderIdentity(prof) {
  $("identityTitle").textContent = `${prof.team.name} — ${prof.style}`;
  const gank = prof.firstGank;
  const meta = PROFILES.meta || {};
  const leaguesShort = (meta.leagues || "").split(" / ").map((s) => s.replace(" North", " N").replace(" South", " S")).join(" · ");
  const scopeLine = [leaguesShort, meta.games ? `${meta.games.toLocaleString("en-US")} games` : "", meta.dateRange || ""].filter(Boolean).join(" · ");
  $("identityTiles").innerHTML = `
    <div class="tile"><div class="t-label">Games</div><div class="t-value">${prof.n}</div><div class="t-sub">${scopeLine}</div></div>
    <div class="tile"><div class="t-label">Win rate</div><div class="t-value">${pct1(prof.winRate)}</div><div class="t-sub">${Math.round(prof.winRate * prof.n / 100)}W – ${prof.n - Math.round(prof.winRate * prof.n / 100)}L</div></div>
    <div class="tile"><div class="t-label">Gold @ 15</div><div class="t-value">${fmtGold(prof.goldDiffAt15)}</div><div class="t-sub">avg gold diff at 15:00</div></div>
    <div class="tile"><div class="t-label">First dragon</div><div class="t-value">${pct1(prof.firstObjective.dragon.rate)}</div><div class="t-sub">of games</div></div>
    <div class="tile"><div class="t-label">First grubs</div><div class="t-value">${pct1(prof.firstObjective.grub.rate)}</div><div class="t-sub">of games</div></div>
    <div class="tile"><div class="t-label">First gank</div><div class="t-value">${fmtTime(gank.avgTimeS)}</div><div class="t-sub">avg · ${gank.n} games with a pre-8:00 jungle gank</div></div>
    <div class="tile"><div class="t-label">Kills &lt; 14:00</div><div class="t-value">${prof.killsBefore14PerGame.toFixed(1)}</div><div class="t-sub">per game</div></div>
    <div class="tile"><div class="t-label">First baron</div><div class="t-value">${pct1(prof.firstObjective.baron.rate)}</div><div class="t-sub">of games</div></div>`;
  const lanes = Object.entries(gank.lanes).sort((a, b) => b[1] - a[1]);
  $("identityNote").textContent = lanes.length && gank.n
    ? `First ganks go ${lanes.map(([l, v]) => `${l} ${pct1(v)}`).join(" · ")} — the lane they gank first is where their early game lives.`
    : "No pre-8:00 jungle gank recorded in these games.";
}

// ---- 3. Macro DNA fingerprint ----
function renderFingerprint(prof) {
  $("fpTitle").textContent = `${prof.team.name} — ${prof.style}`;
  $("fingerprintBody").innerHTML = prof.fingerprint.map((d) => `
    <div class="fp-row">
      <span class="fp-label">${d.label}</span>
      <span class="fp-bars">
        <span class="fp-bar team" style="width:${d.norm ?? 0}%"></span>
        <span class="fp-bar league" style="width:${d.leagueAvg ?? 50}%"></span>
      </span>
      <span class="fp-val">${d.norm ?? "—"} <span class="muted">/ ${d.leagueAvg ?? "—"}</span></span>
    </div>`).join("");
}

// ---- 4. Jungle pathing map ----
function toSvg(x, y) { return [x / 25, 600 - y / 25]; }
function renderMap(teamId, games) {
  const svg = $("riftMap");
  const medians = {};
  for (const [phase, anchor] of Object.entries(PHASE_ANCHORS)) {
    medians[phase] = medianJunglerPosition(teamId, games, anchor, 240);
  }
  const phasesToShow = state.phase === "full" ? ["early", "mid", "late"] : [state.phase];
  const ganks = games.map((g) => firstGank(g, teamId)).filter((k) => k && k.teamId === teamId);

  let s = `<rect x="0" y="0" width="600" height="600" fill="#0e1a12"/>`;
  s += `<rect x="0" y="0" width="300" height="300" fill="#12241a" opacity="0.55"/>`;
  s += `<rect x="300" y="300" width="300" height="300" fill="#12241a" opacity="0.55"/>`;
  // River band (diagonal top-left to bottom-right in SVG space).
  s += `<polygon points="0,44 44,0 600,556 556,600" fill="#1d3a4d" opacity="0.85"/>`;
  // Lanes: top along left+top edges, bot along bottom+right edges, mid diagonal.
  s += `<line x1="18" y1="600" x2="18" y2="18" stroke="#8a97a5" stroke-width="5" opacity="0.8"/>`;
  s += `<line x1="18" y1="18" x2="600" y2="18" stroke="#8a97a5" stroke-width="5" opacity="0.8"/>`;
  s += `<line x1="0" y1="582" x2="582" y2="582" stroke="#8a97a5" stroke-width="5" opacity="0.8"/>`;
  s += `<line x1="582" y1="582" x2="582" y2="0" stroke="#8a97a5" stroke-width="5" opacity="0.8"/>`;
  s += `<line x1="0" y1="600" x2="600" y2="0" stroke="#8a97a5" stroke-width="5" opacity="0.8"/>`;
  // Pits (drawn slightly inboard so they clear the base corners).
  for (const p of [
    { x: 13500, y: 13500, label: "Baron" },
    { x: 13500, y: 1500, label: "Dragon" },
    { x: 1500, y: 13500, label: "Grubs" },
  ]) {
    const [sx, sy] = toSvg(p.x, p.y);
    s += `<circle cx="${sx}" cy="${sy}" r="26" fill="none" stroke="#f2b234" stroke-width="2" stroke-dasharray="5 4"/>`;
    s += `<text x="${sx}" y="${sy + 4}" fill="#f2b234" font-size="11" text-anchor="middle" font-weight="700">${p.label}</text>`;
  }
  // Bases.
  s += `<rect x="0" y="570" width="30" height="30" fill="#2f9dff"/><text x="34" y="592" fill="#2f9dff" font-size="11" font-weight="700">BLUE</text>`;
  s += `<rect x="570" y="0" width="30" height="30" fill="#ff5d5d"/><text x="596" y="48" fill="#ff5d5d" font-size="11" font-weight="700" text-anchor="end">RED</text>`;
  // Per-phase sample dots (faint) when a single phase is selected.
  if (state.phase !== "full") {
    const [from, to] = PHASE_WINDOWS[state.phase];
    const samples = phaseSamples(teamId, games, from, to);
    for (const p of samples) {
      const [sx, sy] = toSvg(p.x, p.y);
      s += `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="3.5" fill="${PHASE_COLORS[state.phase]}" opacity="0.35"/>`;
    }
  }
  // First-gank markers (diamonds), full view only.
  if (state.phase === "full") {
    for (const k of ganks) {
      const [sx, sy] = toSvg(k.x, k.y);
      const color = k.lane === "top-lane" ? "#2f9dff" : k.lane === "bot-lane" ? "#ff5d5d" : "#e8eef4";
      s += `<polygon points="${sx},${sy - 7} ${sx + 7},${sy} ${sx},${sy + 7} ${sx - 7},${sy}" fill="${color}" opacity="0.85"><title>First gank ${fmtTime(k.t)} — ${k.lane}</title></polygon>`;
    }
  }
  // Phase route: median jungler positions connected.
  const pts = phasesToShow.map((p) => medians[p]).filter((m) => m && m.x !== undefined);
  if (pts.length > 1) {
    const line = pts.map((p) => toSvg(p.x, p.y).join(",")).join(" ");
    s += `<polyline points="${line}" fill="none" stroke="#e8eef4" stroke-width="2.5" stroke-dasharray="7 5" opacity="0.9"/>`;
  }
  for (const p of phasesToShow) {
    const m = medians[p];
    if (!m || m.x === undefined) continue;
    const [sx, sy] = toSvg(m.x, m.y);
    s += `<circle cx="${sx}" cy="${sy}" r="11" fill="${PHASE_COLORS[p]}" stroke="#0b0f14" stroke-width="2"><title>${PHASES[p]} median — ${m.n ?? "?"} samples</title></circle>`;
    s += `<text x="${sx}" y="${sy - 16}" fill="${PHASE_COLORS[p]}" font-size="12" text-anchor="middle" font-weight="700">${PHASES[p].split(" ")[0]}</text>`;
  }
  svg.innerHTML = s;

  const prof = profileOf(teamId);
  $("mapTitle").textContent = `Where ${prof.team.name}'s jungler lives — ${PHASES[state.phase]}`;
  const fmtMedian = (p) => {
    const m = medians[p];
    return m && m.x !== undefined ? `${m.n ?? "?"} samples` : "no data";
  };
  $("mapLegend").innerHTML = `
    <ul style="list-style:none;padding:0;margin:0">
      <li><span class="phase-dot" style="background:${PHASE_COLORS.early}"></span><b>Early (0–14)</b> — median jungler position around 7:00, ${fmtMedian("early")}.</li>
      <li><span class="phase-dot" style="background:${PHASE_COLORS.mid}"></span><b>Mid (14–25)</b> — where they rotate once lanes break, around 19:30, ${fmtMedian("mid")}.</li>
      <li><span class="phase-dot" style="background:${PHASE_COLORS.late}"></span><b>Late (25+)</b> — where they play the endgame, around 25:00, ${fmtMedian("late")}.</li>
      <li>Dashed line connects the three phase medians — the <b>full-game route</b>, not just the first clear.</li>
      <li>Diamonds are first ganks (pre-8:00 jungle kills): <span style="color:#2f9dff">■</span> top, <span style="color:#e8eef4">■</span> mid, <span style="color:#ff5d5d">■</span> bot — ${ganks.length} in these games.</li>
      <li>Pick one phase above to see that phase's raw jungler samples as faint dots. A jungler who lives topside early and botside late is playing for a different win condition than one who never moves.</li>
    </ul>`;
}

// ---- 5. Objective trade ledger ----
function renderLedger(prof) {
  const t = prof.trades;
  const pretty = (key) => {
    const [take, give] = key.split("|").map((s) => s.replace("take:", "").replace("give:", ""));
    return `Take ${take} · give ${give}`;
  };
  $("ledgerBody").innerHTML = `
    <table>
      <thead><tr><th>Trade (within 150 s)</th><th class="num">Times</th></tr></thead>
      <tbody>${t.top.map((row) => `<tr><td>${pretty(row.key)}</td><td class="num">${row.count}</td></tr>`).join("")}</tbody>
    </table>
    <p class="small muted" style="margin-top:10px">
      When ${prof.team.tag} takes grubs, opponents answer with a dragon in
      <b>${pct1(t.grubGiveDragonRate)}</b> of cases (${t.grubTakes} grub takes).
      When they take a dragon, opponents answer with grubs in
      <b>${pct1(t.dragonGiveGrubRate)}</b> of cases (${t.dragonTakes} dragon takes).
      Read it as a preference: a team that keeps trading grubs and <i>losing</i> dragons for it
      is telling you where the second dragon fight should happen.
      First-objective rates: dragon ${pct1(prof.firstObjective.dragon.rate)}, grubs ${pct1(prof.firstObjective.grub.rate)}, herald ${pct1(prof.firstObjective.herald.rate)}, baron ${pct1(prof.firstObjective.baron.rate)}.
    </p>`;
}

// ---- 6. Draft context ----
function renderDraft(prof, games) {
  // Win rate per jungle champion, computed live from the games.
  const pool = {};
  for (const g of games) {
    const side = sideOf(g, prof.teamId);
    const pick = g.draft[side].picks.find((p) => p.role === "jungle");
    if (!pick) continue;
    pool[pick.champion] = pool[pick.champion] || { n: 0, w: 0 };
    pool[pick.champion].n++;
    if (g.winnerId === prof.teamId) pool[pick.champion].w++;
  }
  const topPicks = Object.entries(pool).sort((a, b) => b[1].n - a[1].n).slice(0, 5);
  $("draftBody").innerHTML = `
    <table>
      <thead><tr><th>Jungle pick</th><th class="num">Games</th><th class="num">Win rate</th></tr></thead>
      <tbody>${topPicks.map(([ch, v]) => `<tr><td>${ch}</td><td class="num">${v.n}</td><td class="num">${pct1((v.w / v.n) * 100)}</td></tr>`).join("") || `<tr><td colspan="3" class="muted">No jungle picks recorded.</td></tr>`}</tbody>
    </table>
    <p class="small muted" style="margin-top:10px">
      Most banned against them: ${prof.draft.mostBannedAgainst.map((b) => `${b.champion} (${b.count})`).join(", ") || "—"}.
      First-pick rate (blue side): ${pct1(prof.draft.firstPickRate)}.
      Macro reads draft backwards: if their jungler only wins on one pick, ban it and their pathing
      plan loses its engine. Draft tools tell you what they pick; this panel tells you what it costs them.
    </p>`;
}

// ---- 7. Phase profiles ----
function renderPhases(prof, teamId, games) {
  const ahead25 = games.filter((g) => {
    const d = goldDiffAt(g, teamId, 25);
    return d !== null && d > 0;
  });
  const closeOut = ahead25.filter((g) => g.winnerId === teamId).length;
  const ph = prof.phases;
  const card = (title, rows) => `<div class="phase-card"><h3>${title}</h3><ul>${rows.map((r) => `<li>${r}</li>`).join("")}</ul></div>`;
  $("phaseCards").innerHTML =
    card("Early · 0–14:00", [
      `Gold @15: <b>${fmtGold(prof.goldDiffAt15)}</b> on average`,
      `First dragon <b>${pct1(prof.firstObjective.dragon.rate)}</b> · first grubs <b>${pct1(prof.firstObjective.grub.rate)}</b>`,
      `<b>${ph.early.killsPerGame}</b> kills, <b>${ph.early.towersPerGame}</b> towers, <b>${ph.early.objectivesPerGame}</b> objectives per game`,
      `First gank at <b>${fmtTime(prof.firstGank.avgTimeS)}</b> on average`,
      `Win rate when ahead at 15:00: <b>${pct1(prof.winRateWhenAheadAt15)}</b> · when behind: <b>${pct1(prof.winRateWhenBehindAt15)}</b>`,
    ]) +
    card("Mid · 14–25:00", [
      `First herald <b>${pct1(prof.firstObjective.herald.rate)}</b> of games`,
      `<b>${ph.mid.killsPerGame}</b> kills, <b>${ph.mid.towersPerGame}</b> towers, <b>${ph.mid.objectivesPerGame}</b> objectives per game`,
      `Mid-game rotation rate: <b>${pct1(prof.midRotationRate)}</b> (jungler in river/mid at 20:00)`,
      `First tower at <b>${fmtTime(prof.avgFirstTowerTimeS)}</b> on average`,
    ]) +
    card("Late · 25:00+", [
      `First baron <b>${pct1(prof.firstObjective.baron.rate)}</b> of games`,
      `<b>${ph.late.killsPerGame}</b> kills, <b>${ph.late.towersPerGame}</b> towers, <b>${ph.late.objectivesPerGame}</b> objectives per game`,
      `Close-out: won <b>${closeOut}/${ahead25.length}</b> games where they were ahead on gold at 25:00`,
      `Scuttle direction: top <b>${pct1(prof.scuttleTopRate)}</b> (jungler position at ~3:15)`,
    ]);
}

// ---- 8. Self-scout (always Cloud9 Kia, found by tag) ----
function renderSelfScout() {
  const c9 = PROFILES.teams.find((t) => t.team.tag === "C9") || PROFILES.teams[0];
  if (!c9) { $("selfScoutBody").innerHTML = `<p class="muted">No team data loaded.</p>`; return; }
  const rules = c9.gamePlan || [];
  const weakest = [...c9.fingerprint].sort((a, b) => (a.norm ?? 50) - (b.norm ?? 50))[0];
  const fpLabel = (key) => (c9.fingerprint.find((d) => d.key === key) || {}).label || key;
  $("selfScoutBody").innerHTML = `
    <p><b>${c9.team.name}</b> — ${c9.style} · ${c9.n} games · ${pct1(c9.winRate)} win rate · Gold@15 ${fmtGold(c9.goldDiffAt15)}.</p>
    <p class="muted">Read your own team the way an opponent would. These are the lines an opposing coach writes on their whiteboard:</p>
    ${rules.length ? `<ul>${rules.map((r) => `<li><b>${r.title}.</b> ${r.action} <span class="muted small">(${r.evidence})</span></li>`).join("")}</ul>`
      : `<p class="muted">No single tendency clears the threshold — C9's macro is balanced across these games.</p>`}
    <p>Weakest DNA dimension vs the league: <b>${fpLabel(weakest.key)}</b> (${weakest.norm ?? "—"}/100). That is the first thing to fix in scrims — opponents already see it.</p>`;
}

// ---- 9. Match evidence trail ----
function renderMatches(teamId, games) {
  const sorted = [...games].sort((a, b) => b.date.localeCompare(a.date));
  const list = $("matchList");
  list.innerHTML = "";
  for (const g of sorted) {
    const side = sideOf(g, teamId);
    const oppId = side === "blue" ? g.redId : g.blueId;
    const opp = TEAM_BY_ID[oppId] || { tag: oppId, name: oppId };
    const won = g.winnerId === teamId;
    const gold15 = goldDiffAt(g, teamId, 15);
    const div = document.createElement("div");
    div.className = "match";
    const kills = g.kills.filter((k) => k.killerTeamId === teamId || k.victimTeamId === teamId);
    div.innerHTML = `
      <button class="match-head">
        <span class="result ${won ? "win" : "loss"}">${won ? "WIN" : "LOSS"}</span>
        <span><b>${TEAM_BY_ID[teamId].tag}</b> vs ${opp.tag}</span>
        <span class="muted">${g.date} · ${fmtTime(g.durationS)} · patch ${g.patch}</span>
        <span class="muted" style="margin-left:auto">Gold@15 <b style="color:var(--text)">${fmtGold(gold15)}</b></span>
        <span class="muted">▸</span>
      </button>
      <div class="match-body">
        <h4>Gold curve (team perspective)</h4>
        ${goldSpark(g, side)}
        <h4>Kills involving ${teamId} (${kills.length})</h4>
        <div class="event-list">${kills.map((k) => `
          <div><span class="mono">${fmtTime(k.t)}</span> — ${k.killerTeamId === teamId ? "✓" : "✗"} ${k.killerRole} (${k.killerTeamId}) killed ${k.victimRole} (${k.victimTeamId}) · ${zoneOf(k.x, k.y)}${k.assists.length ? ` · +${k.assists.length} assist (${k.assists.join(", ")})` : ""}</div>`).join("") || `<div class="muted">No kills involving this team.</div>`}</div>
        <h4>Objectives</h4>
        <div class="event-list">${g.objectives.map((o) => `<div><span class="mono">${fmtTime(o.t)}</span> — ${o.teamId} took ${o.type === "dragon" ? o.subtype + " dragon" : o.type}</div>`).join("") || `<div class="muted">None recorded.</div>`}</div>
        <h4>Draft</h4>
        <div class="event-list">
          <div>Blue (${TEAM_BY_ID[g.blueId]?.tag || g.blueId}): ${g.draft.blue.picks.map((p) => `${p.role}: ${p.champion}`).join(" · ")} — bans: ${g.draft.blue.bans.join(", ")}</div>
          <div>Red (${TEAM_BY_ID[g.redId]?.tag || g.redId}): ${g.draft.red.picks.map((p) => `${p.role}: ${p.champion}`).join(" · ")} — bans: ${g.draft.red.bans.join(", ")}</div>
        </div>
      </div>`;
    div.querySelector(".match-head").onclick = () => {
      div.classList.toggle("open");
      state.openMatch = div.classList.contains("open") ? g.id : null;
      syncUrl();
    };
    if (state.openMatch === g.id) div.classList.add("open");
    list.appendChild(div);
  }
}

function goldSpark(g, side) {
  const pts = g.gold.map((p) => (side === "blue" ? p.blueDiff : -p.blueDiff));
  const max = Math.max(1000, ...pts.map(Math.abs));
  const w = 560, h = 64;
  const coords = pts.map((v, i) => `${(i / Math.max(1, pts.length - 1)) * w},${h / 2 - (v / max) * (h / 2 - 4)}`).join(" ");
  const last = pts[pts.length - 1];
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" stroke="#243040" stroke-width="1"/>
    <polyline points="${coords}" fill="none" stroke="${last >= 0 ? "#3fce7c" : "#ff5d5d"}" stroke-width="2"/>
  </svg><p class="small muted">End of game: ${fmtGold(last)} gold. Above the line = ahead. Snapshots every 5 minutes.</p>`;
}

load().catch((err) => {
  document.querySelector("main").insertAdjacentHTML("afterbegin",
    `<section class="panel"><p style="color:var(--red)">Failed to load the dataset: ${err.message}. Serve this folder over HTTP (e.g. <code>python3 -m http.server</code>) — fetch() does not work from file://.</p></section>`);
  console.error(err);
});
