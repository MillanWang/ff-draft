import { decisions } from "./decisions.mjs";
import { context, evaluate } from "./engine.mjs";
import { SLOT_NAMES, normTeam } from "./lineup.mjs";
const $ = (id) => document.getElementById(id);
const api = "https://api.sleeper.app/v1/";
const league = api + "league/1389705493550727168";
const owner = "1400368242081452032";
async function get(url) {
  const res = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw Error("Feed unavailable (" + res.status + ")");
  return res.json();
}
async function games(year, w) {
  try {
    return await liveGames(year, w);
  } catch {
    const weeks = await get("./kickoffs-" + year + ".json");
    const map = {};
    for (const [date, home, away] of weeks[w]) {
      for (const team of [home, away]) {
        map[normTeam(team)] = {
          time: Date.parse(date),
          state: "scheduled",
          fallback: true,
        };
      }
    }
    return map;
  }
}
async function liveGames(year, w) {
  const data = await get(
    "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=2&week=" +
      w +
      "&dates=" +
      year,
  );
  const map = {};
  for (const event of data.events)
    for (const c of event.competitions[0].competitors) {
      map[normTeam(c.team.abbreviation)] = {
        time: Date.parse(event.date),
        state: event.status.type.state,
      };
    }
  return map;
}
let db,
  updated = 0,
  selected = 0,
  busy = false,
  live = false;
const escape = (x) =>
  String(x)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const card = (title, body) =>
  '<section class="card"><h2>' + title + "</h2>" + body + "</section>";
const row = (a, b) =>
  '<div class="row"><span>' + a + "</span><b>" + b + "</b></div>";
