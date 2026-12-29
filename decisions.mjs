import { upgrades } from "./engine.mjs?v=review2";

const value = (lineup) => lineup.line.reduce((sum, row) => sum + row[2], 0);
const diff = (a, b) => Math.round((value(a) - value(b)) * 100) / 100;
const ids = (lineup) => lineup.line.map((row) => row[1]).filter(Boolean);

// Compare equal starting totals by next week, then by one-starter absence scenarios.
function rank(a, b) {
  return (
    b.gain - a.gain ||
    (b.future ?? 0) - (a.future ?? 0) ||
    a.depthLoss - b.depthLoss ||
    a.drops.join().localeCompare(b.drops.join())
  );
}
function options(team, adds, capacity, follow) {
  const all = [...team.players, ...adds];
  const full = team.optimize(all);
  const starters = ids(full);
  if (!adds.every((id) => starters.includes(id))) return [];
  const bench = team.players.filter(
    (id) => !team.locked.has(id) && !starters.includes(id),
  );
  const count = Math.max(0, all.length - capacity);
  const choices =
    count === 0
      ? [[]]
      : count === 1
        ? bench.map((x) => [x])
        : bench.flatMap((x, i) => bench.slice(i + 1).map((y) => [x, y]));
  const absences = [team, follow].filter(Boolean).flatMap((week) =>
    ids(week.optimize(all))
      .filter((id) => !week.locked.has(id))
      .map((id) => {
        const remaining = all.filter((x) => x !== id);
        return { remaining, week, base: week.optimize(remaining) };
      }),
  );
  return choices
    .map((drops) => {
      const keep = (id) => !drops.includes(id);
      const after = all.filter(keep);
      const gain = diff(team.optimize(after), team.best);
      const future = follow ? diff(follow.optimize(after), follow.best) : null;
      const depthLoss = Math.max(
        0,
        ...absences.map(({ remaining, base, week }) =>
          diff(base, week.optimize(remaining.filter(keep))),
        ),
      );
      return { adds, drops, gain, future, depthLoss };
    })
    .sort(rank);
}

export function decisions(team, pool, capacity, follow, rivals) {
  if (!team.safe || team.players.length > capacity)
    return { groups: [], pair: null, checked: 0 };
  const future = follow?.safe && !follow.incomplete ? follow : null;
  const league = rivals
    .filter((r) => r.team.safe && r.team.players.length <= capacity)
    .map((r) => ({
      ...r,
      gains: new Map(
        upgrades(r.team, pool, capacity).map((m) => [m.add, m.gain]),
      ),
    }));
  const bySlot = new Map();
  for (const m of upgrades(team, pool, capacity)) {
    const line = team.optimize([...team.players, m.add]);
    const displaced = ids(team.best).find((id) => !ids(line).includes(id));
    const slot = displaced
      ? team.best.line.find((x) => x[1] === displaced)[0]
      : line.line.find((x) => x[1] === m.add)[0];
    const key = displaced || slot;
    const candidates = options(team, [m.add], capacity, future);
    if (!candidates.length) continue;
    const demand = league
      .filter((r) => r.gains.has(m.add))
      .map((r) => ({
        id: r.id,
        budget: r.budget,
        gain: r.gains.get(m.add),
        opponent: r.opponent,
        incomplete: r.team.incomplete,
      }))
      .sort(
        (a, b) => Number(b.opponent) - Number(a.opponent) || b.gain - a.gain,
      );
    if (!bySlot.has(key)) bySlot.set(key, []);
    bySlot.get(key).push({
      ...candidates[0],
      add: m.add,
      slot,
      displaced,
      demand,
      candidates,
    });
  }
  // Rival demand breaks exact point ties only. It is not a claim probability.
  const order = (a, b) =>
    b.gain - a.gain ||
    (b.future ?? 0) - (a.future ?? 0) ||
    b.demand.length - a.demand.length ||
    rank(a, b) ||
    a.add.localeCompare(b.add);
  const groups = [...bySlot.values()]
    .map((g) => g.sort(order))
    .sort((a, b) => order(a[0], b[0]));
  const leads = groups.map((g) => g[0]);
  const pairs = leads.flatMap((a, i) =>
    leads
      .slice(i + 1)
      .flatMap((b) =>
        options(team, [a.add, b.add], capacity, future).slice(0, 1),
      ),
  );
  const pair = pairs.sort(rank)[0];
  return {
    groups,
    pair: pair && pair.gain > leads[0].gain ? pair : null,
    checked: league.length,
  };
}
