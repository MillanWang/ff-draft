// Usage: node replay.mjs snapshot.json completed-matchups.json
import fs from "node:fs";
import { evaluate } from "./engine.mjs";
import { buildLineup } from "./lineup.mjs";
export function replay(s, rows) {
  if (s.version !== 1 || s.planning)
    throw Error("Use a current-week decision snapshot");
  const result = rows.find((m) => m.roster_id === s.roster.roster_id);
  const other = rows.find((m) => m.roster_id === s.opponent);
  if (
    !result ||
    !other ||
    result.matchup_id == null ||
    result.matchup_id !== other.matchup_id
  )
    throw Error("Check matchup file and week");
  const team = evaluate(s);
  const posOf = (id) => s.db[id]?.position;
  const generic = (id) => s.projections[id]?.pts_ppr;
  const available = team.players.filter(team.eligible);
  const replacement = {};
  for (const id of s.pool)
    replacement[posOf(id)] = Math.max(
      replacement[posOf(id)] ?? 0,
      team.points(id),
    );
  const optimize = (projOf) =>
    buildLineup({
      players: available,
      projOf,
      posOf,
      locked: team.locked,
      currentStarters: team.starters,
    }).line.map((x) => x[1]);
  const error = {};
  for (const id of available) {
    const actual = result.players_points[id];
    if (actual == null) continue;
    const list = (error[posOf(id)] ??= []);
    list.push(Math.abs(actual - team.points(id)));
  }
  const totals = {};
  for (const [label, ids] of Object.entries({
    submitted: result.starters,
    snapshot: team.starters,
    generic: optimize(generic),
    league: optimize(team.points),
    aboveReplacement: optimize(
      (i) => team.points(i) - (replacement[posOf(i)] || 0),
    ),
  })) {
    const illegal = ids.filter(
      (id, i) =>
        (team.locked.has(id) && id !== team.starters[i]) ||
        (team.locked.has(team.starters[i]) && team.starters[i] !== id),
    );
    const complete =
      ids.length === 10 &&
      new Set(ids).size === 10 &&
      ids.every((i) => result.players_points[i] != null);
    const points =
      label === "submitted"
        ? result.points
        : complete
          ? Number(
              ids.reduce((v, i) => v + result.players_points[i], 0).toFixed(2),
            )
          : null;
    totals[label] = {
      points,
      margin:
        points == null ? null : Number((points - other.points).toFixed(2)),
      lockConflicts: illegal.length,
    };
  }
  return {
    week: s.week,
    totals,
    leagueMAE: Object.fromEntries(
      Object.entries(error).map(([key, v]) => [
        key,
        v.reduce((a, b) => a + b, 0) / v.length,
      ]),
    ),
  };
}
if (process.argv[1]?.endsWith("/replay.mjs")) {
  const read = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
  const report = replay(read(process.argv[2]), read(process.argv[3]));
  console.table(report.totals);
  console.log("Unlocked roster projection MAE", report.leagueMAE);
}
