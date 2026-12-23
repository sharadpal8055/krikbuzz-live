import { createRequire } from "module";
import dns from "dns";

const require = createRequire(import.meta.url);
const WebSocket = require("../apps/api/node_modules/ws");

const WS_URL = process.argv[2] || "ws://localhost:5000/ws";
const MATCH_ID = process.argv[3] || "demo";
const CLIENT_COUNT = Number(process.argv[4] || 50);
const HANDSHAKE_STAGGER_MS = Number(process.argv[5] ?? 50);
const RECONNECT_SAMPLE = Math.min(10, CLIENT_COUNT);
const LIVE_BALLS_PHASE1 = 3;
const DISCONNECT_DURATION_MS = 10_000;
const MIN_MISSED_BALLS = 3;
const LIVE_BALLS_AFTER_RECONNECT = 2;
const HANDSHAKE_TIMEOUT_MS = 15_000;

const hostname = new URL(WS_URL).hostname;
const FORCE_IPV4 = !["localhost", "127.0.0.1", "::1"].includes(hostname);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function formatError(err) {
  if (!err) return "unknown error";
  if (typeof err === "string") return err;
  if (Array.isArray(err.errors) && err.errors.length > 0) {
    const inner = err.errors
      .map((e) => e?.message || e?.code || String(e))
      .filter(Boolean)
      .join("; ");
    return `${err.name || "AggregateError"}: ${inner || err.code || "no details"}`;
  }
  return err.message || err.code || String(err);
}

function summarizeFailures(settled, prefix) {
  const counts = new Map();
  let failed = 0;
  for (const item of settled) {
    if (item.status === "rejected") {
      failed += 1;
      const msg = formatError(item.reason).replace(/^\[[^\]]+\]\s*/, "");
      counts.set(msg, (counts.get(msg) || 0) + 1);
    }
  }
  if (failed === 0) return null;
  const details = [...counts.entries()].map(([msg, n]) => `${n}x ${msg}`).join(" | ");
  return `${prefix}: ${settled.length - failed}/${settled.length} connected; ${failed} failed -> ${details}`;
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

function closeSafe(ws) {
  try {
    if (!ws) return;
    if (ws.readyState === WebSocket.OPEN) ws.close(1000, "done");
    else if (ws.readyState === WebSocket.CONNECTING) ws.terminate();
  } catch {}
}

