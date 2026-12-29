# Review a lineup decision

Open **Decision journal** in the dashboard. Refresh first, record your final choices, bid and alternative, and download one snapshot before each kickoff window. The export is manual. Save files outside this public repository. The browser includes league and roster data, current and previous transaction records for your team, injury and projection inputs, and your notes. No account or AI service is required.

When scores are final, download the Sleeper matchup JSON for the same league and week. For example, from the repository root with a Week 16 snapshot in Downloads, run

    curl -fsSL https://api.sleeper.app/v1/league/1389705493550727168/matchups/16 -o ~/Downloads/results16.json
    node replay.mjs ~/Downloads/ff-2026-w16-*.json ~/Downloads/results16.json

Use one specific snapshot filename if multiple files match. Replay requires a confirmed opponent and a current-week snapshot. The tool cannot verify the week from a raw results file. Blank totals indicate incomplete result coverage. Compare one snapshot per game when counting wins. Never add multiple snapshots from the same week together.

The submitted score uses Sleeper’s final total. Other rows use the saved starters or a fresh optimization of the saved roster with locks preserved. Above-replacement subtracts the best eligible unrostered projection at each position before selecting starters. It is an experimental comparison. Missing results after transactions remain unknown. Position error is mean absolute error for unlocked, projected roster members with actual results.

The site filters recent drops using an estimated waiting period. Exact waiver processing, private claims and drop restrictions must be checked in Sleeper. The schedule fallback is for the 2026 playoffs. Update league configuration and kickoff data at season rollover.
