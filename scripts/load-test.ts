/**
 * Krikbuzz Live — 50+ Client raw WebSocket Load Test
 *
 * Usage:
 *   cd backend
 *   LOAD_TEST_URL=http://localhost:4000 CLIENTS=50 MATCH_ID=demo LIVE_BALLS=10 \
 *     npm run test:load:deployed
 *
 * Against deployed Render backend:
 *   LOAD_TEST_URL=https://your-krikbuzz-backend.onrender.com CLIENTS=50 MATCH_ID=demo \
 *     npm run test:load:deployed
 */

import WebSocket from '../backend/node_modules/ws';

interface BallEvent {
  type: 'ball';
  seq: number;
  matchId: string;
  data: {
    emittedAt?: string;
    createdAt?: string;
  };
}

export interface LoadTestConfig {
  url: string;
  matchId: string;
  clients: number;
  reconnectCount: number;
  expectedLiveBalls: number;
  offlineBalls: number;
  postReconnectBalls: number;
  timeoutMs: number;
  emitStepFn?: () => Promise<void>;
}

export interface LoadTestReport {
  url: string;
  matchId: string;
  clients: number;
  sequenceStart: number;
  sequenceEnd: number;
  connectedCount: number;
  reconnectedCount: number;
  minReceived: number;
  avgReceived: number;
  maxReceived: number;
  missingSequencesTotal: number;
  duplicateSequencesTotal: number;
  outOfOrderTotal: number;
  latencySamples: number;
  latencyMinMs: number;
  latencyAvgMs: number;
  latencyP95Ms: number;
  latencyMaxMs: number;
  passed: boolean;
}

async function getLastSequence(url: string, matchId: string): Promise<number> {
  const response = await fetch(new URL('/api/matches', url));
  if (!response.ok) {
    throw new Error(`Could not read matches: HTTP ${response.status}`);
  }

  const body: unknown = await response.json();
  if (!body || typeof body !== 'object' || !('matches' in body) || !Array.isArray(body.matches)) {
    throw new Error('GET /api/matches returned an invalid response');
  }

  const match = body.matches.find(
    (item): item is { id: string; lastSeq: number } =>
      Boolean(item) &&
      typeof item === 'object' &&
      'id' in item &&
      item.id === matchId &&
      'lastSeq' in item &&
      typeof item.lastSeq === 'number'
  );
  if (!match || !Number.isSafeInteger(match.lastSeq) || match.lastSeq < 0) {
    throw new Error(`Match '${matchId}' was not found or has an invalid sequence`);
  }
  return match.lastSeq;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

function openSocket(
  url: string,
  matchId: string,
  since: number,
  onBall: (msg: BallEvent) => void
): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socketUrl = new URL('/ws', url);
    if (socketUrl.protocol === 'https:') socketUrl.protocol = 'wss:';
    else if (socketUrl.protocol === 'http:') socketUrl.protocol = 'ws:';
    socketUrl.searchParams.set('matchId', matchId);
    socketUrl.searchParams.set('since', String(since));

    const socket = new WebSocket(socketUrl);
    socket.on('message', (data, isBinary) => {
      if (isBinary) throw new Error('Realtime server sent a binary frame instead of JSON text');
      const parsed: unknown = JSON.parse(data.toString());
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !('type' in parsed) ||
        parsed.type !== 'ball' ||
        !('matchId' in parsed) ||
        parsed.matchId !== matchId ||
        !('seq' in parsed) ||
        typeof parsed.seq !== 'number' ||
        !('data' in parsed)
      ) {
        throw new Error('Realtime server sent an invalid ball event');
      }
      onBall(parsed as BallEvent);
    });
    socket.once('open', () => resolve(socket));
    socket.once('unexpected-response', (_request, response) => {
      response.resume();
      reject(new Error(`WebSocket handshake failed with HTTP ${response.statusCode}`));
    });
    socket.once('error', reject);
  });
}

