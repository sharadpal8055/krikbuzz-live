<img width="1262" height="1198" alt="Screenshot 2026-12-26 002735" src="https://github.com/user-attachments/assets/9e090eff-f8f4-42a4-83ac-8285a9169a5f" />
# Krikbuzz Live

Mobile-first, real-time cricket match centre featuring sub-second WebSocket ball fan-out, monotonic sequence replay, over-run predictions with atomic auto-scoring, rate-limited & moderated fan chat, grounded AI Q&A with numeric verification, and an always-live T5 simulation loop.

- **Live Frontend (Vercel):** https://krikbuzz-live-weld.vercel.app
- **Live API (Render):** https://krikbuzz-live-ya49.onrender.com
- **Live WebSocket (Render):** `wss://krikbuzz-live-ya49.onrender.com/ws`
- **Health Check:** [`GET /api/health`](https://krikbuzz-live-ya49.onrender.com/api/health)
- **Architecture Deep-Dive:** [`ARCHITECTURE.md`](./ARCHITECTURE.md)

## Live Product Tour

### 1. Sub-Second Live Feed, Monotonic `seq` & AI Innings Highlights
*Every delivery lands in real time with monotonic `#seq` IDs, live strike/bowler tracking, grounded commentary, and automatic 3-bullet innings recaps.*

![Krikbuzz Live commentary feed with live scoreboard, innings highlights, and sequenced ball-by-ball updates]
<img width="1262" height="1198" alt="Screenshot 2026-12-26 002735" src="https://github.com/user-attachments/assets/d617979e-7900-4152-9900-072e5f4091ab" />

---

### 2. Broadcast-Grade Live Scorecard — Accurate to the Legal Ball
*Full batting and bowling breakdowns with dismissals, boundaries, extras reconciliation, strike rates, and economy updated ball by ball.*

![Krikbuzz Live batting and bowling scorecard with extras reconciliation and economy rates]<img width="1273" height="1198" alt="Screenshot 2026-12-26 002744" src="https://github.com/user-attachments/assets/975ae648-9785-4f64-8c84-ae5c5107f5b8" />

---

### 3. Predict Every Over Before Ball One — Locked & Auto-Scored
*Choose `0–5`, `6–10`, or `11+` runs before the over starts; unique DB locks prevent duplicates and atomic scoring awards `10 / 3 / 0` points on over end.*

![Krikbuzz Live next-over prediction lock and recent scored prediction history]<img width="1138" height="1111" alt="Screenshot 2026-12-26 002759" src="https://github.com/user-attachments/assets/7e59cc99-386a-47a1-a4e7-a8bb8aea2970" />


---

### 4. Real-Time Fan Leaderboard — Exact Hits, Adjacent Calls & Live Ranks
*Server-side tally of exact (`E`) and close (`C`) predictions streamed live over WebSockets with instant `YOU` highlighting.*

![Krikbuzz Live fan leaderboard displaying exact and close prediction hit counts and total points]<img width="1175" height="837" alt="Screenshot 2026-12-26 002804" src="https://github.com/user-attachments/assets/88462a53-c330-4d19-b06b-8fc1cbcb2434" />


---

### 5. Stadium Fan Chat — Live, Moderated & Flood-Proof
*Per-match WebSocket chat guarded by a `5 messages / 10s` sliding-window rate limiter (`HTTP 429`) and hybrid English/Hinglish/LLM abuse moderation (`HTTP 422`).*

![Krikbuzz Live moderated and rate-limited fan chat room with real-time message bubbles]<img width="1407" height="1198" alt="Screenshot 2026-12-26 002829" src="https://github.com/user-attachments/assets/0decee85-b650-4fe6-bb13-86263ec1004c" />

---

### 6. Ask the Match (Text + Voice) — Grounded Answers, Zero Made-Up Stats
*Powered by `gemini-3.1-flash-lite` at `temperature: 0` against MongoDB-derived `MATCH_DATA`, protected by a regex numeric verifier and safe refusal—now with Web Speech mic input.*

![Krikbuzz Live Ask the Match tab with voice microphone button and grounded live run rate answer]<img width="1307" height="927" alt="Screenshot 2026-12-26 002836" src="https://github.com/user-attachments/assets/4688de43-2c07-4ce3-ad46-20b0185d886a" />


---

### 7. Admin Control Panel — Live Match Injection & Wicket Push Triggers
*Protected by Bearer JWT and server-side `requireRole("admin")`; inject runs, extras, wickets (triggering VAPID Web Push alerts), or instant 6-ball bursts.*

![Krikbuzz Live role-gated admin control panel triggering a live bowled wicket delivery]<img width="1197" height="998" alt="Screenshot 2026-12-26 002919" src="https://github.com/user-attachments/assets/58dec328-8932-4c02-bf62-0d8aebda18a6" />

---

## Architecture Overview

```text
Next.js App Router (apps/web, Vercel)
  ├─ Sticky Scoreboard + Tabs (Commentary, Scorecard, Predict, Leaderboard, Chat, Ask Match, Admin)
  ├─ useMatchSocket (localStorage lastSeq, exponential backoff + jitter, seq dedupe)
  ├─ Offline PWA Shell (sw.js + manifest.json + last 30 balls cached in localStorage)
  └─ Voice Input (Web Speech API mic toggle with fallback notice)
            │ REST (JWT Bearer) + WSS (/ws?matchId=demo&since=<seq>)
Express + ws API (apps/api, Render / Docker)
  ├─ simulator.ts         Per-match promise lock, atomic $inc nextSeq, 2.5s always-live loop
  ├─ ws/hub.ts            Race-free buffering replay, single-serialization broadcast, 25s ping
  ├─ config/redis.ts      Optional ioredis Pub/Sub backplane (blank REDIS_URL = in-memory)
  ├─ predictionScorer.ts  Atomic findOneAndUpdate guard (10 exact / 3 adjacent / 0 otherwise)
  ├─ rateLimit.ts         Sliding-window limiter (5 chat / 10s -> 429; 15 asks / 60s -> 429)
  ├─ moderation.ts        English/Hinglish/leetspeak blocklist + LLM classifier -> 422
  ├─ statsEngine.ts       Deterministic MATCH_DATA snapshot + regex numeric verifier
  ├─ aiService.ts         Gemini REST client (AbortController, watcher guard, cooldowns, fallbacks)
  └─ pushService.ts       web-push VAPID wicket alerts (auto-cleans 404/410 endpoints)
            │
MongoDB Atlas (krikbuzz) / Local mongo:8.0 in Docker Compose
```

## Required API Contract

| Method & Path | Auth | Behavior / Key Responses |
| :--- | :--- | :--- |
| `GET /api/health` | Public | `{ "status": "ok" }` with `X-Instance-Id` response header |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `{ token, user }` (`role: "fan"`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `{ token, user }` (Bearer JWT) |
| `GET /api/matches` | Public | Lists matches including always-live `demo` match |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `{ balls: [...] }` strictly ordered by `seq > since` (latest 1,000 retained) |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Streams JSON frames with `"type": "ball"` and increasing integer `"seq"`, plus `replay_complete` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`); `409` on duplicate or started over |
| `GET /api/matches/:id/leaderboard` | Public | Ranked fan scores (`10` exact / `3` adjacent / `0` otherwise) |
| `POST /api/matches/:id/chat` | Bearer | `{ text }`; `422` moderated abuse, `429` over `5 messages / 10s` |
| `POST /api/matches/:id/ask` | Public | `{ question }` → `{ answer, grounded, refused, source, checkedNumbers }` (also aliased at `POST /api/ask`) |
| `POST /api/matches/:id/simulate` | Admin | Admin-only delivery injection (`401` missing token, `403` fan, `200` admin) |

## Feature Matrix

| ID | Feature | Status | Implementation & Verification |
| :--- | :--- | :--- | :--- |
| **M1** | Auth and roles | Done | Bcrypt + JWT Bearer (`401` missing, `403` fan, `200` admin on `/simulate`) + role-gated Admin tab |
| **M2** | Live feed & data model | Done | Atomic `$inc nextSeq` loop (`simulator.ts`) cycling T5 matches every 2.5s; legal-ball overs, CRR, capped at 1,000 balls |
| **M3** | Realtime WS fan-out & replay | Done | Race-free `?since=<seq>` replay buffer (`ws/hub.ts`) + `localStorage` cursor; **50/50** prod load test (`p99=15ms`, zero gaps) |
| **M4** | Predictions & leaderboard | Done | Unique DB index (`409` duplicate / started over) + atomic `findOneAndUpdate` scoring (`10 / 3 / 0`) |
| **M5** | Fan chat (rate limit + mod) | Done | Sliding window (`5 / 10s -> 429`), English/Hinglish/leetspeak blocklist + LLM check (`422`), WS broadcast |
| **M6** | Grounded AI commentary & Q&A | Done | Async single-ball commentary (quota-throttled LLM + vivid grounded templates) & `temperature: 0` Q&A verified against `MATCH_DATA` + refusal |
| **M7** | Product quality & mobile UX | Done | Next.js App Router, Tailwind stadium-dark theme, responsive layout, keyboard tab nav, loading/empty/error states |
| **G1** | Horizontal scaling (Redis Pub/Sub) | Ready / Config | Optional `ioredis` backplane (`config/redis.ts`) with `docker-compose.yml` (`api-1` + `api-2` + Redis + Nginx). Render prod leaves `REDIS_URL` blank to stay within Upstash's 500K/mo free tier. |
| **G2** | Automatic innings summary | Done | Triggers on `inningsEnded`, emits 3 numerically verified highlights via `innings_summary` WS event |
| **Bonus 1** | Voice "Ask the match" | Done | Web Speech API mic toggle with fallback notice on unsupported browsers |
| **Bonus 2** | PWA Offline Scorecard | Done | `manifest.json` + network-first `sw.js` shell cache + latest scoreboard & last 30 balls in `localStorage` |
| **Bonus 3** | Wicket Web Push Notifications | Done | `web-push` + VAPID (`GET /api/push/public-key` enabled in prod, `POST /api/push/subscribe`) triggered on `ball.isWicket === true` |
| **Bonus 4** | Admin Control Panel UI | Done | Live runs, extras, wicket dropdown, and 6-ball burst controls for `admin` sessions |

## Verified Results

- **Automated tests (`apps/api`, Vitest + Supertest):** `25/25` passed (`cricketEngine.test.ts` 7, `grounding.test.ts` 9, `contract.test.ts` 9).
- **Production 50-client WSS load test (`wss://krikbuzz-live-ya49.onrender.com/ws`, `stagger=50ms`, IPv4):**
  - Phase 1: **50/50** connected
  - Phase 2: delivery spread `p50=10ms`, `p95=15ms`, **`p99=15ms`**, `max=15ms` (well under 1,000 ms); emit-to-receive `p50=157ms`, `p99=166ms`
  - Phase 3: **10** clients disconnected for 10s reconnected and caught up through `seq 18141` with no gaps or duplicates
  - Cloud runner: GitHub Actions **Production WS Load Test `#1`** (`ubuntu-latest`, `main`) passed in `1m 9s`
- **Localhost burst load test (`ws://localhost:5000/ws`, 50 clients):** Phase 1 & 2 spread `p50=1ms`, `p95=3ms`, `p99=3ms`, `max=3ms`.
- **Live continuous feed check:** `GET /api/matches/demo/balls?since=0` returned `1000` deliveries (`seq 16985..17984`), strictly increasing.
- **Grounded AI production checks (`gemini-3.1-flash-lite`):**
  - In-scope question → `HTTP 200` (`0.886s`), `source: "llm"`, `grounded: true`, `refused: false`, `checkedNumbers: ["37","0","2.5","13.06"]`.
  - Out-of-scope weather question → `source: "llm"`, `grounded: true`, `refused: true`.

## Local Setup

### Option A — Native Development

```powershell
# 1) Configure environment at repo root (PowerShell)
Copy-Item .env.example .env
# (macOS/Linux: cp .env.example .env) — fill in MONGO_URI, JWT_SECRET, demo passwords, and optional GEMINI_API_KEY

# 2) Backend API + WebSocket Hub
cd apps/api
npm install
npm run dev

# 3) Frontend (separate terminal)
cd apps/web
Copy-Item .env.local.example .env.local
# (macOS/Linux: cp .env.local.example .env.local)
npm install
npm run dev
```

Open `http://localhost:3000`.

If `npm run dev` reports `EADDRINUSE` on port 3000, a frontend dev server is already running. Reuse it at `http://localhost:3000` instead of starting a second one. To restart it, press `Ctrl+C` in the terminal running that server, wait for the port to be released, and then run `npm run dev` once.

### Option B — Multi-Replica Docker Stack (Redis Pub/Sub + Nginx)

```powershell
docker compose up --build
```

Services exposed locally:
- **Nginx Load Balancer (REST + WS upgrade):** `http://localhost:8080` · `ws://localhost:8080/ws`
- **API Replica 1 (leader simulator):** `http://localhost:5001` (`INSTANCE_ID=api-1`)
- **API Replica 2 (Redis subscriber):** `http://localhost:5002` (`INSTANCE_ID=api-2`)

To verify cross-instance fan-out: connect one WS client to `ws://localhost:5001/ws?matchId=demo` and another to `ws://localhost:5002/ws?matchId=demo` — both receive identical monotonic `seq` frames generated by `api-1` and relayed over Redis Pub/Sub. Check load balancing with `curl -i http://localhost:8080/api/health` and inspect the `X-Instance-Id` header.

## Environment Variables (`.env.example`)

| Variable | Scope | Default / Format | Required | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `NODE_ENV` | API / Render | `development` / `production` | Yes | Runtime environment mode |
| `PORT` | API / Render | `5000` (Render injects automatically) | No | HTTP + WS listening port |
| `INSTANCE_ID` | API / Docker | Random hex (e.g. `api-1`) | No | Echo suppression & `X-Instance-Id` header |
| `MONGO_URI` | API / Render | `mongodb+srv://.../krikbuzz?...` | Yes | MongoDB Atlas or local `mongo` URI |
| `REDIS_URL` | API / Docker | Blank (in-memory) or `redis://redis:6379` | No | Enables G1 Redis Pub/Sub cross-replica fan-out |
| `JWT_SECRET` | API / Render | 32+ byte random string | Yes | Signs Bearer JWT tokens |
| `JWT_EXPIRES_IN` | API / Render | `7d` | No | JWT expiration window |
| `CORS_ORIGINS` | API / Render | `https://krikbuzz-live-weld.vercel.app,http://localhost:3000` | Yes | Comma-separated allowed origins (no trailing slash) |
| `ADMIN_NAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | API / Render | Seeded via env | Yes | Seeds/syncs `admin` user at startup |
| `DEMO_FAN_NAME` / `DEMO_FAN_EMAIL` / `DEMO_FAN_PASSWORD` | API / Render | Seeded via env | Yes | Seeds/syncs `fan` test account at startup |
| `SIMULATOR_ENABLED` | API / Render | `true` (`false` on replica nodes) | No | Runs always-live T5 simulation loop |
| `SIMULATOR_INTERVAL_MS` | API / Render | `2500` | No | Delay between simulated deliveries |
| `GEMINI_API_KEY` | API / Render | AI Studio API key | No | Enables live Gemini commentary, Ask Q&A, summaries & LLM mod |
| `GEMINI_MODEL` | API / Render | `gemini-3.1-flash-lite` | No | Primary text model ID (no `models/` prefix) |
| `GEMINI_FALLBACK_MODELS` | API / Render | `gemini-3-flash-preview,gemini-3.5-flash-lite` | No | Comma-separated backup text model IDs |
| `GEMINI_TIMEOUT_MS` | API / Render | `3000` (`5000` in prod) | No | Overall `AbortController` deadline per AI call |
| `AI_COMMENTARY_MIN_INTERVAL_MS` | API / Render | `60000` | No | Min interval between live LLM commentary calls per match |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | API / Render | From `npx web-push generate-vapid-keys` | No | Enables opt-in wicket Web Push alerts |
| `VAPID_SUBJECT` | API / Render | `mailto:admin@krikbuzz.demo` | No | VAPID contact URI |
| `NEXT_PUBLIC_API_URL` | Web / Vercel | `https://krikbuzz-live-ya49.onrender.com` | Yes | REST API base URL (no trailing slash) |
| `NEXT_PUBLIC_WS_URL` | Web / Vercel | `wss://krikbuzz-live-ya49.onrender.com/ws` | Yes | WebSocket endpoint URL |

## Seeded Test Accounts

Credentials are seeded and hash-synced from environment variables on boot (`apps/api/src/config/seed.ts`) — never hardcoded in source:
- **Demo Fan (`role: "fan"`):** `fan@krikbuzz.demo` / `REPLACE_WITH_ROTATED_DEMO_FAN_PASSWORD` — can predict, chat, ask, and receives `403` on `/simulate`. You can also sign up any fresh fan account directly via the UI modal.
- **Match Admin (`role: "admin"`):** `admin@krikbuzz.demo` / `REPLACE_WITH_ROTATED_DEMO_ADMIN_PASSWORD` — unlocks the **Admin** tab to inject runs, extras, wickets, and 6-ball bursts.

*(Note: Demo passwords are dedicated throwaway values for judging and will be rotated after evaluation. Free-tier Render sleeps after ~15 minutes idle, so an external 5-minute ping on `GET /api/health` is used to keep the live link warm.)*

## Testing & Verification

```powershell
# 1) Unit + Grounding + Supertest Contract suite (isolated in-memory MongoDB)
cd apps/api
npm test

# 2) 50-client live WebSocket fan-out + 10s disconnect/replay test (from repo root)
node scripts/load-test-ws.mjs wss://[krikbuzz-live-ya49.onrender.com/ws](https://krikbuzz-live-ya49.onrender.com/ws) demo 50 50
```

You can also trigger the same 50-client production load test manually from **GitHub → Actions → Production WS Load Test**.

## Transparent AI Usage Log

### A. Build-Time AI Assistance (Development)
| Area | Tool / Role | Human Review & Verification |
| :--- | :--- | :--- |
| Architecture & day-by-day plan | Gemini chat collaborator | Scoped stack to Render Free + Vercel Hobby + MongoDB Atlas; verified Render `devDependencies` and `tsconfig.json` build flags |
| Backend scaffolding (`simulator.ts`, `ws/hub.ts`, `statsEngine.ts`, `aiService.ts`, `redis.ts`) | Gemini-generated TypeScript drafts | Reviewed atomic `$inc` / `findOneAndUpdate` guards, fixed `x.6` over-end `bowler` vs `nextBowler` overwrite, added `429`/`404` model cooldowns, watcher guards on innings summaries, and team-name leak guard in commentary |
| Frontend components & styling (`apps/web`) | Gemini-generated Next.js/Tailwind components | Verified responsive layout, fixed `useRef` generic paste typo, aligned Day 5 props across `useMatchSocket` & `ScoreboardHeader` |
| Tests, CI & docs (`grounding.test.ts`, `contract.test.ts`, `load-test-ws.mjs`, `README`, `ARCHITECTURE`) | Gemini-drafted test & doc templates | Converted `grounding.test.ts` to Vitest, added IPv4 lookup + `unexpected-response` diagnostics + GitHub Actions runner, validated live endpoints and secret scans |

### B. Runtime AI Inside Krikbuzz Live
- **Commentary (M6a):** Asynchronous single-ball Gemini REST calls (`AbortController` bounded, watcher guard skips calls when `clients === 0`). To preserve free-tier daily quota for interactive Q&A and live summaries, live LLM commentary is capped at `1 call/min` per active match (`AI_COMMENTARY_MIN_INTERVAL_MS=60000`) while intermediate deliveries use vivid ball-data-grounded templates. Outputs are checked against the ball's allowed numbers and guarded against external real-world team names (`"India"`, IPL franchises).
- **Ask the Match (M6b):** `temperature: 0` against MongoDB-derived `MATCH_DATA` JSON; regex verifier rejects any invented digits/decimals (explicitly excluding internal `seq`/`cycleId`); out-of-scope questions return a safe refusal.
- **Moderation (M5):** Local English/Hinglish/leetspeak blocklist first, LLM classifier second (`HTTP 422` when blocked).
- **Innings Summary (G2):** 3 bullet highlights generated on `inningsEnded` (watcher-guarded on idle cycles), numerically verified before persisting to `summaryHistory`.
- **Quota Resilience:** Per-model cooldown circuit breaker skips `404` models for 1h and `429` models for 1–15m (respecting `retryDelay` / `Retry-After`) and rotates cleanly from `gemini-3.1-flash-lite` to `gemini-3-flash-preview` and `gemini-3.5-flash-lite`.
