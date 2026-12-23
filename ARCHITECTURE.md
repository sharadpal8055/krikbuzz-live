# Krikbuzz Live — Architecture & Scaling Analysis

## 1. System Architecture

```mermaid
flowchart LR
    subgraph Clients["Clients (Browser / PWA / Mobile)"]
        U1["Fan A (Next.js App Router)"]
        U2["Fan B (Incognito / 390x844)"]
        ADM["Admin Console"]
    end

    subgraph Edge["Edge / Hosting"]
        VERCEL["Vercel Hobby<br/>Next.js Static + SSR"]
        LB["Render TLS Edge /<br/>Local Nginx (least_conn + WS Upgrade)"]
    end

    subgraph API["API & WebSocket Fleet (apps/api)"]
        A1["api-1 (Node 24 + Express + ws)<br/>SIMULATOR_ENABLED=true"]
        A2["api-2 (Node 24 + Express + ws)<br/>SIMULATOR_ENABLED=false"]
    end

    subgraph Data["State & Messaging"]
        MONGO[("MongoDB Atlas / mongo:8.0<br/>matches, balls, predictions, chat, users, push")]
        REDIS[("Redis Pub/Sub (optional)<br/>krikbuzz:match:*")]
    end

    subgraph External["External Services"]
        GEMINI["Gemini REST API<br/>(Flash-Lite + fallback)"]
        PUSH["Browser Push Services<br/>(Web Push / VAPID)"]
    end

    U1 -->|HTTPS| VERCEL
    U1 & U2 & ADM -->|REST + WSS /ws| LB
    LB --> A1
    LB -.->|Scale-out / Docker| A2

    A1 & A2 <--> MONGO
    A1 -->|PUBLISH| REDIS
    REDIS -->|PMESSAGE| A2

    A1 -.->|Async, non-blocking| GEMINI
    A1 -.->|On isWicket=true| PUSH
```

---

## 2. Race-Free Reconnect & Replay Sequence

The core correctness guarantee is **zero dropped or duplicated balls** across disconnects, even when a live delivery fires *during* the MongoDB catch-up query.

```mermaid
sequenceDiagram
    participant C as Client (useMatchSocket)
    participant H as WS Hub (ws/hub.ts)
    participant S as Simulator (simulator.ts)
    participant DB as MongoDB

    Note over C: Online through seq=40 (stored in ref + localStorage)
    C--xH: Network drop (DevTools Offline / mobile blip)
    S->>DB: Commit balls 41, 42, 43 (atomic $inc nextSeq)
    Note over C: Reconnects with backoff + jitter
    C->>H: WS Upgrade /ws?matchId=demo&since=40
    Note over H: Synchronously register socket with<br/>replaying=true, lastSentSeq=40, replayBuffer=[]
    H->>DB: Query balls WHERE matchId='demo' AND seq > 40 ORDER BY seq ASC
    S->>DB: Commit ball 44 (mid-query!)
    S->>H: broadcastEvent("demo", "ball", { seq: 44 })
    Note over H: Client is replaying -> push { seq: 44 } to replayBuffer
    DB-->>H: Return [41, 42, 43]
    H-->>C: Emit ball 41, 42, 43 (lastSentSeq -> 43)
    H-->>C: Flush replayBuffer -> Emit ball 44 (44 > 43, lastSentSeq -> 44)
    H-->>C: Emit replay_complete (replayedCount=3, lastSeq=44)
    Note over H: Set replaying=false (live mode)
    C->>C: Dedupe by seq Map, update localStorage, flash "Caught up!"
```

---

## 3. MongoDB Collections & Indexes

