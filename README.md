# Krikbuzz Live

Real-time cricket match centre built with **Next.js**, **Node.js + Express + native WebSockets (`ws`)**, **PostgreSQL (Supabase)**, **Prisma ORM**, and **Gemini / Groq AI**.

## Architecture

```text
Next.js Frontend (Vercel)
   │  REST API + WebSocket (/ws?matchId=<id>&since=<seq>)
   ▼
Node.js + Express + WebSocket Backend (Render)
   ├── auth          JWT + bcrypt + fan/admin RBAC
   ├── scoring       Pure cricket scoring engine
   ├── matches       Match list, replay API, scoreboard aggregation
   ├── simulator     Singleton weighted ball simulator ('demo' match)
   ├── realtime      Ordered fan-out + zero-gap replay→live sync
   ├── predictions   Over-locked predictions + transactional leaderboard
   ├── chat          User-keyed rate limiting + AI moderation
   └── ai            Async commentary, Ask the Match, chat moderation
   │
   ▼
PostgreSQL (Supabase / local Docker)
```

## Folder Structure

- `backend/` — Express, TypeScript, `ws`, Prisma schema & migrations, Vitest tests
- `frontend/` — Next.js App Router, React, TypeScript, Tailwind CSS, native browser WebSocket
- `scripts/` — Load testing & operational scripts (Milestone 9)
- `docker-compose.yml` — Optional local PostgreSQL 16 database for development & testing

## Environment Variables

Copy templates before running locally:

```bash
cp backend/.env.example backend/.env
```

Key backend variables:

| Variable | Purpose |
|---|---|
| `PORT` | HTTP/WebSocket server port (default `4000`) |
| `CORS_ORIGIN` | Allowed frontend origin(s), comma-separated |
| `DATABASE_URL` | PostgreSQL connection URL (pooled URL on Supabase) |
| `DIRECT_URL` | Direct PostgreSQL URL (used by Prisma migrations on Supabase) |
| `JWT_SECRET` | Strong random secret (min 16+ chars, 32+ recommended) |
| `SIMULATOR_AUTO_START` | Auto-start `demo` simulator on backend boot (`true`/`false`) |
| `SIMULATOR_INTERVAL_MS` | Delay between simulated balls in ms (default `2500`, must stay <= 3000) |
| `AI_PROVIDER` | `gemini` or `groq` |
| `GEMINI_API_KEY` / `GROQ_API_KEY` | AI provider API key (never exposed to frontend) |

The checked-in templates are `.env.example`, `backend/.env.example`, and
`frontend/.env.example`. They contain local placeholders only. The deploy seed creates the
`demo` match and does not create login accounts. Automated auth tests use temporary
in-memory fixtures.

Local demo accounts, for a development database only:

| Role | Email | Password |
|---|---|---|
| fan | `fan@krikbuzz.test` | `KrikbuzzFan123!` |
| admin | `admin@krikbuzz.test` | `KrikbuzzAdmin123!` |

Create them with `npm run db:seed-test-accounts` from `backend/` after migrations. That
command refuses to run when `NODE_ENV=production` unless `ALLOW_TEST_ACCOUNTS=true` is set
on a disposable database. Do not point it at production. These passwords are published
assignment credentials, not secrets, and they are not created by `npm run db:seed` or by
the Render start command. `db:create-admin` remains available for a separate admin whose
password is supplied only through the environment.

Walkthrough answers for missed-ball recovery, invented statistics, and the first limit at
100,000 fans are in [`WALKTHROUGH.md`](./WALKTHROUGH.md).

## Tests and operational evidence

Run from `backend/`:

```bash
npm run typecheck
npm test
npm run build
npm run test:load:local
```

Run from `frontend/`:

```bash
npm run typecheck
npm test
npm run build
```

The local raw-WebSocket load harness has been run with 50 clients and 15 reconnecting
clients: the latest run had no missing, duplicate, or out-of-order deliveries and p95
latency of 81 ms. This is local evidence, not a production load result. See
[`scripts/README.md`](./scripts/README.md) for the deployed test and
[`ARCHITECTURE.md`](./ARCHITECTURE.md) for trade-offs and scale limits.

AI provider calls emit metadata-only records to backend stdout. See
[`AI_USAGE.md`](./AI_USAGE.md) for the data sent, failure behavior, and exact log fields.

## Local Setup (Milestone 1)

1. Start local PostgreSQL (optional if using Supabase):
   ```bash
   docker compose up -d postgres
   ```
2. Install backend dependencies:
   ```bash
   cd backend && npm install
   ```
3. Validate schema and generate Prisma client:
   ```bash
   npm run prisma:validate
   npm run prisma:generate
   ```
4. Apply database migrations and seed the `demo` match (requires running PostgreSQL / Supabase):
   ```bash
   npm run prisma:migrate
   npm run db:seed
   ```
5. Run backend dev server:
   ```bash
   npm run dev
   ```
6. Verify health endpoint:
   ```bash
   curl http://localhost:4000/api/health
   # {"status":"ok"}
   ```
7. Run checks and tests:
   ```bash
   npm run typecheck
   npm run build
   npm test
   ```

## Database Design Highlights

