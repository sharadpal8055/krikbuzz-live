# Krikbuzz Live

Mobile-first, real-time cricket match centre featuring sub-second WebSocket ball fan-out, monotonic sequence replay, over-run predictions with atomic auto-scoring, rate-limited & moderated fan chat, grounded AI Q&A with numeric verification, and an always-live T5 simulation loop.

- **Live Frontend (Vercel):** https://krikbuzz-live-weld.vercel.app
- **Live API (Render):** https://krikbuzz-live-ya49.onrender.com
- **Live WebSocket (Render):** `wss://krikbuzz-live-ya49.onrender.com/ws`
- **Health Check:** [`GET /api/health`](https://krikbuzz-live-ya49.onrender.com/api/health)
- **Architecture Deep-Dive:** [`ARCHITECTURE.md`](./ARCHITECTURE.md)

## Architecture Overview

```text
Next.js App Router (apps/web, Vercel)
  ├─ Sticky Scoreboard + Tabs (Commentary, Predict, Leaderboard, Chat, Ask Match, Admin)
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
  ├─ aiService.ts         Gemini REST client (AbortController timeout, watcher guard, fallbacks)
  └─ pushService.ts       web-push VAPID wicket alerts (auto-cleans 404/410 endpoints)
            │
MongoDB Atlas (krikbuzz) / Local mongo:8.0 in Docker Compose
```

## Feature Matrix

| ID | Feature | Status | Implementation & Verification |
| :--- | :--- | :--- | :--- |
| **M1** | Always-live ball-by-ball match feed | Done | Atomic `$inc nextSeq` loop (`simulator.ts`) cycling T5 matches every 2.5s |
| **M2** | Real-time WebSocket streaming & zero-gap replay | Done | Race-free `?since=<seq>` replay buffer (`ws/hub.ts`) + `localStorage` cursor + 50-client load test |
| **M3** | Role-based auth & admin match control | Done | Bcrypt + JWT Bearer (`401` missing, `403` fan, `200` admin on `/simulate`) + role-gated Admin tab |
| **M4** | Over-run predictions & live leaderboard | Done | Unique DB index (`409` duplicate / started over) + atomic `findOneAndUpdate` scoring (`10 / 3 / 0`) |
| **M5** | Moderated, rate-limited fan chat | Done | Sliding window (`5 / 10s -> 429`), English/Hinglish blocklist + LLM check (`422`), WS broadcast |
| **M6** | Grounded AI "Ask the match" & commentary | Done | Non-blocking single-ball commentary + `temperature: 0` Q&A verified against `MATCH_DATA` + safe refusal |
| **M7** | Mobile-first accessible UI (`390×844`) | Done | Next.js App Router, Tailwind stadium-dark theme, keyboard tab navigation, skeletons, empty/error states |
| **G1** | Horizontal scaling via Redis Pub/Sub | Done | Optional `ioredis` backplane (`config/redis.ts`) verified via `docker-compose.yml` (`api-1` + `api-2` + Redis + Nginx). Render prod leaves `REDIS_URL` blank to stay within Upstash's 500K/mo free tier. |
| **G2** | Automatic innings summary highlights | Done | Triggers on `inningsEnded`, emits 3 numerically verified highlights via `innings_summary` WS event |
| **Bonus 1** | Voice "Ask the match" | Done | Web Speech API mic toggle with fallback notice on unsupported browsers |
| **Bonus 2** | PWA Offline Scorecard | Done | `manifest.json` + network-first `sw.js` shell cache + latest scoreboard & last 30 balls in `localStorage` |
| **Bonus 3** | Wicket Web Push Notifications | Done | `web-push` + VAPID (`POST /api/push/subscribe`) triggered on `ball.isWicket === true` |
| **Bonus 4** | Admin Control Panel UI | Done | Live runs, extras, wicket dropdown, and 6-ball burst controls for `admin` sessions |

## Local Setup

### Option A — Native Development (Windows PowerShell)

```powershell
# 1) Backend API + WebSocket Hub
cd apps/api
npm install
# Configure root .env using the table below
npm run dev

# 2) Frontend (separate terminal)
cd apps/web
copy .env.local.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`.

### Option B — Multi-Replica Docker Stack (Redis Pub/Sub + Nginx Proof)

```powershell
docker compose up --build
```

Services exposed locally:
- **Nginx Load Balancer (REST + WS upgrade):** `http://localhost:8080` · `ws://localhost:8080/ws`
- **API Replica 1 (leader simulator):** `http://localhost:5001` (`INSTANCE_ID=api-1`)
- **API Replica 2 (Redis subscriber):** `http://localhost:5002` (`INSTANCE_ID=api-2`)

Verify cross-instance fan-out: connect one WS client to `ws://localhost:5001/ws?matchId=demo` and another to `ws://localhost:5002/ws?matchId=demo` — both receive identical monotonic `seq` frames generated by `api-1` and relayed over Redis Pub/Sub. Confirm load balancing with `curl.exe -i http://localhost:8080/api/health` and inspect the `X-Instance-Id` header.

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
| `GEMINI_MODEL` | API / Render | `gemini-3.5-flash-lite` | No | Primary text model ID (no `models/` prefix) |
| `GEMINI_FALLBACK_MODELS` | API / Render | `gemini-2.5-flash-lite,gemini-3.5-flash` | No | Comma-separated backup model IDs |
| `GEMINI_TIMEOUT_MS` | API / Render | `3000` (`5000` in prod) | No | Overall `AbortController` deadline per AI call |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | API / Render | From `npx web-push generate-vapid-keys` | No | Enables opt-in wicket Web Push alerts |
| `VAPID_SUBJECT` | API / Render | `mailto:you@example.com` | No | VAPID contact URI |
| `NEXT_PUBLIC_API_URL` | Web / Vercel | `https://krikbuzz-live-ya49.onrender.com` | Yes | REST API base URL (no trailing slash) |
| `NEXT_PUBLIC_WS_URL` | Web / Vercel | `wss://krikbuzz-live-ya49.onrender.com/ws` | Yes | WebSocket endpoint URL |

## Seeded Test Accounts

Credentials are seeded and hash-synced from environment variables on boot (`apps/api/src/config/seed.ts`) — never hardcoded in source:
- **Demo Fan (`role: "fan"`):** `DEMO_FAN_EMAIL` (`fan@krikbuzz.demo`) — password provided in local `.env` / judge submission notes. Can predict, chat, ask, and receives `403` on `/simulate`. You can also sign up any fresh fan account directly via the UI modal.
- **Match Admin (`role: "admin"`):** `ADMIN_EMAIL` (`admin@krikbuzz.demo`) — password provided in local `.env` / judge submission notes. Unlocks the **Admin** tab to inject runs, extras, wickets, and 6-ball bursts.

## Testing & Verification

```powershell
# 1) Unit + Grounding + Supertest Contract suite (isolated in-memory MongoDB)
cd apps/api
npm test

# 2) 50-client live WebSocket fan-out + 10s disconnect/replay test (production)
cd C:\Hackathon\krikbuzz-live
node scripts/load-test-ws.mjs wss://[krikbuzz-live-ya49.onrender.com/ws](https://krikbuzz-live-ya49.onrender.com/ws) demo 50
```

## Transparent AI Usage Log

### A. Build-Time AI Assistance (Development)
| Area | Tool / Role | Human Review & Verification |
| :--- | :--- | :--- |
| Architecture & day-by-day plan | Gemini chat collaborator | Scoped stack to Render Free + Vercel Hobby + MongoDB Atlas; verified Render `devDependencies` and `tsconfig.json` build flags |
| Backend scaffolding (`simulators`, `hub`, `statsEngine`, `aiService`, `redis`) | Gemini-generated TypeScript drafts | Reviewed atomic `$inc` / `findOneAndUpdate` guards, debugged Atlas `family: 4` timeouts, fixed hook return type mismatch |
| Frontend components & styling (`apps/web`) | Gemini-generated Next.js/Tailwind components | Verified `390×844` mobile layout, fixed `useRef` generic paste typo, aligned Day 5 props across `useMatchSocket` & `ScoreboardHeader` |
| Tests & docs (`grounding.test.ts`, `contract.test.ts`, `README`, `ARCHITECTURE`) | Gemini-drafted test & doc templates | Converted `grounding.test.ts` to Vitest, validated live endpoints and production Render logs, updated live URLs  |

### B. Runtime AI Inside Krikbuzz Live
- **Commentary:** Asynchronous single-ball Gemini REST calls (`AbortController` bounded, watcher guard skips calls when `clients === 0`), number-checked against ball payload, with vivid template fallback.
- **Ask the Match:** `temperature: 0` against MongoDB-derived `MATCH_DATA` JSON; regex verifier rejects any invented digits/decimals (explicitly excluding internal `seq`/`cycleId`); out-of-scope questions return a safe refusal.
- **Moderation:** Local English/Hinglish/leetspeak blocklist first, LLM classifier second (`HTTP 422` when blocked).
- **Innings Summary (G2):** 3 bullet highlights generated on `inningsEnded`, numerically verified before persisting to `summaryHistory`.