import type http from "http";
import { WebSocketServer, WebSocket } from "ws";
import { Ball, Match, type IBall, type IMatch } from "../models";
import { calcRunRate, formatOvers } from "../services/cricketEngine";
import {
  INSTANCE_ID,
  initRedis,
  publishMatchEvent,
  closeRedis,
} from "../config/redis";

interface BufferedEvent {
  seq: number | null;
  raw: string;
}

interface ClientState {
  ws: WebSocket;
  matchId: string;
  isAlive: boolean;
  replaying: boolean;
  lastSentSeq: number;
  replayBuffer: BufferedEvent[];
}

const HEARTBEAT_MS = 25_000;
const MAX_REPLAY_BALLS = 500;
const MAX_BUFFERED_BYTES = 1_048_576; // 1 MB slow-client backpressure cap

let wss: WebSocketServer | null = null;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
const rooms = new Map<string, Set<ClientState>>();

function getOrCreateRoom(matchId: string): Set<ClientState> {
  let set = rooms.get(matchId);
  if (!set) {
    set = new Set<ClientState>();
    rooms.set(matchId, set);
  }
  return set;
}

function sendSafe(ws: WebSocket, data: string): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
    // Drop stalled consumer so it reconnects cleanly via ?since=<lastSeq>
    ws.terminate();
    return;
  }
  ws.send(data);
}

function toMatchSnapshotDTO(match: IMatch & { nextSeq?: number }) {
  const currentOver = Math.min(
    match.oversPerInnings,
    Math.floor(match.legalBalls / 6) + 1
  );
  const nextOpenOver =
    match.legalBalls % 6 === 0 && match.legalBalls < match.oversPerInnings * 6
      ? currentOver
      : currentOver + 1 <= match.oversPerInnings
        ? currentOver + 1
        : null;
  const lastSeq = Math.max(0, (match.nextSeq ?? 1) - 1);

  return {
    id: String(match._id),
    _id: String(match._id),
    title: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    oversPerInnings: match.oversPerInnings,
    maxWickets: match.maxWickets,
    status: match.status,
    cycleId: match.cycleId,
    innings: match.innings,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    legalBalls: match.legalBalls,
    runs: match.runs,
    wickets: match.wickets,
    extras: match.extras,
    overs: formatOvers(match.legalBalls),
    runRate: calcRunRate(match.runs, match.legalBalls),
    target: match.target,
    currentOver,
    nextOpenOver,
    currentOverRuns: match.currentOverRuns,
    striker: match.striker,
    nonStriker: match.nonStriker,
    bowler: match.bowler,
    battingStats: match.battingStats,
    bowlingStats: match.bowlingStats,
    firstInningsScore: match.firstInningsScore,
    resultText: match.resultText,
    summaryHistory: match.summaryHistory ?? [],
    lastSeq,
    updatedAt: match.updatedAt,
  };
}

function toBallPayload(ball: IBall): Record<string, unknown> {
  return {
    _id: String((ball as { _id?: unknown })._id ?? ""),
    matchId: ball.matchId,
    cycleId: ball.cycleId,
    seq: ball.seq,
    innings: ball.innings,
    over: ball.over,
    ballInOver: ball.ballInOver,
    label: ball.label,
    isLegal: ball.isLegal,
    extraType: ball.extraType,
    runsOffBat: ball.runsOffBat,
    extras: ball.extras,
    totalRuns: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    batter: ball.batter,
    bowler: ball.bowler,
    commentary: ball.commentary,
    commentarySource: ball.commentarySource,
    scoreboardSnapshot: ball.scoreboardSnapshot,
    createdAt:
      ball.createdAt instanceof Date
        ? ball.createdAt.toISOString()
        : String(ball.createdAt),
  };
}

/** Fans out an event strictly to sockets connected to THIS instance. */
export function broadcastLocalEvent(
  matchId: string,
  type: string,
  payload: Record<string, unknown>
): void {
  const room = rooms.get(matchId);
  if (!room || room.size === 0) return;

  const seq = typeof payload.seq === "number" ? payload.seq : null;
  const serialized = JSON.stringify({
    type,
    instanceId: INSTANCE_ID,
    ...payload,
  });

  for (const client of room) {
    if (client.replaying) {
      client.replayBuffer.push({ seq, raw: serialized });
      continue;
    }
    if (type === "ball" && seq !== null) {
      if (seq <= client.lastSentSeq) continue;
      client.lastSentSeq = seq;
    }
    sendSafe(client.ws, serialized);
  }
}

/** Emits locally immediately, then publishes to Redis for peer replicas. */
export function broadcastEvent(
  matchId: string,
  type: string,
  payload: Record<string, unknown>
): void {
  broadcastLocalEvent(matchId, type, payload);
  publishMatchEvent(matchId, type, payload);
}
/** Emits a live ball delivery locally and to peer replicas via Redis Pub/Sub. */
export function broadcastBall(
  matchId: string,
  seq: number,
  payload: Record<string, unknown>
): void {
  const normalized: Record<string, unknown> = {
    ...payload,
    matchId,
    seq,
  };

  if ("_id" in normalized && normalized._id != null) {
    normalized._id = String(normalized._id);
  }
  if (normalized.createdAt instanceof Date) {
    normalized.createdAt = normalized.createdAt.toISOString();
  }

  broadcastEvent(matchId, "ball", normalized);
}
export function getClientCount(matchId: string): number {
  return rooms.get(matchId)?.size ?? 0;
}

