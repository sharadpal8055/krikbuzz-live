"use client";

import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { AlertTriangle, RotateCcw, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { useMatchSocket } from "@/lib/useMatchSocket";
import type { AuthUser, PredictionRecord } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ScoreboardHeader } from "./ScoreboardHeader";
import { CommentaryFeed } from "./CommentaryFeed";
import { PredictionPanel } from "./PredictionPanel";
import { LeaderboardPanel } from "./LeaderboardPanel";
import { ChatPanel } from "./ChatPanel";
import { AskMatchPanel } from "./AskMatchPanel";
import { AdminPanel } from "./AdminPanel";
import { AuthModal } from "./AuthModal";
import { ScorecardPanel } from "./ScorecardPanel";
import { Button } from "./ui/button";

type TabId = "commentary" | "scorecard" | "predict" | "leaderboard" | "chat" | "ask" | "admin";

const BASE_TABS: Array<{ id: TabId; label: string }> = [
  { id: "commentary", label: "Commentary" },
  { id: "scorecard", label: "Scorecard" },
  { id: "predict", label: "Predict" },
  { id: "leaderboard", label: "Leaderboard" },
  { id: "chat", label: "Chat" },
  { id: "ask", label: "Ask Match" },
];

const TOKEN_STORAGE_KEY = "krikbuzz:token";

