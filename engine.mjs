import { buildLineup, OUT_STATUSES, normTeam, SLOT_NAMES } from "./lineup.mjs";

export function context(rows, bracket, id, week, start) {
  const self = rows.find((x) => x.roster_id === id);
  const opponent =
    self?.matchup_id == null
      ? null
      : rows.find(
          (x) => x.roster_id !== id && x.matchup_id === self.matchup_id,
        );
  const next = bracket.find(
    (x) => x.r === week - start + 2 && [x.t1, x.t2].includes(id),
  );
  const bye = !!self && self.matchup_id == null && week >= start && !!next;
  const from = next?.t1 === id ? next.t2_from : next?.t1_from;
  const source = bracket.find((x) => x.m === from?.w);
  return {
    opponent,
    bye,
    target: week + Number(bye),
    possible: source ? [source.t1, source.t2] : [],
  };
}

export function score(stats, rules, pos) {
  if (!Number.isFinite(stats?.pts_ppr)) return null;
  // Aggregate kicker distances and defensive points allowed cannot be mapped exactly.
  if (["K", "DEF"].includes(pos) || !Object.keys(rules).some((k) => k in stats))
    return stats.pts_ppr;
  return Object.entries(rules).reduce(
    (sum, [key, value]) => sum + (stats[key] ?? 0) * value,
    0,
  );
}

export function evaluate({
  roster,
  match,
  db,
  projections,
  rules,
  schedule,
  now,
  planning = false,
}) {
  const pos = (id) => db[id]?.position;
  const game = (id) => schedule[normTeam(db[id]?.team)];
  const excluded = new Set([...(roster.reserve || []), ...(roster.taxi || [])]);
  const players = roster.players.filter((id) => !excluded.has(id));
  const starters =
    (planning ? roster.starters : match?.starters || roster.starters) || [];
  const actual = planning ? {} : match?.players_points || {};
  const started = (id) =>
    ["in", "post"].includes(game(id)?.state) ||
    game(id)?.time <= now ||
    !!actual[id];
  const locked = new Set(players.filter(started));
  const unknown = players.filter(
    (id) => !db[id] || (!game(id) && projections[id]?.pts_ppr > 0),
  );
  const safe =
    !!Object.keys(schedule).length &&
    !unknown.length &&
    players.every((id) =>
      game(id)
        ? Number.isFinite(game(id).time)
        : OUT_STATUSES.has(db[id]?.injury_status) ||
          Object.keys(schedule).length === 32,
    );
  const projected = (id) => score(projections[id], rules, pos(id));
  const eligible = (id) =>
    !!game(id) &&
    game(id).time > now &&
    !started(id) &&
    !OUT_STATUSES.has(db[id]?.injury_status) &&
    projected(id) != null;
  const points = (id) =>
    locked.has(id) ? (actual[id] ?? 0) : (projected(id) ?? 0);
  const optimize = (ids) =>
    buildLineup({
      players: ids.filter(eligible),
      currentStarters: starters,
      locked,
      posOf: pos,
      projOf: points,
    });
  const best = optimize(players);
  const incomplete = best.line.some(([, id]) => !id);
  const pending = starters.some(
    (id) =>
      locked.has(id) && (game(id)?.state !== "post" || actual[id] == null),
  );
  return {
    best,
    players,
    starters,
    locked,
    eligible,
    points,
    projected,
    unknown,
    safe,
    incomplete,
    pending,
    optimize,
  };
}

export function upgrades(team, candidates, capacity) {
  if (!team.safe || team.players.length > capacity) return [];
  const drops =
    team.players.length < capacity
      ? [null]
      : team.players.filter((id) => !team.locked.has(id));
  const used = new Set(team.best.line.map((x) => x[1]));
  return candidates
    .filter(team.eligible)
    .flatMap((add) => {
      const full = team.optimize([...team.players, add]);
      if (full.total <= team.best.total || !full.line.some((x) => x[1] === add))
        return [];
      const selected = new Set(full.line.map((x) => x[1]));
      const feasible = drops.filter((id) => !id || !selected.has(id));
      if (!feasible.length) return [];
      const sum = (line) => line.reduce((v, x) => v + x[2], 0);
      const gain =
        Math.round((sum(full.line) - sum(team.best.line)) * 100) / 100;
      if (gain <= 0) return [];
      return [
        {
          add,
          gain,
          drops: feasible.sort(
            (a, b) => Number(used.has(a)) - Number(used.has(b)),
          ),
        },
      ];
    })
    .sort((a, b) => b.gain - a.gain);
}
