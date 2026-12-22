"use client";

import { useState } from "react";
import { Lock, CheckCircle2, Loader2, Sparkles } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { AuthUser, MatchState, PredictionBucket, PredictionRecord } from "@/lib/types";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import { cn } from "@/lib/utils";

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: "0-5", label: "0–5 runs", hint: "Tight over" },
  { value: "6-10", label: "6–10 runs", hint: "Steady scoring" },
  { value: "11+", label: "11+ runs", hint: "Big over" },
];

interface PredictionPanelProps {
  matchId: string;
  match: MatchState | null;
  token: string | null;
  user: AuthUser | null;
  myPredictions: PredictionRecord[];
  onOpenAuth: () => void;
  onPredicted: () => void;
}

export function PredictionPanel({
  matchId,
  match,
  token,
  user,
  myPredictions,
  onOpenAuth,
  onPredicted,
}: PredictionPanelProps) {
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  if (!match) {
    return <div className="h-48 animate-pulse rounded-xl border border-stadium-border bg-stadium-card" />;
  }

  // Pick next open over; if innings 1 final over started, allow predicting Innings 2 Over 1
  const targetSlot: { innings: 1 | 2; over: number } | null =
    match.nextOpenOver !== null
      ? { innings: match.innings, over: match.nextOpenOver }
      : match.innings === 1
        ? { innings: 2, over: 1 }
        : null;

  const alreadyPredictedForTarget =
    targetSlot !== null &&
    myPredictions.some(
      (p) =>
        p.cycleId === match.cycleId &&
        p.innings === targetSlot.innings &&
        p.over === targetSlot.over
    );

  const handleSubmit = async () => {
    if (!user || !token) {
      onOpenAuth();
      return;
    }
    if (!targetSlot || !selectedBucket) return;

    setSubmitting(true);
    setFeedback(null);
    try {
      await api.submitPrediction(matchId, token, {
        innings: targetSlot.innings,
        over: targetSlot.over,
        bucket: selectedBucket,
      });
      setFeedback({
        kind: "ok",
        text: `Locked in ${selectedBucket} runs for Innings ${targetSlot.innings}, Over ${targetSlot.over}.`,
      });
      setSelectedBucket(null);
      onPredicted();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not submit prediction";
      setFeedback({ kind: "err", text: msg });
      if (err instanceof ApiError && err.status === 409) {
        onPredicted();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-stadium-border bg-stadium-surface p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-white">
              <Sparkles className="h-4 w-4 text-stadium-accent" />
              Predict Next Over
            </h2>
            <p className="mt-0.5 text-xs text-stadium-muted">
              10 pts exact bucket · 3 pts adjacent bucket · locks on ball 1
            </p>
          </div>
          {targetSlot ? (
            <Badge variant="accent">
              Inn {targetSlot.innings} · Over {targetSlot.over}
            </Badge>
          ) : (
            <Badge variant="default">
              <Lock className="h-3 w-3" />
              Closed
            </Badge>
          )}
        </div>

        {!targetSlot ? (
          <p className="mt-4 rounded-lg border border-stadium-border bg-stadium-bg p-3 text-xs text-stadium-muted">
            Final over of the chase is in progress. A fresh cycle opens right after this match finishes.
          </p>
        ) : alreadyPredictedForTarget ? (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              Prediction locked for Innings {targetSlot.innings}, Over {targetSlot.over}. Points score automatically when the over ends.
            </span>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Select run bucket">
              {BUCKETS.map((b) => {
                const active = selectedBucket === b.value;
                return (
                  <button
                    key={b.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setSelectedBucket(b.value);
                      setFeedback(null);
                    }}
                    className={cn(
                      "rounded-xl border px-2 py-3 text-center transition-colors",
                      active
                        ? "border-stadium-accent bg-stadium-accent/15 text-white"
                        : "border-stadium-border bg-stadium-bg text-slate-300 hover:border-slate-500"
                    )}
                  >
                    <p className="text-sm font-extrabold tabular-nums">{b.label}</p>
                    <p className="mt-0.5 text-[10px] text-stadium-muted">{b.hint}</p>
                  </button>
                );
              })}
            </div>

            {user ? (
              <Button
                type="button"
                className="w-full"
                disabled={!selectedBucket || submitting}
                onClick={handleSubmit}
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                Lock In Prediction
              </Button>
            ) : (
              <Button type="button" variant="secondary" className="w-full" onClick={onOpenAuth}>
                Sign in to submit your prediction
              </Button>
            )}
          </div>
        )}

        {feedback && (
          <p
            role={feedback.kind === "err" ? "alert" : "status"}
            className={cn(
              "mt-3 rounded-lg border px-3 py-2 text-xs",
              feedback.kind === "ok"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-red-500/40 bg-red-500/10 text-red-300"
            )}
          >
            {feedback.text}
          </p>
        )}
      </section>

      <section className="rounded-xl border border-stadium-border bg-stadium-surface p-4">
        <h3 className="text-xs font-bold uppercase tracking-wide text-stadium-muted">
          Your Recent Predictions
        </h3>
        {!user ? (
          <p className="mt-2 text-xs text-stadium-muted">
            Sign in to track your predictions and points.
          </p>
        ) : myPredictions.length === 0 ? (
          <p className="mt-2 text-xs text-stadium-muted">
            No predictions yet — pick a bucket above before the next over starts.
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {myPredictions.map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-stadium-border bg-stadium-bg px-3 py-2 text-xs"
              >
                <div>
                  <p className="font-semibold text-slate-200 tabular-nums">
                    C{p.cycleId} · Inn {p.innings}, Over {p.over}
                  </p>
                  <p className="text-stadium-muted">
                    Pick: <span className="font-semibold text-white">{p.bucket}</span>
                    {p.scored && p.actualRuns !== null && (
                      <>
                        {" "}
                        · Actual: <span className="font-semibold text-white">{p.actualRuns} runs</span>
                      </>
                    )}
                  </p>
                </div>
                {p.scored ? (
                  <Badge
                    variant={
                      p.pointsAwarded === 10
                        ? "live"
                        : p.pointsAwarded === 3
                          ? "warning"
                          : "default"
                    }
                  >
                    +{p.pointsAwarded} pts
                  </Badge>
                ) : (
                  <Badge variant="default">Pending</Badge>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}