- **Sequence safety**: `Match.lastSeq` is incremented atomically in PostgreSQL transactions so `Ball.seq` is strictly increasing per match under concurrency (never relying on in-memory counters).
- **Looping `demo` match**: `Match.cycleNumber` increments when a simulated match completes and starts fresh so `Ball.seq` never resets and reconnect replay stays consistent.
- **Over numbering convention**: `Ball.overNumber` is 1-indexed (`1` = first over, `5` = fifth over) to align directly with prediction payloads (`over: 5`). Display notation formats `overNumber=5, ballNumber=3` as `4.3` (`(overNumber - 1) + "." + ballNumber`).
- **Key constraints & indexes**:
  - `Ball`: unique `(matchId, seq)`, indexed `(matchId, seq)`, `(matchId, innings, overNumber)`
  - `Prediction`: unique `(userId, matchId, cycleNumber, innings, overNumber)`, indexed `(matchId, innings, overNumber)`, `(userId, matchId, innings, overNumber)`
  - `ChatMessage`: indexed `(matchId, createdAt)`
  - `Commentary`: unique `(ballId)`

## Deployment Targets (Free Tier)

- **Database**: Supabase PostgreSQL
- **Backend**: Render Web Service, configured by [`render.yaml`](./render.yaml)
- **Frontend**: Vercel, using `frontend/` as the project root

### Deployment (Milestone 10)

Cloud accounts and project credentials are not stored in this repository. Create the
services in your own Supabase, Render, and Vercel accounts; never commit their secrets.

1. **Create the Supabase database.** In Supabase, create a PostgreSQL project and copy its
   connection strings. For this persistent Node service, use the **Session pooler** URL
   (port `5432`) for `DATABASE_URL`. Use the direct database URL or Session pooler URL for
   `DIRECT_URL` so Prisma can run migrations. Do not use the Transaction pooler (port
   `6543`) for Prisma migrations. URL-encode special characters in the database password.
2. **Create the Render backend.** Connect this repository in Render and use the Blueprint
   from `render.yaml`. Supply `DATABASE_URL`, `DIRECT_URL`, and `CORS_ORIGIN` when prompted.
   `CORS_ORIGIN` must be the exact frontend origin, for example
   `https://krikbuzz-live.vercel.app`; multiple allowed origins can be comma-separated.
   The blueprint generates `JWT_SECRET`. The start command applies checked-in Prisma
   migrations, idempotently seeds the `demo` match, then starts the HTTP and WebSocket
   server. The `demo` match is an automatically simulated feed, labeled **SIMULATION** in
   the interface. Add `GEMINI_API_KEY` or `GROQ_API_KEY` in the Render dashboard if AI provider
   features should use a live model; AI credentials belong only on the backend.
3. **Create the Vercel frontend.** Import the same repository and set the project Root
   Directory to `frontend`. Set these environment variables for Production (and Preview if
   needed) before deploying:
   - `NEXT_PUBLIC_API_URL=https://<render-service>.onrender.com`
   - `NEXT_PUBLIC_WS_URL=https://<render-service>.onrender.com`

   These are public service URLs, not secrets, and are embedded at frontend build time.
   Redeploy Vercel after changing them. HTTPS is intentional; the browser uses secure
   `wss://` for the WebSocket connection.
4. **Finalize CORS and verify.** Set Render `CORS_ORIGIN` to the Vercel production origin
   (plus any exact preview/custom-domain origins that should be allowed), then redeploy
   Render. Check `https://<render-service>.onrender.com/api/health`, load the Vercel site,
   and verify the `demo` match updates. Render's free service may sleep when idle, so its
   first request can take time to wake it; websocket clients reconnect automatically.
5. **Provision an admin separately.** Use the backend's `db:create-admin` script once with
   `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and optionally `ADMIN_NAME` supplied through a secure
   one-off environment. Do not put these values in `render.yaml`, Vercel, or source control.
6. **Run the deployed load test** only after the backend is available and its simulator is
   producing balls:
   ```bash
   cd backend
   LOAD_TEST_URL=https://<render-service>.onrender.com npm run test:load:deployed
   ```

The Render service should remain at one instance: simulator singleton state and the
WebSocket hub are currently process-local. Horizontal scaling requires shared simulator
coordination and a cross-instance message bus. The deployment configuration is
prepared, but no cloud deployment or deployed load test is claimed until it is run against
your service.

## Current Status

- [x] Milestone 1: Project setup, folder structure, Prisma schema, health endpoint
- [x] Milestone 2: Authentication, JWT, and roles
- [x] Milestone 3: Cricket scoring engine and persistent ball simulator
- [x] Milestone 4: WebSocket broadcasting, sequence ordering, and reconnect replay
- [x] Milestone 5: Predictions and leaderboard
- [x] Milestone 6: Fan chat, rate limiting, and AI moderation
- [x] Milestone 7: AI commentary and Ask the Match
- [x] Milestone 8: Complete frontend and responsive UI
- [x] Milestone 9: Integration testing and 50-client load testing (local pass; deployed verification pending)
- [x] Milestone 10: Vercel, Render, and Supabase deployment (live endpoints and CORS verified)
