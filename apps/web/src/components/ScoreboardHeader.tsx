"use client";

import { Radio, WifiOff, RefreshCw, LogOut, UserCircle2 } from "lucide-react";
import type { AuthUser, MatchState } from "@/lib/types";
import type { ConnectionStatus } from "@/lib/useMatchSocket";
import { formatShortTime } from "@/lib/utils";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { WicketAlertButton } from "./WicketAlertButton";

interface ScoreboardHeaderProps {
  matchId: string;
  match: MatchState | null;
  status: ConnectionStatus;
  replayedCount: number;
  offlineCacheSavedAt: string | null;
  user: AuthUser | null;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export function ScoreboardHeader({
  matchId,
  match,
  status,
  replayedCount,
  offlineCacheSavedAt,
  user,
  onOpenAuth,
  onLogout,
}: ScoreboardHeaderProps) {
  const statusBadge = () => {
    if (status === "live") {
      return (
        <Badge variant="live" aria-live="polite">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
          LIVE
        </Badge>
      );
    }
    if (status === "offline") {
      return (
        <Badge variant="danger" aria-live="polite">
          <WifiOff className="h-3 w-3" />
          OFFLINE
        </Badge>
      );
    }
    return (
      <Badge variant="warning" aria-live="polite">
        <RefreshCw className="h-3 w-3 animate-spin" />
        {status === "connecting" ? "CONNECTING" : "RECONNECTING"}
      </Badge>
    );
  };

  const runsNeeded =
    match && match.innings === 2 && match.target !== null
      ? Math.max(0, match.target - match.runs)
      : null;
  const ballsRemaining =
    match && match.innings === 2
      ? Math.max(0, match.oversPerInnings * 6 - match.legalBalls)
      : null;
  const strikerStats = match?.battingStats.find(
    (player) => player.name === match.striker
  );
  const nonStrikerStats = match?.battingStats.find(
    (player) => player.name === match.nonStriker
  );
  const bowlerStats = match?.bowlingStats.find(
    (player) => player.name === match.bowler
  );
  const bowlerOvers = bowlerStats
    ? `${Math.floor(bowlerStats.legalBalls / 6)}.${bowlerStats.legalBalls % 6}`
    : "0.0";

  return (
    <header className="sticky top-0 z-30 border-b border-stadium-border bg-stadium-surface/95 backdrop-blur-md">
      <div className="mx-auto max-w-2xl px-3.5 py-2.5 sm:px-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stadium-accent text-xs font-black text-white">
              KB
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-bold text-white">Krikbuzz Live</h1>
                {statusBadge()}
              </div>
              <p className="truncate text-[11px] text-stadium-muted">
                {match ? match.title : "Loading match centre…"}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <WicketAlertButton matchId={matchId} />
            {user ? (
              <>
                <span className="hidden max-w-[110px] truncate text-xs font-medium text-slate-200 sm:inline">
                  {user.name}
                </span>
                <Badge variant={user.role === "admin" ? "accent" : "default"}>
                  {user.role.toUpperCase()}
                </Badge>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={onLogout}
                  aria-label={`Log out ${user.name}`}
                >
                  <LogOut className="h-4 w-4" />
                </Button>
              </>
            ) : (
              <Button variant="primary" size="sm" onClick={onOpenAuth}>
                <UserCircle2 className="h-3.5 w-3.5" />
                Sign In
              </Button>
            )}
          </div>
        </div>

        {status === "offline" && (
          <p
            role="status"
            aria-live="polite"
            className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] font-medium text-amber-200"
          >
            Offline mode — showing cached scoreboard &amp; last 30 balls
            {offlineCacheSavedAt ? ` (saved ${formatShortTime(offlineCacheSavedAt)})` : ""}. Missed balls will replay automatically when you reconnect.
          </p>
        )}

        {match ? (
          <div className="mt-2.5 rounded-xl border border-stadium-border bg-stadium-bg/90 px-3 py-2.5">
            <div className="flex items-baseline justify-between gap-3">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-orange-300">
                  <Radio className="h-3 w-3 shrink-0" />
                  <span className="truncate">{match.battingTeam}</span>
                  <span className="text-stadium-muted">· Inn {match.innings}</span>
                </p>
                <div className="mt-0.5 flex items-baseline gap-2 tabular-nums">
                  <span
                    className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl"
                    aria-label={`Score ${match.runs} for ${match.wickets}`}
                  >
                    {match.runs}/{match.wickets}
                  </span>
                  <span className="text-sm font-semibold text-slate-300">({match.overs})</span>
                </div>
              </div>

              <div className="text-right tabular-nums">
                <p className="text-[11px] font-medium text-stadium-muted">CRR</p>
                <p className="text-sm font-bold text-white">{match.runRate.toFixed(2)}</p>
                {match.target !== null && runsNeeded !== null && ballsRemaining !== null ? (
                  <p className="mt-0.5 text-[11px] font-semibold text-amber-300">
                    Need {runsNeeded} off {ballsRemaining}
                  </p>
                ) : (
                  <p className="mt-0.5 text-[11px] text-stadium-muted">
                    {match.oversPerInnings} ov T5
                  </p>
                )}
              </div>
            </div>

            <div className="mt-2 grid grid-cols-2 gap-2 border-t border-stadium-border/70 pt-1.5 text-[11px] text-slate-300">
              <div className="min-w-0">
                <p className="mb-0.5 text-[9px] font-bold uppercase tracking-wide text-stadium-muted">
                  At crease
                </p>
                <p className="truncate">
                  <span className="font-semibold text-white">{match.striker}*</span>
                  <span className="ml-1 tabular-nums font-bold text-amber-300">
                    {strikerStats ? `${strikerStats.runs} (${strikerStats.balls})` : "0 (0)"}
                  </span>
                </p>
                <p className="truncate">
                  <span className="font-medium text-slate-200">{match.nonStriker}</span>
                  <span className="ml-1 tabular-nums font-bold text-slate-100">
                    {nonStrikerStats
                      ? `${nonStrikerStats.runs} (${nonStrikerStats.balls})`
                      : "0 (0)"}
                  </span>
                </p>
              </div>
              <div className="min-w-0 text-right">
                <p className="mb-0.5 text-[9px] font-bold uppercase tracking-wide text-stadium-muted">
                  Bowling
                </p>
                <p className="truncate font-medium text-slate-200">{match.bowler}</p>
                <p
                  className="tabular-nums font-bold text-emerald-300"
                  aria-label={`${bowlerStats?.wickets ?? 0} wickets for ${bowlerStats?.runsConceded ?? 0} runs in ${bowlerOvers} overs`}
                >
                  {bowlerStats?.wickets ?? 0}/{bowlerStats?.runsConceded ?? 0}
                  <span className="ml-1 font-medium text-slate-300">
                    ({bowlerOvers} ov)
                  </span>
                </p>
              </div>
            </div>

            {replayedCount > 0 && (
              <p
                role="status"
                aria-live="polite"
                className="mt-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300"
              >
                Caught up! Replayed {replayedCount} missed ball(s) in sequence.
              </p>
            )}
          </div>
        ) : (
          <div className="mt-2.5 h-[88px] animate-pulse rounded-xl border border-stadium-border bg-stadium-card" />
        )}
      </div>
    </header>
  );
}