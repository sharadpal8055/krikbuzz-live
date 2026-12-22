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

const MAX_BALLS_IN_VIEW = 150;
const MAX_CHAT_IN_VIEW = 100;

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
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);

  const lastSeqRef = useRef<number>(0);
  const ballsMapRef = useRef(new Map<number, BallEvent>());
  const chatIdsRef = useRef<Set<string>>(new Set());
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptRef = useRef<number>(0);
  const replayingRef = useRef<boolean>(false);
  const pendingReplayCountRef = useRef<number>(0);

  const storageKey = `krikbuzz:lastSeq:${matchId}`;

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

  const syncBallsState = useCallback(() => {
    const sorted = [...ballsMapRef.current.values()]
      .sort((a, b) => b.seq - a.seq)
      .slice(0, MAX_BALLS_IN_VIEW);
    setBalls(sorted);
  }, []);

  const upsertBall = useCallback(
    (incoming: BallEvent, isLive: boolean) => {
      const existing = ballsMapRef.current.get(incoming.seq);
      const isNew = !existing;
      ballsMapRef.current.set(incoming.seq, {
        ...existing,
        ...incoming,
      });

      // Trim map if it grows well beyond view window
      if (ballsMapRef.current.size > MAX_BALLS_IN_VIEW + 40) {
        const ordered = [...ballsMapRef.current.keys()].sort((a, b) => a - b);
        for (let i = 0; i < ordered.length - MAX_BALLS_IN_VIEW; i++) {
          ballsMapRef.current.delete(ordered[i]);
        }
      }

      saveLastSeq(incoming.seq);
      syncBallsState();
      setLastUpdatedAt(new Date().toISOString());

      // Keep top-level scoreboard aligned immediately with incoming ball snapshot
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

          return {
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
            striker: incoming.striker ?? prev.striker,
            nonStriker: incoming.nonStriker ?? prev.nonStriker,
            bowler: incoming.bowler ?? prev.bowler,
            lastSeq: Math.max(prev.lastSeq, incoming.seq),
          };
        });
      }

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

  const refreshMatchAndMeta = useCallback(async () => {
    try {
      const [matchRes, ballsRes, lbRes, chatRes] = await Promise.all([
        api.getMatch(matchId),
        api.getBalls(matchId, 0),
        api.getLeaderboard(matchId),
        api.getChat(matchId),
      ]);

      setMatch(matchRes.match);
      setLeaderboard(lbRes.leaderboard);

      chatIdsRef.current = new Set(chatRes.messages.map((m) => m.id));
      setChatMessages(chatRes.messages.slice(-MAX_CHAT_IN_VIEW));

      // Guard against stale localStorage seq if backend DB was wiped
      let storedSeq = 0;
      try {
        storedSeq = Number(window.localStorage.getItem(storageKey) || 0);
      } catch {}
      if (storedSeq > matchRes.match.lastSeq) {
        lastSeqRef.current = 0;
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
      syncBallsState();
      setLastUpdatedAt(new Date().toISOString());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load match data");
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

    const clearReconnectTimer = () => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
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
          setMatch(snapMatch);
          if (snapMatch.lastSeq > lastSeqRef.current) {
            saveLastSeq(snapMatch.lastSeq);
          }
          setStatus("live");
          return;
        }

        if (type === "ball" && typeof msg.seq === "number") {
          upsertBall(msg as unknown as BallEvent, !replayingRef.current);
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
            syncBallsState();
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
          setMatch(msg.match as MatchState);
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
        // Close handler manages reconnect scheduling
      };
    };

    const refreshMatchAndMetaSilent = async () => {
      try {
        const [matchRes, lbRes] = await Promise.all([
          api.getMatch(matchId),
          api.getLeaderboard(matchId),
        ]);
        if (!cancelled) {
          setMatch(matchRes.match);
          setLeaderboard(lbRes.leaderboard);
        }
      } catch {}
    };

    const handleOnline = () => {
      attemptRef.current = 0;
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
  }, [appendChatMessage, matchId, refreshMatchAndMeta, saveLastSeq, syncBallsState, upsertBall]);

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
    lastUpdatedAt,
    lastSeenSeq: lastSeqRef.current,
    retry,
    refreshLeaderboard,
    appendChatMessage,
  };
}