function connectClient(label, query, onMessage, meta = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const options = {
      handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
      perMessageDeflate: false,
      ...(FORCE_IPV4
        ? {
            lookup: (host, opts, cb) =>
              dns.lookup(host, { ...opts, family: 4 }, cb),
          }
        : {}),
    };

    const ws = new WebSocket(`${WS_URL}?${query}`, options);

    ws.on("open", () => {
      settled = true;
      resolve(ws);
    });

    ws.on("message", (raw) => {
      try {
        onMessage(JSON.parse(raw.toString()));
      } catch (err) {
        console.error(`[${label}] Bad JSON frame:`, formatError(err));
      }
    });

    // Expose exact HTTP status & proxy headers when upgrade fails (e.g. 429/502/503)
    ws.on("unexpected-response", (req, res) => {
      const chunks = [];
      let done = false;
      const bodyTimer = setTimeout(() => finish(), 1500);

      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(bodyTimer);
        const body = Buffer.concat(chunks)
          .toString("utf8")
          .replace(/\s+/g, " ")
          .slice(0, 140);
        const parts = [`HTTP ${res.statusCode}`];
        if (res.headers.server) parts.push(`server=${res.headers.server}`);
        if (res.headers["retry-after"]) parts.push(`retry-after=${res.headers["retry-after"]}`);
        if (res.headers["cf-ray"]) parts.push(`cf-ray=${res.headers["cf-ray"]}`);
        if (body) parts.push(`body="${body}"`);
        const msg = `unexpected ${parts.join(" ")}`;
        meta.error = msg;
        if (!settled) {
          settled = true;
          reject(new Error(`[${label}] ${msg}`));
        }
        try {
          res.destroy();
          req.destroy();
        } catch {}
      };

      res.on("data", (c) => {
        if (chunks.length < 4) chunks.push(c);
      });
      res.on("end", finish);
      res.on("error", finish);
    });

    ws.on("error", (err) => {
      meta.error = formatError(err);
      if (!settled) {
        settled = true;
        reject(new Error(`[${label}] ${meta.error}`));
      }
    });

    ws.on("close", (code, reasonBuf) => {
      const reason = reasonBuf?.toString() || "";
      meta.close = `${code}${reason ? `:${reason}` : ""}`;
      if (!settled) {
        settled = true;
        reject(new Error(`[${label}] closed before open (${meta.close})`));
      }
    });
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
  console.log(
    `Testing ${CLIENT_COUNT} WS clients against ${WS_URL}?matchId=${MATCH_ID} (ws, ipv4=${FORCE_IPV4}, stagger=${HANDSHAKE_STAGGER_MS}ms)`
  );

  const seqTimes = new Map();
  const e2eLatencies = [];
  const clientSeqs = Array.from({ length: CLIENT_COUNT }, () => []);
  const clientMeta = Array.from({ length: CLIENT_COUNT }, () => ({}));
  const sockets = [];

  try {
    // Phase 1: Connect all clients (staggered gently to avoid edge TLS/rate bursts)
    const connectTasks = [];
    for (let idx = 0; idx < CLIENT_COUNT; idx++) {
      if (idx > 0 && HANDSHAKE_STAGGER_MS > 0) {
        await sleep(HANDSHAKE_STAGGER_MS);
      }
      connectTasks.push(
        connectClient(
          `client-${idx}`,
          `matchId=${encodeURIComponent(MATCH_ID)}`,
          (msg) => {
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
          },
          clientMeta[idx]
        ).then((ws) => {
          sockets[idx] = ws;
        })
      );
    }

    const connectResults = await Promise.allSettled(connectTasks);
    const connectErr = summarizeFailures(connectResults, "Phase 1");
    if (connectErr) throw new Error(connectErr);
    console.log(`Phase 1 PASS: ${CLIENT_COUNT} clients connected.`);

    // Phase 2: Measure fan-out latency spread across all clients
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

    // Phase 3: Disconnect 10 clients for 10s, then reconnect with ?since=<lastSeq>
    const dropIndices = Array.from({ length: RECONNECT_SAMPLE }, (_, i) => i);
    const lastSeqBeforeDrop = new Map();
    const anchorIdx = CLIENT_COUNT - 1;
    const anchorStartLen = clientSeqs[anchorIdx].length;

    for (const idx of dropIndices) {
      const seen = clientSeqs[idx];
      lastSeqBeforeDrop.set(idx, seen[seen.length - 1]);
      closeSafe(sockets[idx]);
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
    const reconnectedMeta = new Map();
    const reconnectedSockets = [];

    const reconnectTasks = [];
    for (let i = 0; i < dropIndices.length; i++) {
      const idx = dropIndices[i];
      if (i > 0 && HANDSHAKE_STAGGER_MS > 0) {
        await sleep(HANDSHAKE_STAGGER_MS);
      }
      const since = lastSeqBeforeDrop.get(idx);
      const arr = [];
      const meta = { replayComplete: false };
      reconnectedSeqs.set(idx, arr);
      reconnectedMeta.set(idx, meta);

      reconnectTasks.push(
        connectClient(
          `reconnect-${idx}`,
          `matchId=${encodeURIComponent(MATCH_ID)}&since=${since}`,
          (msg) => {
            if (msg.type === "ball" && Number.isInteger(msg.seq)) {
              arr.push(msg.seq);
            } else if (msg.type === "replay_complete") {
              meta.replayComplete = true;
            }
          },
          meta
        ).then((ws) => {
          reconnectedSockets.push(ws);
        })
      );
    }

    const reconnectResults = await Promise.allSettled(reconnectTasks);
    const reconnectErr = summarizeFailures(reconnectResults, "Phase 3 reconnect");
    if (reconnectErr) {
      for (const ws of reconnectedSockets) closeSafe(ws);
      throw new Error(reconnectErr);
    }

    const targetFinalLen = clientSeqs[anchorIdx].length + LIVE_BALLS_AFTER_RECONNECT;
    await waitFor(
      () => clientSeqs[anchorIdx].length >= targetFinalLen,
      30_000,
      `${LIVE_BALLS_AFTER_RECONNECT} live balls after reconnect`
    );

    const anchorFinalSeq = clientSeqs[anchorIdx][clientSeqs[anchorIdx].length - 1];

    await waitFor(
      () =>
        dropIndices.every((idx) => {
          const arr = reconnectedSeqs.get(idx);
          const meta = reconnectedMeta.get(idx);
          return meta.replayComplete && arr.length > 0 && arr[arr.length - 1] >= anchorFinalSeq;
        }),
      10_000,
      `reconnected clients catching up to seq ${anchorFinalSeq}`
    ).catch(() => {});

    for (const idx of dropIndices) {
      const since = lastSeqBeforeDrop.get(idx);
      const got = reconnectedSeqs.get(idx);
      const meta = reconnectedMeta.get(idx);
      const diag = `replayComplete=${meta.replayComplete}, close=${meta.close ?? "open"}, err=${meta.error ?? "none"}`;

      for (let i = 1; i < got.length; i++) {
        if (got[i] <= got[i - 1]) {
          for (const ws of reconnectedSockets) closeSafe(ws);
          throw new Error(
            `Client ${idx} saw duplicate/out-of-order seq: ${got.join(",")} (${diag})`
          );
        }
      }
      for (let s = since + 1; s <= anchorFinalSeq; s++) {
        if (!got.includes(s)) {
          for (const ws of reconnectedSockets) closeSafe(ws);
          throw new Error(
            `Client ${idx} missed seq ${s} (since=${since}, got=${got.join(",")}, ${diag})`
          );
        }
      }
    }

    console.log(
      `Phase 3 PASS: ${RECONNECT_SAMPLE} reconnected clients caught up through seq ${anchorFinalSeq} with no gaps or duplicates.`
    );
    for (const ws of reconnectedSockets) closeSafe(ws);
  } finally {
    for (const ws of sockets) closeSafe(ws);
  }

  process.exit(0);
}

main().catch((err) => {
  console.error("LOAD TEST FAILED:", formatError(err));
  process.exit(1);
});