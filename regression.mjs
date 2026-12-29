import assert from "node:assert/strict";
import { context, score, evaluate, upgrades } from "./engine.mjs";
const rows = [7, 5].map((roster_id) => ({ roster_id, matchup_id: null }));
const ctx = context(
  rows,
  [
    { r: 2, t1: 7, t2_from: { w: 1 } },
    { r: 1, m: 1, t1: 8, t2: 2 },
  ],
  7,
  15,
  15,
);
assert.equal(ctx.opponent, null);
assert.equal(ctx.target, 16);
assert.deepEqual(ctx.possible, [8, 2]);
assert.equal(context(rows, [], 7, 15, 15).bye, false);
const stats = {
  pts_ppr: 23.22,
  pass_td: 2.27,
  pass_yd: 290.88,
  pass_int: 0.61,
  pass_2pt: 0.16,
  rush_2pt: 0.01,
  rush_td: 0.25,
  rush_yd: 17.65,
  fum_lost: 0.24,
};
assert.equal(
  score(
    stats,
    {
      pass_td: 6,
      pass_yd: 0.04,
      pass_int: -2,
      pass_2pt: 2,
      rush_2pt: 2,
      rush_td: 6,
      rush_yd: 0.1,
      fum_lost: -2,
    },
    "QB",
  ).toFixed(2),
  "27.16",
);
assert.equal(score(null, {}, "QB"), null);
const input = {
  roster: { players: ["a", "b", "ir"], reserve: ["ir"], starters: ["a"] },
  db: {},
  projections: {},
  rules: {},
  now: 10,
  schedule: { A: { state: "post", time: 5 }, B: { state: "pre", time: 15 } },
};
for (const [id, pts_ppr] of Object.entries({
  a: 5,
  b: 20,
  ir: 50,
  c: 1,
  d: 22.25,
})) {
  input.db[id] = { team: id === "a" ? "A" : "B", position: "QB" };
  input.projections[id] = { pts_ppr };
}
for (const points of [0, -2, 5]) {
  const team = evaluate({ ...input, match: { players_points: { a: points } } });
  assert.equal(team.best.total, points);
  assert.deepEqual(upgrades(team, ["c", "d"], 2), []);
}
input.schedule.A.time = 15;
input.schedule.A.state = "pre";
const t = evaluate(input);
assert.equal(t.best.total, 20);
assert.equal(upgrades(t, ["d"], 2)[0].gain, 2.25);
assert.equal(evaluate({ ...input, schedule: {} }).safe, false);
console.log("Scoring, playoff, transaction and lock regressions passed");

import { decisions } from "./decisions.mjs";
const twoSlots = {
  ...input,
  roster: { players: ["a", "k"], starters: [] },
  db: {
    ...input.db,
    k: { position: "K", team: "B" },
    k2: { position: "K", team: "B" },
  },
  projections: { ...input.projections, k: { pts_ppr: 6 }, k2: { pts_ppr: 7 } },
};
const user = evaluate(twoSlots);
const rival = evaluate({ ...twoSlots, roster: { players: ["b", "k"] } });
const result = decisions(user, ["b", "d", "k2"], 2, null, [
  { id: 1, team: rival, budget: 42, opponent: true },
  { id: 2, team: { safe: false } },
]);
assert.equal(result.checked, 1);
assert.equal(result.groups.length, 2);
assert.equal(result.groups[0].length, 2);
assert.equal(result.groups[0][0].demand[0].gain, 2.25);
assert.equal(result.pair.gain, 18.25);
assert.deepEqual(result.pair.drops.sort(), ["a", "k"]);
assert.equal(result.pair.future, null);
assert.equal(decisions(user, [], 2, null, []).pair, null);
console.log(
  "League comparison, alternative grouping and combined drop checks passed",
);
import { flexibility, clearance, contingencies } from "./strategy.mjs";
const early = { position: "RB", team: "A" },
  late = {
    position: "RB",
    team: "B",
    injury_status: "Questionable",
    depth_chart_order: 1,
  };
const players = {
  swift: early,
  bijan: late,
  pollard: early,
  extra: { position: "RB", team: "C" },
  coker: { position: "RB", team: "B" },
  backup: { ...late, depth_chart_order: 2 },
};
const sched = { C: { time: 25 }, A: { time: 20 }, B: { time: 40 } };
const starters = ["0", "bijan", "pollard", "0", "0", "0", "swift"];
const flexTeam = evaluate({
  roster: {
    players: ["swift", "bijan", "pollard", "extra", "coker"],
    starters,
  },
  db: players,
  schedule: sched,
  now: 10,
  rules: {},
  projections: {
    extra: { pts_ppr: 11 },
    swift: { pts_ppr: 12 },
    bijan: { pts_ppr: 17 },
    pollard: { pts_ppr: 15 },
    coker: { pts_ppr: 10 },
  },
});
assert.equal(flexibility(flexTeam, players, sched).line[7][1], "bijan");
assert.equal(flexibility(flexTeam, players, sched).changes.length, 2);
const [plan] = contingencies(
  flexTeam,
  players,
  sched,
  [],
  [{ id: 2, team: { players: ["backup"] } }],
);
assert.equal(plan.backups[0].r, 2);
assert.equal(plan.replacement, "coker");
flexTeam.locked.add("swift");
assert.equal(flexibility(flexTeam, players, sched).line[6][1], "swift");
assert.equal(
  clearance(
    [{ status: "complete", drops: { a: 1 }, status_updated: 10 }],
    { waiver_clear_days: 2 },
    100,
  ).get("a"),
  172800010,
);
console.log("FLEX timing, backup, opponent and waiver checks passed");
import { replay } from "./replay.mjs";
const ids = ["q", "r", "r2", "w", "w2", "te", "r3", "r4", "k", "d"];
const positions = ["QB", "RB", "RB", "WR", "WR", "TE", "RB", "RB", "K", "DEF"];
const snapshot = {
  version: 1,
  week: 3,
  now: 1,
  opponent: 2,
  roster: { roster_id: 1, players: ids, starters: ids },
  db: Object.fromEntries(
    ids.map((id, i) => [id, { position: positions[i], team: "A" }]),
  ),
  schedule: { A: { time: 10 } },
  rules: {},
  pool: [],
  projections: Object.fromEntries(ids.map((id) => [id, { pts_ppr: 9 }])),
};
const replayRows = [
  {
    matchup_id: 1,
    roster_id: 1,
    starters: ids,
    points: 100,
    players_points: Object.fromEntries(ids.map((id) => [id, 10])),
  },
  { matchup_id: 1, roster_id: 2, points: 95 },
];
const results = replay(snapshot, replayRows);
assert.equal(results.totals.league.margin, 5);
assert.equal(results.leagueMAE.QB, 1);
assert.throws(() => replay({ ...snapshot, planning: true }, replayRows));
console.log("Offline replay checks passed");
