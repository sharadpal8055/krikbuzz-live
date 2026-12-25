"use client";

import type { MatchState } from "@/lib/types";

function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function formatStrikeRate(runs: number, balls: number): string {
  return balls > 0 ? ((runs / balls) * 100).toFixed(1) : "—";
}

function formatEconomy(runsConceded: number, legalBalls: number): string {
  return legalBalls > 0 ? ((runsConceded * 6) / legalBalls).toFixed(2) : "—";
}

export function ScorecardPanel({ match }: { match: MatchState | null }) {
  if (!match) {
    return (
      <section
        aria-label="Scorecard"
        className="rounded-xl border border-stadium-border bg-stadium-surface p-4 text-sm text-stadium-muted"
      >
        Loading scorecard…
      </section>
    );
  }

  const batterRuns = match.battingStats.reduce((total, batter) => total + batter.runs, 0);
  const accountedRuns = batterRuns + match.extras;
  const isReconciled = accountedRuns === match.runs;

  return (
    <div className="space-y-3">
      <section
        aria-label="Batting scorecard"
        className="overflow-hidden rounded-xl border border-stadium-border bg-stadium-surface"
      >
        <div className="flex items-center justify-between gap-3 border-b border-stadium-border px-3 py-3">
          <div>
            <h2 className="text-sm font-bold text-white">Batting</h2>
            <p className="mt-0.5 text-xs text-stadium-muted">
              {match.battingTeam} · Innings {match.innings}
            </p>
          </div>
          <p className="shrink-0 text-right text-sm font-bold tabular-nums text-white">
            {match.runs}/{match.wickets}
            <span className="ml-1 text-xs font-medium text-stadium-muted">
              ({match.overs} ov)
            </span>
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[570px] text-left text-xs tabular-nums">
            <thead className="bg-stadium-bg/70 text-[10px] uppercase tracking-wide text-stadium-muted">
              <tr>
                <th scope="col" className="px-3 py-2 font-semibold">Batter</th>
                <th scope="col" className="px-2 py-2 font-semibold">Dismissal</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">R</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">B</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">4s</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">6s</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">SR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stadium-border/70 text-slate-200">
              {match.battingStats.map((batter) => (
                <tr key={batter.name}>
                  <th scope="row" className="px-3 py-2.5 font-semibold text-white">
                    {batter.name}
                    {!batter.out && (batter.name === match.striker || batter.name === match.nonStriker)
                      ? "*"
                      : ""}
                  </th>
                  <td className="px-2 py-2.5 text-stadium-muted">
                    {batter.out ? batter.dismissal : "not out"}
                  </td>
                  <td className="px-2 py-2.5 text-right font-bold text-white">{batter.runs}</td>
                  <td className="px-2 py-2.5 text-right">{batter.balls}</td>
                  <td className="px-2 py-2.5 text-right">{batter.fours}</td>
                  <td className="px-2 py-2.5 text-right">{batter.sixes}</td>
                  <td className="px-3 py-2.5 text-right">{formatStrikeRate(batter.runs, batter.balls)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-stadium-border px-3 py-2.5 text-xs">
          <span className="text-stadium-muted">Batters {batterRuns} + Extras {match.extras}</span>
          <span className="font-bold tabular-nums text-white">
            Total {match.runs}/{match.wickets}
          </span>
        </div>
        {!isReconciled && (
          <p
            role="status"
            aria-live="polite"
            className="border-t border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
          >
            Scorecard is syncing: batters and extras add to {accountedRuns}; live total is {match.runs}.
          </p>
        )}
      </section>

      <section
        aria-label="Bowling scorecard"
        className="overflow-hidden rounded-xl border border-stadium-border bg-stadium-surface"
      >
        <div className="border-b border-stadium-border px-3 py-3">
          <h2 className="text-sm font-bold text-white">Bowling</h2>
          <p className="mt-0.5 text-xs text-stadium-muted">{match.bowlingTeam}</p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[450px] text-left text-xs tabular-nums">
            <thead className="bg-stadium-bg/70 text-[10px] uppercase tracking-wide text-stadium-muted">
              <tr>
                <th scope="col" className="px-3 py-2 font-semibold">Bowler</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">O</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">R</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">W</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">WD</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">NB</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Econ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stadium-border/70 text-slate-200">
              {match.bowlingStats.map((bowler) => (
                <tr key={bowler.name}>
                  <th scope="row" className="px-3 py-2.5 font-semibold text-white">
                    {bowler.name}
                  </th>
                  <td className="px-2 py-2.5 text-right">{formatOvers(bowler.legalBalls)}</td>
                  <td className="px-2 py-2.5 text-right font-bold text-white">{bowler.runsConceded}</td>
                  <td className="px-2 py-2.5 text-right">{bowler.wickets}</td>
                  <td className="px-2 py-2.5 text-right">{bowler.wides}</td>
                  <td className="px-2 py-2.5 text-right">{bowler.noBalls}</td>
                  <td className="px-3 py-2.5 text-right">
                    {formatEconomy(bowler.runsConceded, bowler.legalBalls)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
