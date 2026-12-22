"use client";

import type { BallEvent } from "@/lib/types";
import { cn, formatShortTime } from "@/lib/utils";

interface CommentaryFeedProps {
  balls: BallEvent[];
  loading: boolean;
}

function getBallBadgeStyle(ball: BallEvent): { text: string; cls: string } {
  if (ball.isWicket) return { text: "W", cls: "bg-red-600 text-white" };
  if (ball.extraType === "WD") return { text: "WD", cls: "bg-amber-500/20 text-amber-300 border border-amber-500/40" };
  if (ball.extraType === "NB") return { text: "NB", cls: "bg-amber-500/20 text-amber-300 border border-amber-500/40" };
  if (ball.runsOffBat === 6) return { text: "6", cls: "bg-stadium-accent text-white" };
  if (ball.runsOffBat === 4) return { text: "4", cls: "bg-emerald-600 text-white" };
  if (ball.runsOffBat === 0) return { text: "•", cls: "bg-slate-800 text-slate-300" };
  return { text: String(ball.totalRuns), cls: "bg-slate-700 text-white" };
}

export function CommentaryFeed({ balls, loading }: CommentaryFeedProps) {
  if (loading) {
    return (
      <div className="space-y-2.5" aria-busy="true" aria-label="Loading ball commentary">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-16 animate-pulse rounded-xl border border-stadium-border bg-stadium-card"
          />
        ))}
      </div>
    );
  }

  if (balls.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-stadium-border bg-stadium-surface p-6 text-center">
        <p className="text-sm font-semibold text-slate-200">Waiting for the next delivery</p>
        <p className="mt-1 text-xs text-stadium-muted">
          Live ball-by-ball updates stream here every ~2.5 seconds.
        </p>
      </div>
    );
  }

  const latestStrip = balls.slice(0, 10).reverse();

  return (
    <div className="space-y-3">
      <section
        aria-label="Recent deliveries strip"
        className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-stadium-border bg-stadium-surface px-3 py-2 no-scrollbar"
      >
        <span className="mr-1 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-stadium-muted">
          Recent
        </span>
        {latestStrip.map((b) => {
          const badge = getBallBadgeStyle(b);
          return (
            <span
              key={b.seq}
              title={`Seq #${b.seq} · ${b.label}`}
              className={cn(
                "flex h-7 min-w-[28px] shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums",
                badge.cls
              )}
            >
              {badge.text}
            </span>
          );
        })}
      </section>

      <ul className="space-y-2" aria-label="Ball by ball commentary feed">
        {balls.map((ball) => {
          const badge = getBallBadgeStyle(ball);
          return (
            <li
              key={ball.seq}
              className={cn(
                "rounded-xl border bg-stadium-surface p-3 transition-colors",
                ball.isWicket ? "border-red-500/40 bg-red-950/15" : "border-stadium-border"
              )}
            >
              <div className="flex items-start gap-3">
                <div className="flex shrink-0 flex-col items-center gap-1 pt-0.5">
                  <span
                    className={cn(
                      "flex h-8 w-8 items-center justify-center rounded-full text-xs font-extrabold tabular-nums",
                      badge.cls
                    )}
                  >
                    {badge.text}
                  </span>
                  <span className="text-[10px] font-semibold text-stadium-muted tabular-nums">
                    {ball.label}
                  </span>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stadium-muted">
                    <span className="font-semibold text-slate-200">
                      {ball.bowler} to {ball.batter}
                    </span>
                    <span className="tabular-nums">
                      #{ball.seq} · {ball.scoreboardSnapshot.runs}/{ball.scoreboardSnapshot.wickets}{" "}
                      · {formatShortTime(ball.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-sm leading-snug text-slate-100">{ball.commentary}</p>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}