export function MatchCentre({ matchId }: { matchId: string }) {
  const [activeTab, setActiveTab] = useState<TabId>("commentary");
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);

  const {
    match,
    balls,
    leaderboard,
    chatMessages,
    status,
    loading,
    error,
    replayedCount,
    offlineCacheSavedAt,
    retry,
    refreshLeaderboard,
    appendChatMessage,
  } = useMatchSocket(matchId);

  const tabs = useMemo(
    () =>
      user?.role === "admin"
        ? [...BASE_TABS, { id: "admin" as TabId, label: "Admin" }]
        : BASE_TABS,
    [user?.role]
  );

  // Keep dev assets out of the service-worker cache so hot reload cannot serve stale chunks.
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production") {
      void (async () => {
        const registration = await navigator.serviceWorker.getRegistration("/");
        const workerUrl = new URL("/sw.js", window.location.origin).href;
        const workers = [
          registration?.active,
          registration?.waiting,
          registration?.installing,
        ];
        if (registration && workers.some((worker) => worker?.scriptURL === workerUrl)) {
          await registration.unregister();
        }

        const cacheNames = await caches.keys();
        await Promise.all(
          cacheNames
            .filter((name) => name.startsWith("krikbuzz-shell-"))
            .map((name) => caches.delete(name))
        );
      })().catch((error: unknown) => {
        console.error("Failed to remove the development service-worker cache:", error);
      });
      return;
    }

    navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
      console.error("Failed to register the offline service worker:", error);
    });
  }, []);

  const loadMyPredictions = useCallback(
    async (authToken: string) => {
      try {
        const res = await api.getMyPredictions(matchId, authToken);
        setMyPredictions(res.predictions);
      } catch {}
    },
    [matchId]
  );

  // Restore saved session on mount
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {}
    if (!stored) return;

    const currentToken = stored;
    api
      .me(currentToken)
      .then((res) => {
        setToken(currentToken);
        setUser(res.user);
        void loadMyPredictions(currentToken);
      })
      .catch(() => {
        try {
          window.localStorage.removeItem(TOKEN_STORAGE_KEY);
        } catch {}
      });
  }, [loadMyPredictions]);

  useEffect(() => {
    if (token) {
      void loadMyPredictions(token);
    }
  }, [leaderboard.length, match?.currentOver, match?.cycleId, loadMyPredictions, token]);

  useEffect(() => {
    if (activeTab === "admin" && user?.role !== "admin") {
      setActiveTab("commentary");
    }
  }, [activeTab, user?.role]);

  const handleAuthSuccess = (newToken: string, newUser: AuthUser) => {
    setToken(newToken);
    setUser(newUser);
    try {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, newToken);
    } catch {}
    void loadMyPredictions(newToken);
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    setMyPredictions([]);
    try {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {}
  };

  const handleTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = tabs.findIndex((t) => t.id === activeTab);
    if (e.key === "ArrowRight") {
      e.preventDefault();
      setActiveTab(tabs[(idx + 1) % tabs.length].id);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setActiveTab(tabs[(idx - 1 + tabs.length) % tabs.length].id);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveTab(tabs[0].id);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveTab(tabs[tabs.length - 1].id);
    }
  };

  const latestSummary =
    match && match.summaryHistory.length > 0
      ? match.summaryHistory[match.summaryHistory.length - 1]
      : null;

  return (
    <div className="min-h-screen bg-stadium-bg">
      <ScoreboardHeader
        matchId={matchId}
        match={match}
        status={status}
        replayedCount={replayedCount}
        offlineCacheSavedAt={offlineCacheSavedAt}
        user={user}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={handleLogout}
      />

      <main className="mx-auto max-w-2xl px-3.5 pb-10 pt-3 sm:px-4">
        {error && (
          <div
            role="alert"
            className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-xs text-red-200"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <Button variant="danger" size="sm" onClick={retry}>
              <RotateCcw className="h-3.5 w-3.5" />
              Retry
            </Button>
          </div>
        )}

        <div
          role="tablist"
          aria-label="Match centre sections"
          onKeyDown={handleTabKeyDown}
          className="mb-3 flex gap-1.5 overflow-x-auto rounded-xl border border-stadium-border bg-stadium-surface p-1 no-scrollbar"
        >
          {tabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`panel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "shrink-0 rounded-lg px-3 py-2 text-xs font-semibold transition-colors",
                  selected
                    ? "bg-stadium-accent text-white shadow-sm"
                    : "text-stadium-muted hover:bg-stadium-card hover:text-white"
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div
          id={`panel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`tab-${activeTab}`}
          tabIndex={0}
        >
          {activeTab === "scorecard" && <ScorecardPanel match={match} />}

          {activeTab === "commentary" && (
            <div className="space-y-3">
              {latestSummary && (
                <section
                  aria-label="Latest innings summary"
                  className="rounded-xl border border-stadium-accent/35 bg-stadium-accent/10 p-3"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-bold text-orange-200">
                    <span className="flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-stadium-accent" />
                      Last Innings Highlights · {latestSummary.battingTeam} ({latestSummary.runs}/
                      {latestSummary.wickets})
                    </span>
                    <span className="text-[10px] uppercase tracking-wide text-orange-300/80">
                      C{latestSummary.cycleId} Inn {latestSummary.innings}
                    </span>
                  </div>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-snug text-slate-100">
                    {latestSummary.highlights.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </section>
              )}
              <CommentaryFeed balls={balls} loading={loading} />
            </div>
          )}

          {activeTab === "predict" && (
            <PredictionPanel
              matchId={matchId}
              match={match}
              token={token}
              user={user}
              myPredictions={myPredictions}
              onOpenAuth={() => setAuthOpen(true)}
              onPredicted={() => {
                if (token) void loadMyPredictions(token);
                void refreshLeaderboard();
              }}
            />
          )}

          {activeTab === "leaderboard" && (
            <LeaderboardPanel
              entries={leaderboard}
              currentUserId={user?.id}
              loading={loading}
            />
          )}

          {activeTab === "chat" && (
            <ChatPanel
              matchId={matchId}
              messages={chatMessages}
              token={token}
              user={user}
              onOpenAuth={() => setAuthOpen(true)}
              onMessageSent={appendChatMessage}
            />
          )}

          {activeTab === "ask" && <AskMatchPanel matchId={matchId} token={token} />}

          {activeTab === "admin" && user?.role === "admin" && token && (
            <AdminPanel
              matchId={matchId}
              match={match}
              token={token}
              onSimulated={() => {
                void refreshLeaderboard();
              }}
            />
          )}
        </div>
      </main>

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onSuccess={handleAuthSuccess}
      />
    </div>
  );
}