import type { IncomingMessage, Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import { Ball, Match, type IBall, type IMatch } from "../models";
import { calcRunRate, formatOvers } from "../services/cricketEngine";

interface BufferedFrame {
  seq?: number;
  payload: string;
}

interface Client {
  ws: WebSocket;
  matchId: string;
  replaying: boolean;
  buffer: BufferedFrame[];
  lastSentSeq: number;
  isAlive: boolean;
}

const rooms = new Map<string, Set<Client>>();
let wss: WebSocketServer | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;

function addClient(client: Client): void {
  let set = rooms.get(client.matchId);
  if (!set) {
    set = new Set();
    rooms.set(client.matchId, set);
  }
  set.add(client);
}

function removeClient(client: Client): void {
  const set = rooms.get(client.matchId);
  if (!set) return;
  set.delete(client);
  if (set.size === 0) {
    rooms.delete(client.matchId);
  }
}

export function getClientCount(matchId: string): number {
  return rooms.get(matchId)?.size ?? 0;
}

function safeSend(ws: WebSocket, payload: string): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > 1_000_000) return; // Protect RAM from stalled consumers
  ws.send(payload);
}

function formatSnapshot(match: IMatch, latestBall: IBall | null) {
  const sameCycle = latestBall !== null && latestBall.cycleId === match.cycleId;
  const runs = sameCycle ? latestBall.scoreboardSnapshot.runs : match.runs;
  const wickets = sameCycle ? latestBall.scoreboardSnapshot.wickets : match.wickets;
  const legalBalls = sameCycle ? latestBall.scoreboardSnapshot.legalBalls : match.legalBalls;
  const innings = sameCycle ? latestBall.scoreboardSnapshot.innings : match.innings;
  const target = sameCycle ? latestBall.scoreboardSnapshot.target : match.target;

  return {
    ...match,
    id: match._id,
    runs,
    wickets,
    legalBalls,
    innings,
    target,
    overs: formatOvers(legalBalls),
    runRate: calcRunRate(runs, legalBalls),
    lastSeq: latestBall ? latestBall.seq : Math.max(0, match.nextSeq - 1),
  };
}

function parseConnectionParams(req: IncomingMessage): {
  matchId: string;
  since: number | null;
} {
  const url = new URL(req.url ?? "/ws", "http://localhost");
  const matchId = url.searchParams.get("matchId")?.trim() || "demo";
  const rawSince = url.searchParams.get("since");

  if (rawSince !== null && rawSince.trim() !== "") {
    const parsed = Number(rawSince);
    if (Number.isInteger(parsed) && parsed >= 0) {
      return { matchId, since: parsed };
    }
  }
  return { matchId, since: null };
}

function drainBuffer(client: Client): void {
  // Single-threaded Node event loop: draining and flipping replaying cannot interleave
  for (const frame of client.buffer) {
    if (frame.seq !== undefined && frame.seq <= client.lastSentSeq) continue;
    safeSend(client.ws, frame.payload);
    if (frame.seq !== undefined) {
      client.lastSentSeq = frame.seq;
    }
  }
  client.buffer = [];
  client.replaying = false;
}

async function handleConnection(ws: WebSocket, req: IncomingMessage): Promise<void> {
  const { matchId, since } = parseConnectionParams(req);

  // Register synchronously with replaying=true BEFORE any await so mid-query broadcasts are buffered
  const client: Client = {
    ws,
    matchId,
    replaying: true,
    buffer: [],
    lastSentSeq: since ?? -1,
    isAlive: true,
  };
  addClient(client);

  ws.on("pong", () => {
    client.isAlive = true;
  });

  ws.on("close", () => {
    removeClient(client);
  });

  ws.on("error", () => {
    removeClient(client);
  });

  try {
    const match = await Match.findById(matchId).lean<IMatch>();
    if (!match) {
      removeClient(client);
      safeSend(ws, JSON.stringify({ type: "error", message: `Match '${matchId}' not found` }));
      ws.close(4404, "Match not found");
      return;
    }

    if (ws.readyState !== WebSocket.OPEN) {
      removeClient(client);
      return;
    }

    if (since !== null) {
      const missed = await Ball.find({ matchId, seq: { $gt: since } })
        .sort({ seq: 1 })
        .limit(1000)
        .lean<IBall[]>();

      if (ws.readyState !== WebSocket.OPEN) {
        removeClient(client);
        return;
      }

      for (const b of missed) {
        if (b.seq > client.lastSentSeq) {
          safeSend(ws, JSON.stringify({ type: "ball", ...b }));
          client.lastSentSeq = b.seq;
        }
      }

      drainBuffer(client);

      safeSend(
        ws,
        JSON.stringify({
          type: "replay_complete",
          matchId,
          lastSeq: Math.max(since, client.lastSentSeq),
        })
      );
    } else {
      const latestBall = await Ball.findOne({ matchId })
        .sort({ seq: -1 })
        .lean<IBall | null>();

      if (ws.readyState !== WebSocket.OPEN) {
        removeClient(client);
        return;
      }

      const snapshot = formatSnapshot(match, latestBall);
      client.lastSentSeq = snapshot.lastSeq;
      safeSend(ws, JSON.stringify({ type: "snapshot", match: snapshot }));

      // Deliver any live ball that fired while fetching match / latestBall
      drainBuffer(client);
    }
  } catch (err) {
    console.error("[ws] Connection init error:", err);
    removeClient(client);
    safeSend(ws, JSON.stringify({ type: "error", message: "Failed to initialize stream" }));
    ws.close(1011, "Internal error");
  }
}

export function initWebSocketHub(server: Server): WebSocketServer {
  if (wss) return wss;

  wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (ws, req) => {
    void handleConnection(ws, req);
  });

  heartbeatTimer = setInterval(() => {
    for (const set of rooms.values()) {
      for (const client of set) {
        if (!client.isAlive) {
          removeClient(client);
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }
  }, 25_000);

  return wss;
}

export function broadcastBall(
  matchId: string,
  seq: number,
  ballData: Record<string, unknown>
): void {
  const set = rooms.get(matchId);
  if (!set || set.size === 0) return;

  // Serialize ONCE for all connected clients in this room
  const payload = JSON.stringify({ type: "ball", ...ballData, seq });

  for (const client of set) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (client.replaying) {
      client.buffer.push({ seq, payload });
    } else if (seq > client.lastSentSeq) {
      safeSend(client.ws, payload);
      client.lastSentSeq = seq;
    }
  }
}

export function broadcastEvent(
  matchId: string,
  type: string,
  data: Record<string, unknown>
): void {
  const set = rooms.get(matchId);
  if (!set || set.size === 0) return;

  const payload = JSON.stringify({ ...data, type });

  for (const client of set) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (client.replaying) {
      client.buffer.push({ payload });
    } else {
      safeSend(client.ws, payload);
    }
  }
}

export async function closeWebSocketHub(): Promise<void> {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (!wss) return;
  const serverToClose = wss;
  wss = null;
  await new Promise<void>((resolve) => {
    serverToClose.close(() => resolve());
  });
  rooms.clear();
}