async function waitForCounts(
  getCounts: () => number[],
  targets: number[],
  timeoutMs: number
): Promise<void> {
  const start = Date.now();
  while (true) {
    const counts = getCounts();
    if (counts.length === targets.length && counts.every((count, idx) => count >= targets[idx])) {
      return;
    }
    if (Date.now() - start > timeoutMs) {
      throw new Error(
        `Timed out waiting for deliveries (counts=${counts.join(',')}, targets=${targets.join(',')})`
      );
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

export async function runLoadTest(config: LoadTestConfig): Promise<LoadTestReport> {
  if (!Number.isInteger(config.clients) || config.clients < 50) {
    throw new Error('Load test requires at least 50 clients');
  }
  if (
    !Number.isInteger(config.reconnectCount) ||
    config.reconnectCount < 1 ||
    config.reconnectCount >= config.clients
  ) {
    throw new Error('Reconnect count must be at least 1 and leave at least 1 client connected');
  }
  if (
    !Number.isInteger(config.expectedLiveBalls) ||
    config.expectedLiveBalls < 1 ||
    !Number.isInteger(config.offlineBalls) ||
    config.offlineBalls < 0 ||
    !Number.isInteger(config.postReconnectBalls) ||
    config.postReconnectBalls < 0 ||
    !Number.isFinite(config.timeoutMs) ||
    config.timeoutMs <= 0
  ) {
    throw new Error('Load test ball counts and timeout must be valid non-negative values');
  }

  const received: number[][] = Array.from({ length: config.clients }, () => []);
  const latencies: number[] = [];
  const sockets: WebSocket[] = [];
  const sequenceStart = await getLastSequence(config.url, config.matchId);

  const attachHandler = (idx: number) => (msg: BallEvent) => {
    if (msg.type !== 'ball' || msg.matchId !== config.matchId) return;
    if (msg.data?.emittedAt) {
      const delta = Date.now() - Date.parse(msg.data.emittedAt);
      if (Number.isFinite(delta) && delta >= 0) {
        latencies.push(delta);
      }
    }
    received[idx].push(msg.seq);
  };

  try {
    // Connect all clients simultaneously
    const connectPromises = Array.from({ length: config.clients }, (_, idx) =>
      openSocket(config.url, config.matchId, sequenceStart, attachHandler(idx))
    );
    const connectResults = await Promise.allSettled(connectPromises);
    const connected = connectResults.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : []
    );
    sockets.push(...connected);
    const connectFailures = connectResults.filter((result) => result.status === 'rejected');
    const firstConnectFailure = connectFailures.find((result) => result.status === 'rejected');
    if (firstConnectFailure?.status === 'rejected') {
      throw new Error(
        `${connectFailures.length} of ${config.clients} clients failed to connect: ${firstConnectFailure.reason}`
      );
    }
    const connectedCount = sockets.filter((socket) => socket.readyState === WebSocket.OPEN).length;

    if (config.emitStepFn) {
      for (let i = 0; i < config.expectedLiveBalls; i += 1) {
        await config.emitStepFn();
      }
    }

    await waitForCounts(
      () => received.map((r) => r.length),
      Array(config.clients).fill(config.expectedLiveBalls),
      config.timeoutMs
    );
    const phase1EndSeq = Math.min(...received.map((seqs) => seqs[seqs.length - 1]));

    // Disconnect subset for reconnect/replay verification
    const reconnectIndices = Array.from(
      { length: config.reconnectCount },
      (_, i) => i
    );
    const reconnectSet = new Set(reconnectIndices);
    const activeIndices = Array.from({ length: config.clients }, (_, i) => i).filter(
      (idx) => !reconnectSet.has(idx)
    );
    for (const idx of reconnectIndices) {
      sockets[idx].close();
    }

    if (config.emitStepFn) {
      for (let i = 0; i < config.offlineBalls; i += 1) {
        await config.emitStepFn();
      }
    }
    const offlineTargetSeq = phase1EndSeq + config.offlineBalls;
    await waitForCounts(
      () => activeIndices.map((idx) => received[idx].length),
      activeIndices.map(() => offlineTargetSeq - sequenceStart),
      config.timeoutMs
    );
    const offlineEndSeq = Math.min(
      ...activeIndices.map((idx) => received[idx][received[idx].length - 1] ?? sequenceStart)
    );

    // Reconnect subset passing each client's last received sequence number
    let reconnectedCount = 0;
    const reconnectResults = await Promise.allSettled(
      reconnectIndices.map(async (idx) => {
        const lastSeq = received[idx][received[idx].length - 1] ?? sequenceStart;
        const s = await openSocket(config.url, config.matchId, lastSeq, attachHandler(idx));
        sockets[idx] = s;
        sockets.push(s);
        if (s.readyState === WebSocket.OPEN) reconnectedCount += 1;
      })
    );
    const reconnectFailures = reconnectResults.filter((result) => result.status === 'rejected');
    const firstReconnectFailure = reconnectFailures.find((result) => result.status === 'rejected');
    if (firstReconnectFailure?.status === 'rejected') {
      throw new Error(
        `${reconnectFailures.length} of ${reconnectIndices.length} clients failed to reconnect: ${firstReconnectFailure.reason}`
      );
    }

    if (config.emitStepFn) {
      for (let i = 0; i < config.postReconnectBalls; i += 1) {
        await config.emitStepFn();
      }
    }

    const targetEndSeq = offlineEndSeq + config.postReconnectBalls;
    await waitForCounts(
      () => received.map((r) => r.length),
      Array(config.clients).fill(targetEndSeq - sequenceStart),
      config.timeoutMs
    );

    // Analyze gaps, duplicates, ordering, and latency across all clients
    const counts = received.map((r) => r.length);
    let missingTotal = 0;
    let duplicateTotal = 0;
    let outOfOrderTotal = 0;

    for (const seqList of received) {
      const seen = new Set<number>();
      let prev = -Infinity;
      for (const seq of seqList) {
        if (seen.has(seq)) duplicateTotal += 1;
        seen.add(seq);
        if (seq < prev) outOfOrderTotal += 1;
        prev = seq;
      }
      for (let exp = sequenceStart + 1; exp <= targetEndSeq; exp += 1) {
        if (!seen.has(exp)) missingTotal += 1;
      }
    }

    latencies.sort((a, b) => a - b);
    const latencyAvg =
      latencies.length > 0
        ? Number((latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(2))
        : 0;
    const latencyP95 = percentile(latencies, 95);
    const latencyMax = latencies.length > 0 ? latencies[latencies.length - 1] : 0;
    const latencyMin = latencies.length > 0 ? latencies[0] : 0;

    const passed =
      connectedCount === config.clients &&
      reconnectedCount === reconnectIndices.length &&
      missingTotal === 0 &&
      duplicateTotal === 0 &&
      outOfOrderTotal === 0 &&
      latencies.length > 0 &&
      latencyP95 < 1000;

    return {
      url: config.url,
      matchId: config.matchId,
      clients: config.clients,
      sequenceStart,
      sequenceEnd: targetEndSeq,
      connectedCount,
      reconnectedCount,
      minReceived: Math.min(...counts),
      avgReceived: Number((counts.reduce((a, b) => a + b, 0) / counts.length).toFixed(2)),
      maxReceived: Math.max(...counts),
      missingSequencesTotal: missingTotal,
      duplicateSequencesTotal: duplicateTotal,
      outOfOrderTotal,
      latencySamples: latencies.length,
      latencyMinMs: latencyMin,
      latencyAvgMs: latencyAvg,
      latencyP95Ms: latencyP95,
      latencyMaxMs: latencyMax,
      passed,
    };
  } finally {
    for (const s of sockets) {
      s.close();
    }
  }
}

// Standalone CLI execution (for targeting a running or deployed backend server)
if (require.main === module) {
  const url = process.env.LOAD_TEST_URL || 'http://localhost:4000';
  const matchId = process.env.MATCH_ID || 'demo';
  const clients = Number(process.env.CLIENTS || 50);
  const reconnectCount = Number(process.env.RECONNECT_COUNT || 15);
  const expectedLiveBalls = Number(process.env.LIVE_BALLS || 6);
  const offlineBalls = Number(process.env.OFFLINE_BALLS || 3);
  const postReconnectBalls = Number(process.env.POST_RECONNECT_BALLS || 3);
  const timeoutMs = Number(process.env.TIMEOUT_MS || 60_000);

  runLoadTest({
    url,
    matchId,
    clients,
    reconnectCount,
    expectedLiveBalls,
    offlineBalls,
    postReconnectBalls,
    timeoutMs,
  })
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
      process.exit(report.passed ? 0 : 1);
    })
    .catch((err) => {
      console.error('Load test failed:', err);
      process.exit(1);
    });
}