async function handleConnection(client: ClientState, since: number | null): Promise<void> {
  const { ws, matchId } = client;

  try {
    const match = await Match.findById(matchId).lean<IMatch & { nextSeq?: number }>();
    if (!match || ws.readyState !== WebSocket.OPEN) {
      if (!match && ws.readyState === WebSocket.OPEN) {
        sendSafe(ws, JSON.stringify({ type: "error", error: `Match '${matchId}' not found` }));
        ws.close(1008, "Match not found");
      }
      return;
    }

    const dto = toMatchSnapshotDTO(match);

    if (since === null) {
      // Fresh viewer: send snapshot and switch straight to live stream
      client.lastSentSeq = dto.lastSeq;
      sendSafe(ws, JSON.stringify({ type: "snapshot", instanceId: INSTANCE_ID, match: dto }));
      for (const buffered of client.replayBuffer) {
        if (buffered.seq !== null && buffered.seq <= client.lastSentSeq) continue;
        if (buffered.seq !== null) client.lastSentSeq = buffered.seq;
        sendSafe(ws, buffered.raw);
      }
      client.replayBuffer.length = 0;
      client.replaying = false;
      return;
    }

    // Reconnect replay: query missed balls while live broadcasts buffer in client.replayBuffer
    const missed = await Ball.find({ matchId, seq: { $gt: since } })
      .sort({ seq: 1 })
      .limit(MAX_REPLAY_BALLS)
      .lean<IBall[]>();

    if (ws.readyState !== WebSocket.OPEN) return;

    for (const ball of missed) {
      if (ball.seq <= client.lastSentSeq) continue;
      client.lastSentSeq = ball.seq;
      sendSafe(
        ws,
        JSON.stringify({
          type: "ball",
          instanceId: INSTANCE_ID,
          ...toBallPayload(ball),
        })
      );
    }

    // Flush live events that arrived mid-query, deduped strictly by seq
    for (const buffered of client.replayBuffer) {
      if (buffered.seq !== null && buffered.seq <= client.lastSentSeq) continue;
      if (buffered.seq !== null) client.lastSentSeq = buffered.seq;
      sendSafe(ws, buffered.raw);
    }
    client.replayBuffer.length = 0;
    client.replaying = false;

    sendSafe(
      ws,
      JSON.stringify({
        type: "replay_complete",
        instanceId: INSTANCE_ID,
        replayedCount: missed.length,
        lastSeq: client.lastSentSeq,
      })
    );
  } catch (err) {
    console.error("[ws] Replay error:", err);
    client.replaying = false;
    client.replayBuffer.length = 0;
  }
}

export function initWebSocketHub(server: http.Server): WebSocketServer {
  if (wss) return wss;

  wss = new WebSocketServer({
    server,
    path: "/ws",
    perMessageDeflate: false, // avoids ~256 KB zlib state per socket at scale
  });

  wss.on("connection", (ws, req) => {
    const parsedUrl = new URL(req.url ?? "/ws", "http://localhost");
    const matchId = parsedUrl.searchParams.get("matchId")?.trim() || "demo";
    const sinceParam = parsedUrl.searchParams.get("since");
    const parsedSince =
      sinceParam !== null && sinceParam.trim() !== "" ? Number(sinceParam) : null;
    const since =
      parsedSince !== null && Number.isFinite(parsedSince) && parsedSince >= 0
        ? Math.floor(parsedSince)
        : null;

    // Register synchronously BEFORE any async DB query so zero live events slip between
    const client: ClientState = {
      ws,
      matchId,
      isAlive: true,
      replaying: true,
      lastSentSeq: since ?? 0,
      replayBuffer: [],
    };
    const room = getOrCreateRoom(matchId);
    room.add(client);

    ws.on("pong", () => {
      client.isAlive = true;
    });

    ws.on("close", () => {
      room.delete(client);
      if (room.size === 0) rooms.delete(matchId);
    });

    ws.on("error", () => {
      room.delete(client);
      if (room.size === 0) rooms.delete(matchId);
    });

    void handleConnection(client, since);
  });

  heartbeatTimer = setInterval(() => {
    if (!wss) return;
    for (const room of rooms.values()) {
      for (const client of room) {
        if (!client.isAlive) {
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }
  }, HEARTBEAT_MS);
  heartbeatTimer.unref();

  // Wire peer-replica events (no-op when REDIS_URL is blank)
  void initRedis((matchId, type, payload) => {
    broadcastLocalEvent(matchId, type, payload);
  });

  return wss;
}

export async function closeWebSocketHub(): Promise<void> {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  await closeRedis();
  if (!wss) return;

  const active = wss;
  wss = null;
  for (const room of rooms.values()) {
    for (const client of room) {
      client.ws.close(1001, "Server shutting down");
    }
  }
  rooms.clear();
  await new Promise<void>((resolve) => active.close(() => resolve()));
}