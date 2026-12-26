# Operational Scripts

## Milestone 9 verification

Run from `backend/`:

```bash
npm run test:integration
npm run test:load:local
```

The integration test exercises the REST and native WebSocket contracts with isolated in-memory
repositories. The local load test starts an in-process server and connects 50 clients; it
checks delivery ordering, gaps, duplicates, latency, and reconnect replay.

To test a running or deployed backend, first ensure its `demo` simulator is active, then run
from `backend/`:

```bash
LOAD_TEST_URL=https://<backend-host> MATCH_ID=demo npm run test:load:deployed
```

The deployed test reads the current sequence from `GET /api/matches`, starts clients from
that sequence, and waits for new deliveries through live, disconnected, and reconnected
phases. It exits non-zero if clients fail to connect/reconnect, a sequence is missing or
duplicated, delivery ordering is broken, or the measured p95 latency is at least one second.
The deployed check has not been run unless its report is captured from the target service.
