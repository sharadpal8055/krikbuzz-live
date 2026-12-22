"use client";

import { Trophy } from "lucide-react";
import type { LeaderboardEntry } from "@/lib/types";
import { cn } from "@/lib/utils";

interface LeaderboardPanelProps {
  entries: LeaderboardEntry[];
  currentUserId?: string;
  loading: boolean;
}

export function LeaderboardPanel({
  entries,
  currentUserId,
  loading,
}: LeaderboardPanelProps) {
  if (loading) {
    return (
      <div className="space-y-2" aria-busy="true">
        {[1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-14 animate-pulse rounded-xl border border-stadium-border bg-stadium-card"
          />
        ))}
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-stadium-border bg-stadium-surface p-6 text-center">
        <Trophy className="mx-auto h-6 w-6 text-stadium-muted" />
        <p className="mt-2 text-sm font-semibold text-slate-200">Leaderboard is wide open</p>
        <p className="mt-1 text-xs text-stadium-muted">
          Predict the next over to claim the top spot when scoring updates live.
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-stadium-border bg-stadium-surface">
      <div className="grid grid-cols-[44px_1fr_76px_70px] items-center border-b border-stadium-border bg-stadium-card px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-stadium-muted">
        <span>#</span>
        <span>Fan</span>
        <span className="text-right">Hits</span>
        <span className="text-right">Pts</span>
      </div>
      <ul className="divide-y divide-stadium-border/70" aria-label="Live prediction leaderboard">
        {entries.map((entry) => {
          const isMe = currentUserId && entry.userId === currentUserId;
          return (
            <li
              key={entry.userId}
              className={cn(
                "grid grid-cols-[44px_1fr_76px_70px] items-center px-3 py-2.5 text-sm",
                isMe && "bg-stadium-accent/10"
              )}
            >
              <span
                className={cn(
                  "text-xs font-extrabold tabular-nums",
                  entry.rank === 1
                    ? "text-amber-300"
                    : entry.rank === 2
                      ? "text-slate-300"
                      : entry.rank === 3
                        ? "text-orange-400"
                        : "text-stadium-muted"
                )}
              >
                {entry.rank}
              </span>
              <span className="truncate font-semibold text-slate-100">
                {entry.name}
                {isMe && <span className="ml-1.5 text-[10px] font-bold text-stadium-accent">YOU</span>}
              </span>
              <span className="text-right text-[11px] text-stadium-muted tabular-nums">
                {entry.exactHits}E · {entry.closeHits}C
              </span>
              <span className="text-right text-sm font-extrabold text-white tabular-nums">
                {entry.points}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}