| Collection | Key Fields | Indexes | Purpose / Retention |
| :--- | :--- | :--- | :--- |
| `users` | `_id`, `email`, `name`, `passwordHash`, `role` (`fan` \| `admin`) | Unique `{ email: 1 }` | Auth & RBAC; passwords hashed with bcrypt (cost 10) |
| `matches` | `_id` (`"demo"`), `cycleId`, `nextSeq`, `innings`, `runs`, `wickets`, `legalBalls`, `target`, `battingStats`, `bowlingStats`, `summaryHistory` | Primary `_id` | Single-document atomic score state; `nextSeq` increments monotonically across match loops |
| `balls` | `_id`, `matchId`, `cycleId`, `seq`, `innings`, `over`, `label`, `runsOffBat`, `extras`, `totalRuns`, `isWicket`, `commentary`, `scoreboardSnapshot` | Unique `{ matchId: 1, seq: 1 }`; `{ matchId: 1, cycleId: 1, innings: 1, over: 1 }` | Replay source of truth; capped to latest 1,000 deliveries on looping `demo` match |
| `predictions` | `_id`, `matchId`, `cycleId`, `userId`, `userName`, `innings`, `over`, `bucket` (`0-5`\|`6-10`\|`11+`), `actualRuns`, `pointsAwarded`, `scored` | Unique `{ matchId: 1, cycleId: 1, userId: 1, innings: 1, over: 1 }`; `{ matchId: 1, cycleId: 1, innings: 1, over: 1, scored: 1 }` | DB-enforced duplicate lock (`409`); atomic `scored: false -> true` guard prevents double points |
| `chatmessages` | `_id`, `matchId`, `userId`, `userName`, `text`, `createdAt` | `{ matchId: 1, createdAt: -1 }` | Fast latest-50 fan chat fetch |
| `pushsubscriptions` | `_id`, `endpoint`, `matchId`, `keys.p256dh`, `keys.auth`, `createdAt` | Unique `{ endpoint: 1 }`; `{ matchId: 1 }` | Wicket Web Push fan-out; auto-prunes expired `404`/`410` endpoints |

---

## 4. Key Design Trade-Offs

| Decision | Chosen Approach | Trade-Off & Rationale |
| :--- | :--- | :--- |
| **WS Library** | Native `ws` (`perMessageDeflate: false`) | Smaller memory footprint and one-time JSON serialization per broadcast vs Socket.IO's protocol overhead; requires manual heartbeat & reconnect logic (implemented cleanly). |
| **Replay Mechanism** | Monotonic `seq` + DB query + in-memory buffer | Works on any MongoDB tier (including standalone local `mongo` and free Atlas M0) without Change Stream oplog cursor limits. |
| **Horizontal Scaling (G1)** | Optional `ioredis` Pub/Sub (`REDIS_URL` blank in prod) | At 2.5s tick rate (`34,560` balls/day), 1–2 publishes/ball equals `~1.04M–2.07M` commands/mo — exceeding Upstash's 500K/mo free cap. Single-instance in-memory mode keeps prod free while Docker Compose proves multi-replica fan-out. |
| **AI Commentary & Q&A** | Native `fetch` + `AbortController` + numeric verifier | Zero SDK bloat; non-blocking commentary never stalls ball WS delivery; regex numeric verifier (excluding `seq`/`cycleId`) blocks hallucinated stats deterministically. |
| **Rate Limiting** | In-memory sliding window per `userId` / IP | Zero latency and zero Redis command spend; trade-off is per-replica counters (migrate to Redis Lua/GCRA scripts once multi-replica prod scales). |
| **Auth Token Storage** | Bearer JWT in `localStorage` | Avoids cross-site third-party cookie friction between `vercel.app` and `onrender.com`; trade-off is higher XSS sensitivity (mitigated with React auto-escaping, Helmet headers, and short expiry options). |
| **Push & Offline PWA** | Network-first `sw.js` + `localStorage` last 30 balls | Ensures fresh deployments show promptly while keeping last scoreboard viewable offline without IndexedDB complexity. |

---

## 5. Exact 100,000-Fan Scaling Analysis

