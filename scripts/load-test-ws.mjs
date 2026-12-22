import { createRequire } from "module";

const require = createRequire(import.meta.url);
const WebSocket = require("../apps/api/node_modules/ws");

const WS_URL = process.argv[2] || "ws://localhost:5000/ws";
const MATCH_ID = process.argv[3] || "demo";
const CLIENT_COUNT = Number(process.argv[4] || 50);
const RECONNECT_SAMPLE = Math.min(10, CLIENT_COUNT);
const LIVE_BALLS_PHASE1 = 3;
const DISCONNECT_DURATION_MS = 10_000;
const MIN_MISSED_BALLS = 3;
const LIVE_BALLS_AFTER_RECONNECT = 2;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

function connectClient(query, onMessage) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_URL}?${query}`);
    ws.on("open", () => resolve(ws));
    ws.on("message", (raw) => {
      try {
        onMessage(JSON.parse(raw.toString()));
      } catch (err) {
        console.error("Bad JSON frame:", err);
      }
    });
    ws.once("error", reject);
  });
}

function waitFor(conditionFn, timeoutMs, label) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (conditionFn()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for: ${label}`));
      }
    }, 100);
  });
}

async function main() {
  console.log(`Testing ${CLIENT_COUNT} WS clients against ${WS_URL}?matchId=${MATCH_ID}`);

  const seqTimes = new Map(); // seq -> Map<clientIdx, receiveMs>
  const e2eLatencies = []; // receiveMs - Date.parse(createdAt) (informational across remote clocks)
  const clientSeqs = Array.from({ length: CLIENT_COUNT }, () => []);
  const sockets = [];

  // Phase 1: Connect all clients concurrently
  await Promise.all(
    Array.from({ length: CLIENT_COUNT }, async (_, idx) => {
      const ws = await connectClient(`matchId=${encodeURIComponent(MATCH_ID)}`, (msg) => {
        if (msg.type === "ball" && Number.isInteger(msg.seq)) {
          const now = Date.now();
          clientSeqs[idx].push(msg.seq);
          if (!seqTimes.has(msg.seq)) seqTimes.set(msg.seq, new Map());
          seqTimes.get(msg.seq).set(idx, now);
          if (msg.createdAt) {
            const emitted = Date.parse(msg.createdAt);
            if (!Number.isNaN(emitted)) e2eLatencies.push(now - emitted);
          }
        }
      });
      sockets[idx] = ws;
    })
  );
  console.log(`Phase 1 PASS: ${CLIENT_COUNT} clients connected.`);

  // Phase 2: Measure fan-out latency spread across all 50 clients
  const completeSeqs = () =>
    [...seqTimes.entries()]
      .filter(([, m]) => m.size === CLIENT_COUNT)
      .sort((a, b) => a[0] - b[0]);

  await waitFor(
    () => completeSeqs().length >= LIVE_BALLS_PHASE1,
    45_000,
    `${LIVE_BALLS_PHASE1} live balls across all ${CLIENT_COUNT} clients`
  );

  const spreads = completeSeqs().map(([seq, map]) => {
    const vals = [...map.values()];
    return { seq, spreadMs: Math.max(...vals) - Math.min(...vals) };
  });
  const spreadVals = spreads.map((s) => s.spreadMs);
  const p50 = percentile(spreadVals, 50);
  const p95 = percentile(spreadVals, 95);
  const p99 = percentile(spreadVals, 99);
  const maxSpread = Math.max(...spreadVals);

  console.log("Fan-out spreads per ball (ms):", spreads);
  console.log(`Spread stats (ms): p50=${p50} p95=${p95} p99=${p99} max=${maxSpread}`);
  if (e2eLatencies.length > 0) {
    console.log(
      `Emit-to-receive info (ms, depends on clock sync): p50=${percentile(e2eLatencies, 50)} p99=${percentile(e2eLatencies, 99)}`
    );
  }

  if (p99 >= 1000 || maxSpread >= 1000) {
    throw new Error(`Delivery spread >= 1000ms (p99=${p99}ms, max=${maxSpread}ms)`);
  }
  console.log(`Phase 2 PASS: p99 spread=${p99}ms (< 1000ms), max=${maxSpread}ms.`);

  // Phase 3: Disconnect 10 clients for 10 seconds, then reconnect with ?since=<lastSeq>
  const dropIndices = Array.from({ length: RECONNECT_SAMPLE }, (_, i) => i);
  const lastSeqBeforeDrop = new Map();
  const anchorIdx = CLIENT_COUNT - 1;
  const anchorStartLen = clientSeqs[anchorIdx].length;

  for (const idx of dropIndices) {
    const seen = clientSeqs[idx];
    lastSeqBeforeDrop.set(idx, seen[seen.length - 1]);
    sockets[idx].close();
  }

  console.log(
    `Phase 3: Disconnected ${RECONNECT_SAMPLE} clients for ${DISCONNECT_DURATION_MS / 1000}s...`
  );
  await sleep(DISCONNECT_DURATION_MS);

  await waitFor(
    () => clientSeqs[anchorIdx].length >= anchorStartLen + MIN_MISSED_BALLS,
    30_000,
    `${MIN_MISSED_BALLS} missed balls while clients offline`
  );

  const reconnectedSeqs = new Map();
  const reconnectedSockets = [];

  await Promise.all(
    dropIndices.map(async (idx) => {
      const since = lastSeqBeforeDrop.get(idx);
      const arr = [];
      reconnectedSeqs.set(idx, arr);
      const ws = await connectClient(
        `matchId=${encodeURIComponent(MATCH_ID)}&since=${since}`,
        (msg) => {
          if (msg.type === "ball" && Number.isInteger(msg.seq)) {
            arr.push(msg.seq);
          }
        }
      );
      reconnectedSockets.push(ws);
    })
  );

  const targetFinalLen = clientSeqs[anchorIdx].length + LIVE_BALLS_AFTER_RECONNECT;
  await waitFor(
    () => clientSeqs[anchorIdx].length >= targetFinalLen,
    30_000,
    `${LIVE_BALLS_AFTER_RECONNECT} live balls after reconnect`
  );

  const anchorFinalSeq = clientSeqs[anchorIdx][clientSeqs[anchorIdx].length - 1];

  // Allow trailing live frames to land on reconnected sockets without flakiness
  await waitFor(
    () =>
      dropIndices.every((idx) => {
        const arr = reconnectedSeqs.get(idx);
        return arr.length > 0 && arr[arr.length - 1] >= anchorFinalSeq;
      }),
    5_000,
    `reconnected clients catching up to seq ${anchorFinalSeq}`
  ).catch(() => {
    // Let the detailed assertion loop below report the exact missing seq
  });

  for (const idx of dropIndices) {
    const since = lastSeqBeforeDrop.get(idx);
    const got = reconnectedSeqs.get(idx);

    for (let i = 1; i < got.length; i++) {
      if (got[i] <= got[i - 1]) {
        throw new Error(`Client ${idx} saw duplicate/out-of-order seq: ${got.join(",")}`);
      }
    }
    for (let s = since + 1; s <= anchorFinalSeq; s++) {
      if (!got.includes(s)) {
        throw new Error(`Client ${idx} missed seq ${s} (since=${since}, got=${got.join(",")})`);
      }
    }
  }

  console.log(
    `Phase 3 PASS: ${RECONNECT_SAMPLE} reconnected clients caught up through seq ${anchorFinalSeq} with no gaps or duplicates.`
  );

  for (const ws of [...sockets, ...reconnectedSockets]) {
    try {
      ws.close();
    } catch {}
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("LOAD TEST FAILED:", err.message);
  process.exit(1);
});