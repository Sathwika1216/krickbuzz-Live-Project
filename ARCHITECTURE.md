# Krikbuzz Live Architecture

## Runtime components

- `frontend/` is a Next.js App Router application. It calls the Render API over REST and
  connects with the browser's native WebSocket implementation.
- `backend/` is a single Node.js/Express process. It owns HTTP routes, the `/ws` endpoint,
  scoring, simulation, predictions, chat, and AI integration.
- Supabase PostgreSQL is the durable source of truth. Prisma migrations define the schema;
  the Render start script deploys migrations before starting the backend.
- `scripts/` contains a raw-WebSocket load harness. It can target a local or deployed API.

## Persistence and concurrency

Every delivery is inserted with its sequence allocation in a PostgreSQL transaction. The
match row serializes inserts and provides a monotonically increasing `seq` per match.
Scoring is recomputed from persisted deliveries; it is not authoritative in process memory.

Prediction submission locks that same Match row with `SELECT ... FOR UPDATE`, checks the
next innings/over, and inserts the prediction in a transaction. A unique database constraint
prevents a fan from submitting twice for the same match cycle, innings, and over.

Chat messages are persisted before broadcast. The chat limit (5 messages per 10 seconds per
user) and Ask the Match limit (10 requests per minute per client IP) are in-memory sliding
windows. They survive reconnects within one process, but are not shared between instances
and reset when the process restarts.

## Realtime delivery

Clients connect to `/ws?matchId=<id>&since=<seq>`. The server registers the client for live
delivery while it replays database rows with `seq > since`, buffering concurrent events
until replay is complete. A client advances only through contiguous sequence numbers and
uses `GET /api/matches/:id/balls?since=<seq>` to recover any gap it observes.

WebSocket fan-out and simulator leadership are process-local. A single backend instance is
therefore the supported deployment topology today; multiple instances can split connected
clients and do not share broadcasts or simulator state.

## AI boundaries and failure behavior

- Commentary receives only the persisted delivery fields needed to describe one ball. It
  runs asynchronously after the score is committed and broadcast.
- Ask the Match computes common statistics directly from persisted match data. Open-ended
  match questions receive a JSON context built from the match, scorecard, and recent overs.
  Answers with numeric values absent from that context are refused.
- Chat moderation sends the message text to the configured provider when enabled. The
  deterministic fallback runs first and is used if the provider is unavailable.
- Provider calls retry transient HTTP/network failures, honor `Retry-After`, and log status.
  Commentary falls back immediately when generation still fails, retries asynchronously,
  and backfills missing or fallback commentary for the latest 100 deliveries per match at
  process startup.
- AI request metadata is written to backend stdout. Prompts, chat content, API keys, and
  generated text are not included in those usage records. See [AI_USAGE.md](./AI_USAGE.md).

## Deployment and operations

The Render Blueprint is `render.yaml`; the frontend project root on Vercel is `frontend/`.
`DATABASE_URL` is the runtime PostgreSQL connection and `DIRECT_URL` is used by Prisma
migrations. Provider API keys are backend-only. The demo match is seeded separately from
account creation and is marked as a simulation in the UI.

Automated authentication tests create temporary in-memory users. Published local demo
accounts are created only by `npm run db:seed-test-accounts` and are documented in the
README. That command is not part of deployment. Create any other admin with
`db:create-admin` and a password supplied through the environment.

The three assignment walkthrough questions are answered from this design in
[WALKTHROUGH.md](./WALKTHROUGH.md).

## Scale and trade-offs

The local raw-WebSocket harness was run with 50 clients and 15 reconnecting clients. The
latest run received all sequences without duplicates or reordering and measured 81 ms p95
delivery latency. This is local evidence only, not a production or capacity guarantee.

- **50 concurrent fans:** a single process passed the local load harness; a fresh deployed
  run is still required to claim production behavior.
- **1,000 concurrent fans:** unverified. Socket memory, database polling/replay, and a single
  process's broadcast loop are likely to become bottlenecks before horizontal scaling.
- **100,000 concurrent fans:** unsupported and untested. A single Render process and
  process-local fan-out/rate limits are not a viable capacity claim.

Scaling requires measured capacity work, a shared pub/sub layer, simulator leader election,
shared rate limits, connection/load balancing strategy, and repeated two-instance tests.
Those are not represented as implemented by the current architecture.

## Verification commands

From `backend/`:

```bash
npm run typecheck
npm test
npm run build
npm run test:load:local
```

From `frontend/`:

```bash
npm run typecheck
npm test
npm run build
```

The deployed load harness is destructive only to the extent that it requires new simulator
deliveries; run it against production only with explicit approval and a disposable/test match.
<img width="1536" height="1024" alt="image" src="https://github.com/user-attachments/assets/ee3dfbfb-1bc9-41f2-8c8e-67ecbf53b10c" />

