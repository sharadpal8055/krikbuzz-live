"use client";

import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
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
import { AuthModal } from "./AuthModal";
import { Button } from "./ui/button";

type TabId = "commentary" | "predict" | "leaderboard" | "chat" | "ask";

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "commentary", label: "Commentary" },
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
    retry,
    refreshLeaderboard,
    appendChatMessage,
  } = useMatchSocket(matchId);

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

  // Refresh user's scored prediction rows whenever leaderboard updates
  useEffect(() => {
    if (token) {
      void loadMyPredictions(token);
    }
  }, [leaderboard.length, match?.currentOver, match?.cycleId, loadMyPredictions, token]);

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
    const idx = TABS.findIndex((t) => t.id === activeTab);
    if (e.key === "ArrowRight") {
      e.preventDefault();
      setActiveTab(TABS[(idx + 1) % TABS.length].id);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setActiveTab(TABS[(idx - 1 + TABS.length) % TABS.length].id);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveTab(TABS[0].id);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveTab(TABS[TABS.length - 1].id);
    }
  };

  return (
    <div className="min-h-screen bg-stadium-bg">
      <ScoreboardHeader
        match={match}
        status={status}
        replayedCount={replayedCount}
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
          {TABS.map((tab) => {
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
          {activeTab === "commentary" && <CommentaryFeed balls={balls} loading={loading} />}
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