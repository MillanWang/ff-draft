import { normTeam, SLOT_NAMES } from "./lineup.mjs";
const kickoff = (id, db, schedule) => schedule[normTeam(db[id]?.team)]?.time;
const names = (line) => line.map((x) => x[1]).filter(Boolean);
const uncertain = (p) =>
  ["Questionable", "Doubtful", "Out"].includes(p?.injury_status);

// Keep selected starters fixed. Sort only within each unlocked position.
export function flexibility(team, db, schedule) {
  const line = team.best.line.map((row) => [...row]);
  const changes = [];
  for (const pos of ["RB", "WR", "TE"]) {
    const indices = line.flatMap(([slot, id], i) =>
      id &&
      !team.locked.has(id) &&
      db[id].position === pos &&
      (slot === pos || slot === "FLEX")
        ? [i]
        : [],
    );
    const dedicated = indices.filter((i) => line[i][0] === pos).length;
    const sorted = indices
      .map((i) => line[i])
      .sort(
        (a, b) =>
          kickoff(a[1], db, schedule) - kickoff(b[1], db, schedule) ||
          Number(uncertain(db[a[1]])) - Number(uncertain(db[b[1]])) ||
          Number(team.starters.indexOf(a[1]) >= 6) -
            Number(team.starters.indexOf(b[1]) >= 6),
      );
    indices.forEach((i, j) => {
      const [, id, points] = sorted[j];
      const target = j < dedicated ? pos : "FLEX";
      line[i] = [target, id, points];
      const old = SLOT_NAMES[team.starters.indexOf(id)];
      if (old && old !== target)
        changes.push({ id, target, time: kickoff(id, db, schedule) });
    });
  }
  return { line, changes };
}

export function clearance(transactions, settings, now) {
  const until = new Map();
  for (const tx of transactions || []) {
    if (tx.status !== "complete") continue;
    for (const id of Object.keys(tx.drops || {})) {
      const time =
        tx.status_updated + 86400000 * (settings.waiver_clear_days || 0);
      if (time > now) until.set(id, Math.max(time, until.get(id) || 0));
    }
  }
  return until;
}

export function contingencies(team, db, schedule, pool, rivals) {
  const lineup = names(team.best.line);
  return team.players
    .filter((id) => uncertain(db[id]) && !team.locked.has(id))
    .flatMap((id) => {
      const pos = db[id].position;
      const time = kickoff(id, db, schedule);
      if (!time || (!lineup.includes(id) && !team.starters.includes(id)))
        return [];
      const later = (x) => kickoff(x, db, schedule) >= time;
      const available = team.players.filter(
        (x) => x !== id && (lineup.includes(x) || later(x)),
      );
      const fallback = team.optimize(available);
      const replacement = names(fallback.line).find((x) => !lineup.includes(x));
      const free = pool
        .filter((x) => db[x].position === pos && later(x) && !uncertain(db[x]))
        .sort((a, b) => team.points(b) - team.points(a))[0];
      const backups = rivals.flatMap((r) =>
        r.team.players
          .filter(
            (x) =>
              db[x]?.team === db[id].team &&
              db[x].position === pos &&
              db[x].depth_chart_order === 2 &&
              db[id].depth_chart_order === 1,
          )
          .map((x) => ({ x, r: r.id })),
      );
      return [{ id, time, replacement, free, backups }];
    });
}
