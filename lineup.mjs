// Pure, testable lock-aware lineup logic. No network, no file I/O — all data injected.
// Used by audit.mjs (live data) and test_lineup.mjs (synthetic data).

export const STARTERS = [['QB',1],['RB',2],['WR',2],['TE',1],['FLEX',2],['K',1],['DEF',1]];
export const SLOT_NAMES = STARTERS.flatMap(([s,n]) => Array(n).fill(s)); // QB,RB,RB,WR,WR,TE,FLEX,FLEX,K,DEF
export const FLEX = new Set(['RB','WR','TE']);
export const OUT_STATUSES = new Set(['IR','Out','Doubtful','Sus','PUP','NA','COV','DNR']);

// ESPN/legacy team abbreviations -> Sleeper abbreviations
export const TEAM_ALIAS = { WSH:'WAS', JAC:'JAX', LA:'LAR', OAK:'LV', SD:'LAC', STL:'LAR' };
export function normTeam(t){ if(!t) return t; t = String(t).toUpperCase(); return TEAM_ALIAS[t] || t; }

const round1 = x => Math.round(x*10)/10;
function slotEligible(slot, p){ return slot === 'FLEX' ? FLEX.has(p) : slot === p; }

/**
 * Build the best lineup. Locked players are immovable:
 *  - a locked player who is a current starter stays frozen in his slot
 *  - a locked player on the bench stays benched (can't be slotted in)
 * With locked = empty set this is the ordinary unrestricted optimizer.
 * @returns {line: [slot,id,pts][], total:number}
 */
export function buildLineup({ players, projOf, posOf, locked = new Set(), currentStarters = [] }){
  const line = new Array(SLOT_NAMES.length).fill(null);
  const used = new Set();
  // 1. freeze locked current starters into their existing slots
  for(let i=0;i<SLOT_NAMES.length;i++){
    const raw = currentStarters[i];
    const id = raw && String(raw) !== '0' ? String(raw) : null;
    if(id && locked.has(id)){ line[i] = [SLOT_NAMES[i], id, projOf(id)]; used.add(id); }
  }
  // 2. pool of movable players (unlocked, not already frozen-in)
  const pool = {};
  for(const pid of players){
    const id = String(pid);
    if(locked.has(id) || used.has(id)) continue;
    (pool[posOf(id)] ||= []).push([projOf(id), id]);
  }
  for(const k in pool) pool[k].sort((a,b)=>b[0]-a[0]);
  const take = elig => {
    let best = null;
    for(const p in pool){
      if(!elig(p)) continue;
      const top = pool[p].find(([,id]) => !used.has(id));
      if(top && (!best || top[0] > best[0])) best = top;
    }
    if(best){ used.add(best[1]); return best; }
    return null;
  };
  // 3. fill unfrozen slots: named slots first (in order), then FLEX
  const nonFlex = [], flexIdx = [];
  SLOT_NAMES.forEach((s,i) => (s === 'FLEX' ? flexIdx : nonFlex).push(i));
  for(const i of [...nonFlex, ...flexIdx]){
    if(line[i]) continue;
    const slot = SLOT_NAMES[i];
    const pick = take(p => slotEligible(slot, p));
    line[i] = pick ? [slot, pick[1], pick[0]] : [slot, null, 0];
  }
  const total = round1(line.reduce((a,[,,pt]) => a + (pt||0), 0));
  return { line, total };
}

/** Bodies that must move to go from currentStarters -> optimalLine. */
export function diffLineup(currentStarters, optimalLine){
  const cur = new Set(currentStarters.map(String).filter(x => x && x !== '0'));
  const opt = new Set(optimalLine.map(([,id]) => id).filter(Boolean).map(String));
  return {
    toStart: [...opt].filter(x => !cur.has(x)), // add to lineup
    toBench: [...cur].filter(x => !opt.has(x)), // remove from lineup
  };
}

/** Compare the unrestricted optimal to the lock-aware optimal to explain what locks cost. */
export function lockImpact({ freeLine, lockedLine }){
  const freeB = new Set(freeLine.map(([,id]) => id).filter(Boolean).map(String));
  const lockB = new Set(lockedLine.map(([,id]) => id).filter(Boolean).map(String));
  const sum = l => l.reduce((a,[,,pt]) => a + (pt||0), 0);
  return {
    forcedIn: [...lockB].filter(x => !freeB.has(x)),  // locked players you're stuck starting
    missedOut: [...freeB].filter(x => !lockB.has(x)), // players you'd start if not for a lock
    cost: round1(sum(freeLine) - sum(lockedLine)),
  };
}

/**
 * Determine locked player ids.
 * Primary signal: schedule game status ('in'/'post') or kickoff already passed.
 * Fallback: live points > 0 (player has accrued stats => his game started).
 */
export function computeLocks({ ids, playersPoints = {}, schedule = null, getTeam = null, nowMs = null }){
  const locked = new Set();
  for(const pid of ids){
    const id = String(pid);
    if(schedule && getTeam){
      const g = schedule[normTeam(getTeam(id))];
      if(g){
        if(g.status === 'in' || g.status === 'post'){ locked.add(id); continue; }
        if(g.kickoffMs != null && nowMs != null && nowMs >= g.kickoffMs){ locked.add(id); continue; }
      }
    }
    if((playersPoints[id] || 0) !== 0) locked.add(id);
  }
  return locked;
}

/**
 * Upcoming lock warnings for players you may still want to move.
 * Returns entries sorted by kickoff, flagging those locking soon.
 */
export function lockWarnings({ watch, schedule, getTeam, nowMs, soonMs = 2*3600*1000 }){
  const out = [];
  for(const pid of watch){
    const id = String(pid);
    const g = schedule?.[normTeam(getTeam(id))];
    if(!g || g.kickoffMs == null) continue;
    const delta = g.kickoffMs - nowMs;
    if(delta <= 0) continue; // already locked/kicked off
    out.push({ id, team: normTeam(getTeam(id)), kickoffMs: g.kickoffMs, minutes: Math.round(delta/60000), soon: delta <= soonMs });
  }
  return out.sort((a,b) => a.kickoffMs - b.kickoffMs);
}
