# Krikbuzz Live

Real-time cricket match centre built with **Next.js**, **Node.js + Express + Socket.IO**, **PostgreSQL (Supabase)**, **Prisma ORM**, and **Gemini / Groq AI**.

## Architecture

```text
Next.js Frontend (Vercel)
   │  REST API + Socket.IO (/ws?matchId=<id>&since=<seq>)
   ▼
Node.js + Express + Socket.IO Backend (Render)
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

- `backend/` — Express, TypeScript, Socket.IO, Prisma schema & migrations, Vitest tests
- `frontend/` — Next.js App Router, React, TypeScript, Tailwind CSS, Socket.IO Client (Milestone 8)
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

- **Database**: Supabase PostgreSQL (use Transaction pooler URL for `DATABASE_URL` with `?pgbouncer=true` and direct URL for `DIRECT_URL`)
- **Backend**: Render Web Service (configured in Milestone 10)
- **Frontend**: Vercel (configured in Milestone 10)

## Current Status

- [x] Milestone 1: Project setup, folder structure, Prisma schema, health endpoint
- [x] Milestone 2: Authentication, JWT, and roles
- [x] Milestone 3: Cricket scoring engine and persistent ball simulator
- [x] Milestone 4: Socket.IO broadcasting, sequence ordering, and reconnect replay
- [ ] Milestone 5: Predictions and leaderboard
- [ ] Milestone 6: Fan chat, rate limiting, and AI moderation
- [ ] Milestone 7: AI commentary and Ask the Match
- [ ] Milestone 8: Complete frontend and responsive UI
- [ ] Milestone 9: Integration testing and 50-client load testing
- [ ] Milestone 10: Vercel, Render, and Supabase deployment
