"use client";

import { useState } from "react";
import { ShieldCheck, Zap, Loader2, FastForward } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { MatchState } from "@/lib/types";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";

type WicketKind = "BOWLED" | "CAUGHT" | "LBW" | "RUN_OUT" | "STUMPED";

interface AdminPanelProps {
  matchId: string;
  match: MatchState | null;
  token: string;
  onSimulated?: () => void;
}

export function AdminPanel({ matchId, match, token, onSimulated }: AdminPanelProps) {
  const [wicketType, setWicketType] = useState<WicketKind>("BOWLED");
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const fire = async (
    label: string,
    payload: Parameters<typeof api.simulateBall>[2]
  ) => {
    setBusyLabel(label);
    setFeedback(null);
    try {
      const res = await api.simulateBall(matchId, token, payload);
      setFeedback({
        kind: "ok",
        text:
          res.balls.length > 1
            ? `Simulated ${res.balls.length} balls (latest #${res.ball.seq} · ${res.ball.label}).`
            : `Fired #${res.ball.seq} (${res.ball.label}): ${res.ball.commentary}`,
      });
      onSimulated?.();
    } catch (err) {
      setFeedback({
        kind: "err",
        text:
          err instanceof ApiError
            ? `Error (${err.status}): ${err.message}`
            : "Could not simulate delivery.",
      });
    } finally {
      setBusyLabel(null);
    }
  };

  const disabled = busyLabel !== null;

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-stadium-border bg-stadium-surface p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-white">
              <ShieldCheck className="h-4 w-4 text-stadium-accent" />
              Admin Control Panel
            </h2>
            <p className="mt-0.5 text-xs text-stadium-muted">
              Protected by Bearer JWT + <code className="text-slate-300">requireRole(&quot;admin&quot;)</code>.
              Injects deterministic deliveries into the live WebSocket stream.
            </p>
          </div>
          {match && (
            <Badge variant="accent">
              C{match.cycleId} · #{match.lastSeq}
            </Badge>
          )}
        </div>

        <div className="mt-4">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-stadium-muted">
            Runs off bat
          </p>
          <div className="grid grid-cols-5 gap-2">
            {[0, 1, 2, 4, 6].map((runs) => {
              const label = `run-${runs}`;
              return (
                <Button
                  key={runs}
                  type="button"
                  variant={runs >= 4 ? "primary" : "secondary"}
                  disabled={disabled}
                  onClick={() => void fire(label, { runsOffBat: runs })}
                  aria-label={`Simulate ${runs} runs`}
                  className="tabular-nums"
                >
                  {busyLabel === label ? <Loader2 className="h-4 w-4 animate-spin" /> : runs}
                </Button>
              );
            })}
          </div>
        </div>

        <div className="mt-4">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-stadium-muted">
            Extras
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={disabled}
              onClick={() => void fire("wd", { extraType: "WD", runsOffBat: 0 })}
            >
              {busyLabel === "wd" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Wide (+1 WD)
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={disabled}
              onClick={() => void fire("nb", { extraType: "NB", runsOffBat: 0 })}
            >
              {busyLabel === "nb" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              No-Ball (+1 NB)
            </Button>
          </div>
        </div>

        <div className="mt-4">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-stadium-muted">
            Wicket (triggers Web Push if enabled)
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Wicket dismissal type"
              value={wicketType}
              onChange={(e) => setWicketType(e.target.value as WicketKind)}
              className="h-10 flex-1 rounded-lg border border-stadium-border bg-stadium-bg px-3 text-xs font-semibold text-white"
            >
              <option value="BOWLED">BOWLED</option>
              <option value="CAUGHT">CAUGHT</option>
              <option value="LBW">LBW</option>
              <option value="RUN_OUT">RUN_OUT</option>
              <option value="STUMPED">STUMPED</option>
            </select>
            <Button
              type="button"
              variant="danger"
              disabled={disabled}
              onClick={() => void fire("wicket", { isWicket: true, wicketType })}
            >
              {busyLabel === "wicket" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Zap className="h-4 w-4" />
              )}
              Trigger Wicket
            </Button>
          </div>
        </div>

        <div className="mt-4 border-t border-stadium-border pt-3">
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={disabled}
              onClick={() => void fire("random-1", {})}
            >
              {busyLabel === "random-1" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Random Ball
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={disabled}
              onClick={() => void fire("over-6", { count: 6 })}
            >
              {busyLabel === "over-6" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FastForward className="h-3.5 w-3.5" />
              )}
              Simulate 6 Balls
            </Button>
          </div>
        </div>

        {feedback && (
          <p
            role={feedback.kind === "err" ? "alert" : "status"}
            className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
              feedback.kind === "ok"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-red-500/40 bg-red-500/10 text-red-300"
            }`}
          >
            {feedback.text}
          </p>
        )}
      </section>
    </div>
  );
}