Target scenario: **100,000 concurrent fans** watching one marquee match (burst rate modeled at Krikbuzz's aggressive **1 ball / 2.5s = 0.4 balls/sec** plus async commentary).

### A. Compute & Memory (WebSocket Gateway Tier)
- Per-connection memory with `perMessageDeflate: false` (userspace `ws` object + V8 state + kernel TCP/TLS buffers): **~50 KB/socket** (avoiding zlib's ~256 KB per-connection context).
- `100,000 × 50 KB = 5.0 GB` raw socket memory across the fleet.
- Sizing each Node gateway container at **2 vCPU / 2 GB RAM** serving **10,000 connections** (~500 MB sockets + ~300 MB Node/heap + ~1.2 GB headroom for bursts/GC) yields **10 active nodes** (**12 nodes across 2 AZs** for N+2 failover).
- OS tuning per node: `ulimit -n 65535`, `net.core.somaxconn=4096`, tuned TCP keepalive and ephemeral port ranges on the L4/L7 load balancer.

### B. Bandwidth & Broadcast Fan-Out
- Single `ball` JSON frame ≈ **450 B**; single async `commentary` patch ≈ **220 B** (`670 B` combined per ball cycle).
- **Per ball event (100,000 fans):**
  - Fleet egress: `100,000 × 450 B = 45.0 MB` (`~42.9 MiB`) per ball.
  - Per gateway node (10,000 fans): `4.5 MB` per ball.
- **Sustained at 2.5s tick rate (`0.4` balls/sec):**
  - `100,000 × 670 B × 0.4/s = 26.8 MB/s = 214.4 Mbps` fleet egress (`~21.4 Mbps` per node).
  - Real T20 cadence (~1 ball / 30s) drops ball egress **12×** to `~17.9 Mbps` fleet-wide.
- **Chat fan-out (critical bottleneck if unsharded):**
  - Unsharded global room at 50 msgs/sec (`250 B`/msg): `50 × 250 B × 100,000 = 1.25 GB/s = 10 Gbps` (unusable both for cost and readability).
  - **Fix — Sharded fan rooms:** partition fans into 100 rooms of 1,000 fans (`matchId:room:01..100`). At 50 total msgs/sec (`0.5` msgs/sec per room): `50 × 250 B × 1,000 = 12.5 MB/s = 100 Mbps` total — a **100× reduction** in egress.

### C. Redis Pub/Sub Backplane
- Simulator publishes **1** message per event; Redis forwards only to the **10 gateway nodes** subscribed to `krikbuzz:match:demo`.
- Ball + commentary traffic through Redis: `10 × 670 B × 0.4/s = 2.68 KB/s` (8 msgs/sec).
- Sharded chat (50 msgs/s, worst-case 10 nodes each holding a subscriber): `500 deliveries/s ≈ 125 KB/s`.
- Cost & limits note: Upstash Pay-as-You-Go bills `$0.20 per 100K commands`, so steady 24/7 pub/sub at 100K-fan chat volume favors a dedicated managed Redis instance (e.g., Redis Cloud starting at `$5/month` for entry tiers or sized ElastiCache/Valkey cluster with Sentinel failover).

### D. MongoDB Write Path, Scoring & Reconnect Storms
- **Ball writes:** 1 atomic update + 1 insert per ball (`0.8 writes/s`) — negligible.
- **Pre-over prediction spike:** Assuming 30% of fans (`30,000`) submit a prediction in the 30s before an over starts → **`1,000 writes/sec`** peak. Handled with a sharded/replica-set write tier and connection pooling; **upgrade `predictionScorer.ts`** from per-document `findOneAndUpdate` to **3 bucket-level `updateMany` operations** (`0-5` / `6-10` / `11+`) + a **Redis Sorted Set (`ZINCRBY` / `ZREVRANGE`)** for O(log N) leaderboard reads.
- **Reconnect thundering herd:** If all 100,000 fans drop during a brief carrier outage and retry over 10s (`10,000 reqs/s`), querying MongoDB directly for `?since=` would saturate Atlas. Mitigation:
  1. Keep a **Redis List / in-memory ring buffer** of the last 500 balls per match (`LRANGE`) so 99%+ of reconnect replays skip MongoDB completely.
  2. Enforce full-jitter exponential backoff (`useMatchSocket.ts` already implements this).
  3. Cache `GET /api/matches/:id` at the CDN edge (`Cache-Control: public, s-maxage=1, stale-while-revalidate=2`).

### E. AI & Push Guardrails at 100K Scale
- **AI commentary:** Generated **once per ball** by the leader node (`0.4 calls/sec`), never per viewer — LLM spend stays `O(balls)`, not `O(fans)`.
- **Ask the Match:** Answer common FAQ questions from a 10-second match-versioned cache (`matchId:lastSeq:normalizedQuestion`), enforce stricter per-user/IP limits, and keep the deterministic `answerFromMatchData` path for standard score/top-scorer queries.
- **Wicket Push:** Fan out via an async queue worker pool (BullMQ / SQS) in batches of 500–1,000 endpoints so push TLS latency never competes with live WebSocket broadcast loops.