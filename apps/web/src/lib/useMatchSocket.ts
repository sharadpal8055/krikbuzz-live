"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, WS_BASE } from "./api";
import type {
  BallEvent,
  ChatMessageItem,
  InningsSummary,
  LeaderboardEntry,
  MatchState,
} from "./types";

export type ConnectionStatus = "connecting" | "live" | "reconnecting" | "offline";

const MAX_BALLS_IN_VIEW = 60;
const OFFLINE_CACHE_BALLS = 30;
const MAX_CHAT_IN_VIEW = 100;

interface OfflineSnapshot {
  match: MatchState;
  balls: BallEvent[];
  savedAt: string;
}

type LiveScorecardSnapshot = Pick<
  MatchState,
  "striker" | "nonStriker" | "bowler" | "extras" | "battingStats" | "bowlingStats"
>;

interface LiveBallMessage extends BallEvent {
  nextBowler?: string;
  scorecard?: LiveScorecardSnapshot;
}

function calcOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

export function useMatchSocket(matchId: string) {
  const [match, setMatch] = useState<MatchState | null>(null);
  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageItem[]>([]);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [replayedCount, setReplayedCount] = useState(0);
  const [offlineCacheSavedAt, setOfflineCacheSavedAt] = useState<string | null>(null);

  const lastSeqRef = useRef(0);
  const ballsMapRef = useRef(new Map<number, BallEvent>());
  const latestMatchRef = useRef<MatchState | null>(null);
  const chatIdsRef = useRef(new Set<string>());
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptRef = useRef(0);
  const replayingRef = useRef(false);
  const pendingReplayCountRef = useRef(0);

  const storageKey = `krikbuzz:lastSeq:${matchId}`;
  const offlineKey = `krikbuzz:offline:${matchId}`;

  const persistOfflineCache = useCallback(
    (nextMatch: MatchState | null, orderedBallsDesc: BallEvent[]) => {
      if (!nextMatch) return;
      const savedAt = new Date().toISOString();
      const payload: OfflineSnapshot = {
        match: nextMatch,
        balls: orderedBallsDesc.slice(0, OFFLINE_CACHE_BALLS),
        savedAt,
      };
      try {
        window.localStorage.setItem(offlineKey, JSON.stringify(payload));
        setOfflineCacheSavedAt(savedAt);
      } catch {}
    },
    [offlineKey]
  );

  const saveLastSeq = useCallback(
    (seq: number) => {
      if (seq > lastSeqRef.current) {
        lastSeqRef.current = seq;
        try {
          window.localStorage.setItem(storageKey, String(seq));
        } catch {}
      }
    },
    [storageKey]
  );

  const syncBallsState = useCallback(
    (persist = true) => {
      const sorted = [...ballsMapRef.current.values()]
        .sort((a, b) => b.seq - a.seq)
        .slice(0, MAX_BALLS_IN_VIEW);
      setBalls(sorted);
      if (persist && latestMatchRef.current) {
        persistOfflineCache(latestMatchRef.current, sorted);
      }
    },
    [persistOfflineCache]
  );

  const upsertBall = useCallback(
    (incoming: LiveBallMessage, isLive: boolean) => {
      const existing = ballsMapRef.current.get(incoming.seq);
      const isNew = !existing;
      const { nextBowler, scorecard, ...ball } = incoming;
      ballsMapRef.current.set(incoming.seq, {
        ...existing,
        ...ball,
      });

      if (ballsMapRef.current.size > MAX_BALLS_IN_VIEW + 40) {
        const ordered = [...ballsMapRef.current.keys()].sort((a, b) => a - b);
        for (let i = 0; i < ordered.length - MAX_BALLS_IN_VIEW; i++) {
          ballsMapRef.current.delete(ordered[i]);
        }
      }

      saveLastSeq(incoming.seq);

      if (incoming.scoreboardSnapshot) {
        const snap = incoming.scoreboardSnapshot;
        setMatch((prev) => {
          if (!prev) return prev;
          const nextOver = Math.min(
            prev.oversPerInnings,
            Math.floor(snap.legalBalls / 6) + 1
          );
          const nextOpenOver =
            snap.legalBalls % 6 === 0 && snap.legalBalls < prev.oversPerInnings * 6
              ? nextOver
              : nextOver + 1 <= prev.oversPerInnings
                ? nextOver + 1
                : null;

          const updated: MatchState = {
            ...prev,
            cycleId: Math.max(prev.cycleId, incoming.cycleId),
            innings: snap.innings,
            runs: snap.runs,
            wickets: snap.wickets,
            legalBalls: snap.legalBalls,
            overs: snap.overs || calcOvers(snap.legalBalls),
            runRate: snap.runRate,
            target: snap.target,
            currentOver: nextOver,
            nextOpenOver,
            striker: scorecard?.striker ?? incoming.striker ?? prev.striker,
            nonStriker: scorecard?.nonStriker ?? incoming.nonStriker ?? prev.nonStriker,
            bowler: scorecard?.bowler ?? nextBowler ?? incoming.bowler ?? prev.bowler,
            extras: scorecard?.extras ?? prev.extras,
            battingStats: scorecard?.battingStats ?? prev.battingStats,
            bowlingStats: scorecard?.bowlingStats ?? prev.bowlingStats,
            lastSeq: Math.max(prev.lastSeq, incoming.seq),
          };
          latestMatchRef.current = updated;
          return updated;
        });
      }

      syncBallsState(true);

      if (isNew && !isLive && replayingRef.current) {
        pendingReplayCountRef.current += 1;
      }
    },
    [saveLastSeq, syncBallsState]
  );

  const appendChatMessage = useCallback((msg: ChatMessageItem) => {
    if (chatIdsRef.current.has(msg.id)) return;
    chatIdsRef.current.add(msg.id);
    setChatMessages((prev) => [...prev, msg].slice(-MAX_CHAT_IN_VIEW));
  }, []);

  const hydrateOfflineCache = useCallback(() => {
    try {
      const raw = window.localStorage.getItem(offlineKey);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as OfflineSnapshot;
      if (!parsed.match || !Array.isArray(parsed.balls)) return false;

      latestMatchRef.current = parsed.match;
      setMatch(parsed.match);
      setOfflineCacheSavedAt(parsed.savedAt ?? null);

      for (const b of parsed.balls) {
        ballsMapRef.current.set(b.seq, b);
        if (b.seq > lastSeqRef.current) {
          lastSeqRef.current = b.seq;
        }
      }
      syncBallsState(false);
      return true;
    } catch {
      return false;
    }
  }, [offlineKey, syncBallsState]);

  const refreshMatchAndMeta = useCallback(async () => {
    try {
      const [matchRes, ballsRes, lbRes, chatRes] = await Promise.all([
        api.getMatch(matchId),
        api.getBalls(matchId, 0),
        api.getLeaderboard(matchId),
        api.getChat(matchId),
      ]);

      latestMatchRef.current = matchRes.match;
      setMatch(matchRes.match);
      setLeaderboard(lbRes.leaderboard);

      chatIdsRef.current = new Set(chatRes.messages.map((m) => m.id));
      setChatMessages(chatRes.messages.slice(-MAX_CHAT_IN_VIEW));

      let storedSeq = 0;
      try {
        storedSeq = Number(window.localStorage.getItem(storageKey) || 0);
      } catch {}
      if (storedSeq > matchRes.match.lastSeq) {
        lastSeqRef.current = 0;
        ballsMapRef.current.clear();
        try {
          window.localStorage.setItem(storageKey, "0");
        } catch {}
      }

      const recentBalls = ballsRes.balls.slice(-MAX_BALLS_IN_VIEW);
      for (const b of recentBalls) {
        ballsMapRef.current.set(b.seq, b);
        if (b.seq > lastSeqRef.current) {
          lastSeqRef.current = b.seq;
        }
      }
      try {
        window.localStorage.setItem(storageKey, String(lastSeqRef.current));
      } catch {}
      syncBallsState(true);
      setError(null);
    } catch (err) {
      const isOffline = typeof navigator !== "undefined" && !navigator.onLine;
      if (isOffline) {
        setStatus("offline");
        setError(null);
      } else {
        setError(err instanceof Error ? err.message : "Failed to load match data");
      }
    } finally {
      setLoading(false);
    }
  }, [matchId, storageKey, syncBallsState]);

  const refreshLeaderboard = useCallback(async () => {
    try {
      const res = await api.getLeaderboard(matchId);
      setLeaderboard(res.leaderboard);
    } catch {}
  }, [matchId]);

  useEffect(() => {
    let cancelled = false;

    const hadCache = hydrateOfflineCache();
    if (hadCache) {
      setLoading(false);
    }

    const clearReconnectTimer = () => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };

    const refreshMatchAndMetaSilent = async () => {
      try {
        const [matchRes, lbRes] = await Promise.all([
          api.getMatch(matchId),
          api.getLeaderboard(matchId),
        ]);
        if (!cancelled) {
          latestMatchRef.current = matchRes.match;
          setMatch(matchRes.match);
          setLeaderboard(lbRes.leaderboard);
          const sorted = [...ballsMapRef.current.values()]
            .sort((a, b) => b.seq - a.seq)
            .slice(0, MAX_BALLS_IN_VIEW);
          persistOfflineCache(matchRes.match, sorted);
        }
      } catch {}
    };

    const connectWs = () => {
      if (cancelled) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setStatus("offline");
        return;
      }

      clearReconnectTimer();
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }

      const hasHistory = lastSeqRef.current > 0;
      setStatus(hasHistory || attemptRef.current > 0 ? "reconnecting" : "connecting");

      const query = hasHistory
        ? `matchId=${encodeURIComponent(matchId)}&since=${lastSeqRef.current}`
        : `matchId=${encodeURIComponent(matchId)}`;

      replayingRef.current = hasHistory;
      pendingReplayCountRef.current = 0;

      const ws = new WebSocket(`${WS_BASE}?${query}`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        attemptRef.current = 0;
        if (!hasHistory) {
          setStatus("live");
        }
      };

      ws.onmessage = (event) => {
        if (cancelled) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        const type = msg.type;
        if (type === "snapshot" && msg.match) {
          const snapMatch = msg.match as MatchState;
          latestMatchRef.current = snapMatch;
          setMatch(snapMatch);
          if (snapMatch.lastSeq > lastSeqRef.current) {
            saveLastSeq(snapMatch.lastSeq);
          }
          setStatus("live");
          return;
        }

        if (type === "ball" && typeof msg.seq === "number") {
          upsertBall(msg as unknown as LiveBallMessage, !replayingRef.current);
          return;
        }

        if (type === "replay_complete") {
          replayingRef.current = false;
          setStatus("live");
          if (pendingReplayCountRef.current > 0) {
            setReplayedCount(pendingReplayCountRef.current);
            setTimeout(() => setReplayedCount(0), 4000);
          }
          void refreshMatchAndMetaSilent();
          return;
        }

        if (type === "commentary" && typeof msg.seq === "number" && typeof msg.text === "string") {
          const existing = ballsMapRef.current.get(msg.seq);
          if (existing) {
            ballsMapRef.current.set(msg.seq, {
              ...existing,
              commentary: msg.text,
              commentarySource: (msg.source as "llm" | "fallback") || "llm",
            });
            syncBallsState(true);
          }
          return;
        }

        if (type === "leaderboard" && Array.isArray(msg.leaderboard)) {
          setLeaderboard(msg.leaderboard as LeaderboardEntry[]);
          return;
        }

        if (type === "chat" && msg.message) {
          appendChatMessage(msg.message as ChatMessageItem);
          return;
        }

        if ((type === "innings_change" || type === "match_reset") && msg.match) {
          const nextM = msg.match as MatchState;
          latestMatchRef.current = nextM;
          setMatch(nextM);
          syncBallsState(true);
          return;
        }

        if (type === "innings_summary" && msg.summary) {
          const summary = msg.summary as InningsSummary;
          setMatch((prev) =>
            prev ? { ...prev, summaryHistory: [...prev.summaryHistory, summary] } : prev
          );
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        wsRef.current = null;

        if (typeof navigator !== "undefined" && !navigator.onLine) {
          setStatus("offline");
          return;
        }

        setStatus("reconnecting");
        const baseDelay = Math.min(1000 * Math.pow(2, attemptRef.current), 15_000);
        const jitter = Math.floor(Math.random() * 500);
        attemptRef.current += 1;
        reconnectTimerRef.current = setTimeout(connectWs, baseDelay + jitter);
      };

      ws.onerror = () => {
        // Close handler manages reconnect
      };
    };

    const handleOnline = () => {
      attemptRef.current = 0;
      setError(null);
      connectWs();
    };
    const handleOffline = () => {
      clearReconnectTimer();
      setStatus("offline");
      wsRef.current?.close();
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    void refreshMatchAndMeta().then(() => {
      if (!cancelled) connectWs();
    });

    return () => {
      cancelled = true;
      clearReconnectTimer();
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [
    appendChatMessage,
    hydrateOfflineCache,
    matchId,
    persistOfflineCache,
    refreshMatchAndMeta,
    saveLastSeq,
    syncBallsState,
    upsertBall,
  ]);

  const retry = useCallback(() => {
    setLoading(true);
    setError(null);
    void refreshMatchAndMeta();
  }, [refreshMatchAndMeta]);

  return {
    match,
    balls,
    leaderboard,
    chatMessages,
    status,
    loading,
    error,
    replayedCount,
    offlineCacheSavedAt,
    lastSeenSeq: lastSeqRef.current,
    retry,
    refreshLeaderboard,
    appendChatMessage,
  };
}