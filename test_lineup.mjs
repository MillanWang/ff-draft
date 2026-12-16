// Tests for lock-aware lineup logic. Run: node test_lineup.mjs
import { buildLineup, diffLineup, lockImpact, computeLocks, lockWarnings, normTeam, SLOT_NAMES } from './lineup.mjs';

let pass = 0, fail = 0;
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function check(name, got, want){
  if(eq(got, want)){ pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
}
function ok(name, cond){
  if(cond){ pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} (expected truthy)`); }
}

// ---- synthetic roster (mirrors the real Week-4 Pittman situation) ----
const P = {
  burrow:['QB',18.0], bijan:['RB',22.0], kyren:['RB',13.6], pittman:['WR',9.3],
  flowers:['WR',17.5], kittle:['TE',11.8], fannin:['TE',11.7], swift:['RB',16.6],
  mevis:['K',7.7], min:['DEF',9.7], jj:['WR',16.4], odunze:['WR',8.5],
  stafford:['QB',16.3], pollard:['RB',9.5],
};
const TEAM = {
  burrow:'CIN', bijan:'ATL', kyren:'LAR', pittman:'PIT', flowers:'BAL', kittle:'SF',
  fannin:'CLE', swift:'CHI', mevis:'LAR', min:'MIN', jj:'MIN', odunze:'CHI',
  stafford:'LAR', pollard:'TEN',
};
const posOf = id => P[id][0];
const projOf = id => P[id][1];
const getTeam = id => TEAM[id];
const players = Object.keys(P);
// slot order: QB,RB,RB,WR,WR,TE,FLEX,FLEX,K,DEF
const currentStarters = ['burrow','bijan','kyren','pittman','flowers','kittle','fannin','swift','mevis','min'];

console.log('SLOT_NAMES:', SLOT_NAMES.join(','));

console.log('\n[1] Team normalization');
check('WSH->WAS', normTeam('WSH'), 'WAS');
check('LA->LAR', normTeam('LA'), 'LAR');
check('JAX stays', normTeam('JAX'), 'JAX');
check('lowercase cin->CIN', normTeam('cin'), 'CIN');

console.log('\n[2] Unrestricted optimizer (no locks) picks the best bodies');
const free = buildLineup({ players, projOf, posOf, locked: new Set(), currentStarters });
const freeBodies = new Set(free.line.map(([,id])=>id));
ok('starts JJ (16.4) over Pittman (9.3)', freeBodies.has('jj') && !freeBodies.has('pittman'));
ok('starts Kyren and Fannin in FLEX', freeBodies.has('kyren') && freeBodies.has('fannin'));
check('free total = 145.0', free.total, 145.0);

console.log('\n[3] Lock-aware optimizer — the Pittman scenario (Pittman + Fannin locked in)');
const locked = new Set(['pittman','fannin']);
const lk = buildLineup({ players, projOf, posOf, locked, currentStarters });
const lkBodies = new Set(lk.line.map(([,id])=>id));
ok('Pittman stays frozen in lineup (locked starter)', lkBodies.has('pittman'));
ok('Fannin stays frozen in lineup (locked starter)', lkBodies.has('fannin'));
ok('JJ still gets in via FLEX (legal rearrangement)', lkBodies.has('jj'));
ok('Kyren drops out (bumped by JJ)', !lkBodies.has('kyren'));
check('lock-aware total = 140.7', lk.total, 140.7);

console.log('\n[4] Legal swap suggestion is actionable (both players unlocked)');
const { toStart, toBench } = diffLineup(currentStarters, lk.line);
check('start JJ', toStart, ['jj']);
check('bench Kyren', toBench, ['kyren']);
ok('neither side of the swap is locked', !locked.has('jj') && !locked.has('kyren'));

console.log('\n[5] Lock impact explains the cost of the frozen player');
const impact = lockImpact({ freeLine: free.line, lockedLine: lk.line });
check('forced to start Pittman (locked)', impact.forcedIn, ['pittman']);
check('would have started Kyren instead', impact.missedOut, ['kyren']);
check('lock cost = 4.3 pts', impact.cost, 4.3);

console.log('\n[6] computeLocks — live points fallback');
const byPoints = computeLocks({ ids: players, playersPoints: { pittman: 3.5, fannin: 9.5 } });
ok('Pittman locked (3.5 pts)', byPoints.has('pittman'));
ok('Fannin locked (9.5 pts)', byPoints.has('fannin'));
ok('JJ not locked (0 pts)', !byPoints.has('jj'));

console.log('\n[7] computeLocks — schedule status (primary signal)');
const schedule = {
  PIT: { status: 'in', kickoffMs: 1000 },     // Pittman's game in progress
  CLE: { status: 'post', kickoffMs: 500 },    // Fannin's game done
  MIN: { status: 'pre', kickoffMs: 9e15 },    // JJ/MIN not started
  BAL: { status: 'pre', kickoffMs: 9e15 },
};
const bySched = computeLocks({ ids: players, schedule, getTeam, nowMs: 2000 });
ok('Pittman locked (game in)', bySched.has('pittman'));
ok('Fannin locked (game post)', bySched.has('fannin'));
ok('JJ not locked (pre)', !bySched.has('jj'));

console.log('\n[8] computeLocks — kickoff time passed');
const sched2 = { MIN: { status: 'pre', kickoffMs: 1000 } };
ok('locks once now >= kickoff', computeLocks({ ids:['jj'], schedule: sched2, getTeam, nowMs: 2000 }).has('jj'));
ok('not locked before kickoff', !computeLocks({ ids:['jj'], schedule: sched2, getTeam, nowMs: 500 }).has('jj'));

console.log('\n[9] lockWarnings — urgency flags + ordering');
const now = 1_000_000_000_000;
const sched3 = {
  MIN: { status:'pre', kickoffMs: now + 60*60*1000 },   // JJ in 1h  -> soon
  CHI: { status:'pre', kickoffMs: now + 5*60*60*1000 },  // Swift 5h  -> not soon
  TEN: { status:'pre', kickoffMs: now - 10*60*1000 },    // Pollard already kicked off -> excluded
};
const warns = lockWarnings({ watch:['jj','swift','pollard'], schedule: sched3, getTeam, nowMs: now });
check('only future kickoffs, sorted soonest-first', warns.map(w=>w.id), ['jj','swift']);
ok('JJ flagged soon (<2h)', warns[0].soon === true);
ok('Swift not soon (5h)', warns[1].soon === false);
check('JJ minutes-to-lock ~60', warns[0].minutes, 60);

console.log(`\n==== RESULT: ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