const clock = (t) => new Date(t).toLocaleString();
async function refresh(force = false) {
  if (busy) return;
  busy = true;
  $("status").textContent = "Checking Sleeper and kickoff times…";
  try {
    const [state, l, rs, users, bracket, players] = await Promise.all([
      get(api + "state/nfl"),
      get(league),
      get(league + "/rosters"),
      get(league + "/users"),
      get(league + "/winners_bracket").catch(() => []),
      force || Date.now() - updated > 900000 ? get(api + "players/nfl") : db,
    ]);
    if (players !== db) {
      db = players;
      updated = Date.now();
    }
    if (state.season !== l.season || state.season_type !== "regular")
      throw Error("League season is inactive");
    if (
      l.roster_positions.filter((x) => x !== "BN").join() !== SLOT_NAMES.join()
    )
      throw Error("Unsupported slots");
    const me = rs.find((r) => r.owner_id === owner);
    const matches = await get(league + "/matchups/" + state.week);
    const ctx = context(
      matches,
      bracket || [],
      me.roster_id,
      state.week,
      l.settings.playoff_week_start,
    );
    const w = selected || ctx.target;
    const planning = w !== state.week;
    const [projections, schedule] = await Promise.all([
      get(api + "projections/nfl/regular/" + state.season + "/" + w),
      games(state.season, w).catch(() => ({})),
    ]);
    const now = Date.now();
    live = Object.values(schedule).some((g) => g.state === "in");
    const name = (id) => escape(db[id]?.full_name || id || "Open");
    const teamName = (id) =>
      escape(
        users.find(
          (u) => u.user_id === rs.find((r) => r.roster_id === id)?.owner_id,
        )?.display_name || id,
      );
    const build = (roster) =>
      evaluate({
        roster,
        match: matches.find((m) => m.roster_id === roster.roster_id),
        db,
        projections,
        rules: l.scoring_settings,
        schedule,
        now,
        planning,
      });
    const t = build(me);
    const opp =
      ctx.opponent && !planning
        ? build(rs.find((r) => r.roster_id === ctx.opponent.roster_id))
        : null;
    const budget = l.settings.waiver_budget - me.settings.waiver_budget_used;
    let intro = ctx.bye
      ? "Playoff bye · Week " + state.week
      : ctx.opponent
        ? "Facing " + teamName(ctx.opponent.roster_id)
        : "No confirmed opponent";
    let body = row(
      me.settings.wins + "–" + me.settings.losses,
      "$" + budget + " FAAB left",
    );
    if (ctx.possible.length)
      body +=
        "<p>Next opponent · winner of " +
        ctx.possible.map(teamName).join(" vs ") +
        "</p>";
    if (opp)
      body += row(
        "Actual points so far",
        matches.find((x) => x.roster_id === me.roster_id).points +
          " vs " +
          ctx.opponent.points,
      );
    if (opp && [t, opp].every((x) => x.safe && !x.pending && !x.incomplete))
      body += row(
        "Best legal totals · estimate",
        t.best.total + " vs " + opp.best.total,
      );
    body +=
      '<select id="week"><option value="0">Auto · Week ' +
      ctx.target +
      "</option>" +
      Array.from(
        { length: Math.max(1, 19 - state.week) },
        (_, i) => state.week + i,
      )
        .map((x) => '<option value="' + x + '">Week ' + x + "</option>")
        .join("") +
      "</select>";
    let html = card(intro, body);
    const ready =
      t.safe && (planning || !!ctx.opponent) && !(ctx.bye && !planning);
    if (Object.values(schedule).some((g) => g.fallback)) {
      html += card(
        "Saved kickoff schedule · Dec 16",
        "Live game status unavailable. Verify kickoff changes and locks in Sleeper.",
      );
    }
    const missing = t.players.filter(
      (id) => !t.locked.has(id) && t.projected(id) == null,
    );
    if (missing.length)
      html += card("Missing projections", missing.map(name).join(", "));
    if (!ready)
      html += card(
        "Advice paused",
        !t.safe
          ? "Incomplete schedule or player data. Check Sleeper."
          : "No competitive matchup confirmed this week.",
      );
    const owned = new Set(rs.flatMap((r) => r.players || []));
    const pool = Object.keys(projections).filter(
      (id) =>
        !owned.has(id) &&
        SLOT_NAMES.includes(db[id]?.position) &&
        t.eligible(id),
    );
    if (ready) {
      const changes = t.best.line
        .filter(([, id]) => id && !t.starters.includes(id))
        .map((x) => name(x[1]));
      const bench = t.starters.filter(
        (id) => id !== "0" && !t.best.line.some((x) => x[1] === id),
      );
      html += card(
        "Week " + w + (planning ? " · Plan ahead" : " · Priority actions"),
        (changes.length
          ? "Start " + changes.join(", ")
          : "No new starters identified") +
          (bench.length
            ? "<p>Bench " + bench.map(name).join(", ") + "</p>"
            : "") +
          (t.incomplete ? "<p>Unfilled slots need review.</p>" : ""),
      );

      const nextWeek = w + 1;
      const follow =
        nextWeek <= 17
          ? await Promise.all([
              get(
                api +
                  "projections/nfl/regular/" +
                  state.season +
                  "/" +
                  nextWeek,
              ),
              games(state.season, nextWeek),
            ])
              .then(([projections, schedule]) =>
                evaluate({
                  roster: me,
                  db,
                  projections,
                  rules: l.scoring_settings,
                  schedule,
                  now,
                  planning: true,
                }),
              )
              .catch(() => null)
          : null;
      const rivals = rs
        .filter((r) => r.roster_id !== me.roster_id)
        .map((r) => ({
          id: r.roster_id,
          team: build(r),
          budget:
            l.settings.waiver_budget - (r.settings.waiver_budget_used || 0),
          opponent:
            w === ctx.target &&
            (ctx.possible.includes(r.roster_id) ||
              ctx.opponent?.roster_id === r.roster_id),
        }));
      const { groups, pair, checked } = decisions(
        t,
        pool,
        l.roster_positions.length,
        follow,
        rivals,
      );
      const signed = (n) => (n > 0 ? "+" : "") + n.toFixed(2);
      const dropText = (m) =>
        m.drops.length
          ? "If dropping " + m.drops.map(name).join(" and ")
          : "No drop needed";
      const next = (m) =>
        m.future == null
          ? "Next week unavailable"
          : "W" + nextWeek + " " + signed(m.future);
      const tradeoff = (m) =>
        dropText(m) +
        (m.drops.some(
          (d) => !m.adds.some((a) => db[a].position === db[d].position),
        )
          ? " · reduces depth at " +
            [
              ...new Set(
                m.drops
                  .filter(
                    (d) =>
                      !m.adds.some((a) => db[a].position === db[d].position),
                  )
                  .map((d) => escape(db[d].position)),
              ),
            ].join(", ")
          : "") +
        " · " +
        next(m) +
        " · backup loss up to " +
        m.depthLoss.toFixed(2);
      if (pair)
        html += card(
          "Week " + w + " · Two pickups together",
          row(pair.adds.map(name).join(" + "), signed(pair.gain)) +
            (pair.gain - groups[0][0].gain < 0.5
              ? "<details><summary>Only " +
                signed(pair.gain - groups[0][0].gain) +
                " beyond the top pickup. Consider keeping your depth.</summary>"
              : "<details open><summary>Combined impact</summary>") +
            "<p>" +
            tradeoff(pair) +
            "</p><small>Best pair among the leading options below, assuming both claims clear.</small></details>",
        );
      html += card(
        "Week " + w + " · Waiver decisions",
        groups
          .map(([m, ...others]) => {
            const alt = others[0],
              gap = alt ? m.gain - alt.gain : null;
            const margin = alt
              ? "<p>" +
                (gap < 0.5 ? "Close call · " : "") +
                "Lead over " +
                name(alt.add) +
                " is " +
                gap.toFixed(2) +
                " points.</p>"
              : "";
            const why = m.displaced
              ? " replaces " +
                name(m.displaced) +
                " (" +
                t.points(m.displaced).toFixed(2) +
                ") in the projected lineup."
              : " fills an open slot.";
            const demand = m.demand
              .map((r) =>
                row(
                  teamName(r.id) +
                    (r.opponent ? " · matchup path" : "") +
                    (r.incomplete ? " · incomplete lineup" : "") +
                    " · $" +
                    r.budget +
                    " left",
                  signed(r.gain),
                ),
              )
              .join("");
            const alternatives = others
              .slice(0, 3)
              .map((x) =>
                row(
                  name(x.add) +
                    " · " +
                    x.demand.length +
                    " other teams benefit",
                  signed(x.gain),
                ),
              )
              .join("");
            return (
              '<article style="padding:12px 0;border-top:1px solid var(--line)">' +
              row(m.slot + " · " + name(m.add), signed(m.gain)) +
              (m.gain < 0.5
                ? "<p>Marginal gain under 0.50. Consider holding.</p>"
                : "") +
              "<p>" +
              name(m.add) +
              " (" +
              t.points(m.add).toFixed(2) +
              ")" +
              why +
              "</p><p>" +
              tradeoff(m) +
              "</p>" +
              margin +
              "<details><summary>League fit · " +
              m.demand.length +
              " of " +
              checked +
              " other teams benefit</summary>" +
              demand +
              "<small>Projected lineup gain if added. This does not predict bids or waiver eligibility.</small></details>" +
              (alternatives
                ? "<details><summary>Alternatives</summary>" +
                  alternatives +
                  "</details>"
                : "") +
              (m.candidates.length > 1
                ? "<details><summary>Other drop scenarios</summary>" +
                  m.candidates
                    .slice(1)
                    .map((x) => "<p>" + tradeoff(x) + "</p>")
                    .join("") +
                  "</details>"
                : "") +
              "</article>"
            );
          })
          .join("") || "No projected gains identified.",
      );
      html +=
        '<p class="dim">Checked ' +
        checked +
        " of " +
        rivals.length +
        " other rosters. Ranked by projected gain, next week, then league demand on ties. Backup loss measures the largest cost of a drop if one movable starter is absent in either evaluated week. Check injuries and waiver rules before claiming.</p>";
      html += card(
        "Week " +
          w +
          " · " +
          (t.pending
            ? "Live points plus unstarted estimates"
            : planning
              ? "Projected lineup"
              : "Best legal lineup") +
          " · " +
          t.best.total,
        t.best.line
          .map(([slot, id, pts]) => {
            const g = schedule[normTeam(db[id]?.team)];
            return row(
              slot +
                " · " +
                name(id) +
                (t.locked.has(id) ? " 🔒" : "") +
                " " +
                escape(db[id]?.injury_status || "") +
                (g ? "<br><small>" + clock(g.time) + "</small>" : ""),
              id ? pts.toFixed(1) : "—",
            );
          })
          .join("") +
          "<p>League scoring estimate. K and DEF use generic PPR. Live games include earned points only.</p>",
      );
    }
    html += card(
      "Player projections",
      '<input id="search" placeholder="Search by name or position"><div id="results"></div>',
    );
    html += card(
      "League · wins and points",
      rs
        .sort(
          (a, b) =>
            b.settings.wins - a.settings.wins ||
            b.settings.fpts - a.settings.fpts,
        )
        .map((r) =>
          row(
            teamName(r.roster_id),
            r.settings.wins + "–" + r.settings.losses + " · " + r.settings.fpts,
          ),
        )
        .join(""),
    );
    $("app").innerHTML = html;
    $("week").value = selected;
    $("week").onchange = (e) => {
      selected = Number(e.target.value);
      refresh();
    };
    $("search").oninput = (e) => {
      const q = e.target.value.toLowerCase().trim();
      $("results").innerHTML = q
        ? [...t.players, ...pool]
            .filter((i) =>
              (name(i) + " " + db[i]?.position).toLowerCase().includes(q),
            )
            .slice(0, 12)
            .map((i) =>
              row(
                name(i) + " · " + escape(db[i]?.position),
                t.projected(i)?.toFixed(1) ?? "—",
              ),
            )
            .join("")
        : "";
    };
    $("status").textContent =
      "Week " +
      w +
      " · refreshed " +
      clock(now) +
      " · injuries " +
      clock(updated);
  } catch (e) {
    $("status").textContent =
      "Refresh failed. Previous advice may be stale. " + e.message;
  } finally {
    busy = false;
  }
}
$("refresh").onclick = () => refresh();
$("forcedb").onclick = () => refresh(true);
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(
      $("status").textContent + "\n" + $("app").innerText,
    );
  } catch {
    $("status").textContent = "Clipboard blocked. Select text to copy.";
  }
};
setInterval(() => {
  if (
    !document.hidden &&
    !$("search")?.matches(":focus") &&
    (live || Date.now() - last >= 300000)
  ) {
    last = Date.now();
    refresh();
  }
}, 60000);
let last = Date.now();
refresh();
