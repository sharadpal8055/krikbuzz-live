import crypto from "crypto";
import Redis from "ioredis";

export const INSTANCE_ID = (
  process.env.INSTANCE_ID?.trim() || `api-${crypto.randomBytes(3).toString("hex")}`
);

const CHANNEL_PREFIX = "krikbuzz:match:";
const CHANNEL_PATTERN = `${CHANNEL_PREFIX}*`;

export interface RedisBroadcastEnvelope {
  origin: string;
  matchId: string;
  type: string;
  payload: Record<string, unknown>;
  ts: number;
}

export type RemoteEventHandler = (
  matchId: string,
  type: string,
  payload: Record<string, unknown>
) => void;

let pubClient: Redis | null = null;
let subClient: Redis | null = null;
let initialized = false;
let enabled = false;
let remoteHandler: RemoteEventHandler | null = null;

function createClient(url: string, label: string): Redis {
  const client = new Redis(url, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    retryStrategy: (times) => Math.min(times * 250, 3000),
  });

  client.on("error", (err) => {
    console.warn(`[redis:${label}] ${err.message}`);
  });
  client.on("ready", () => {
    console.log(`[redis:${label}] Connected (${INSTANCE_ID})`);
  });

  return client;
}

export async function initRedis(onRemoteEvent: RemoteEventHandler): Promise<boolean> {
  remoteHandler = onRemoteEvent;
  if (initialized) return enabled;
  initialized = true;

  const url = (process.env.REDIS_URL ?? "").trim();
  if (!url || url === "value") {
    console.log(
      `[redis] REDIS_URL not set — using single-instance in-memory fan-out (${INSTANCE_ID})`
    );
    enabled = false;
    return false;
  }

  try {
    pubClient = createClient(url, "pub");
    subClient = createClient(url, "sub");

    subClient.on("pmessage", (_pattern, _channel, raw) => {
      try {
        const msg = JSON.parse(raw) as RedisBroadcastEnvelope;
        if (!msg || msg.origin === INSTANCE_ID) return; // skip own echo
        if (!msg.matchId || !msg.type || typeof msg.payload !== "object") return;
        remoteHandler?.(msg.matchId, msg.type, msg.payload);
      } catch (err) {
        console.warn("[redis:sub] Ignoring malformed pub/sub message:", err);
      }
    });

    await subClient.psubscribe(CHANNEL_PATTERN);
    enabled = true;
    console.log(`[redis] Subscribed to ${CHANNEL_PATTERN} (${INSTANCE_ID})`);
    return true;
  } catch (err) {
    console.warn(
      `[redis] Failed to initialize Redis Pub/Sub; falling back to in-memory fan-out:`,
      err instanceof Error ? err.message : err
    );
    await closeRedis();
    enabled = false;
    return false;
  }
}

export function isRedisEnabled(): boolean {
  return enabled;
}

export function publishMatchEvent(
  matchId: string,
  type: string,
  payload: Record<string, unknown>
): void {
  if (!enabled || !pubClient) return;

  const envelope: RedisBroadcastEnvelope = {
    origin: INSTANCE_ID,
    matchId,
    type,
    payload,
    ts: Date.now(),
  };

  void pubClient
    .publish(`${CHANNEL_PREFIX}${matchId}`, JSON.stringify(envelope))
    .catch((err) => {
      console.warn(
        `[redis:pub] Publish failed for ${matchId}/${type}:`,
        err instanceof Error ? err.message : err
      );
    });
}

export async function closeRedis(): Promise<void> {
  const pub = pubClient;
  const sub = subClient;
  pubClient = null;
  subClient = null;
  enabled = false;
  initialized = false;

  const shutdownOne = async (client: Redis | null) => {
    if (!client) return;
    try {
      await Promise.race([
        client.quit(),
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch {
      // ignore close errors during shutdown
    } finally {
      client.disconnect();
    }
  };

  if (sub) {
    await sub.punsubscribe(CHANNEL_PATTERN).catch(() => {});
  }
  await Promise.all([shutdownOne(sub), shutdownOne(pub)]);
}