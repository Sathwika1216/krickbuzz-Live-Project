import crypto from 'crypto';
import http from 'http';
import { AddressInfo } from 'net';
import { io as createClient, Socket as ClientSocket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../src/middleware/errorHandler';
import { MatchService } from '../src/modules/matches/matches.service';
import {
  BallDraft,
  BallRecord,
  MatchRecord,
  MatchRepository,
  PersistedBallResult,
} from '../src/modules/matches/matches.types';
import { RealtimeHub, WS_PATH } from '../src/modules/realtime/realtime.hub';
import { BallBroadcastMessage } from '../src/modules/realtime/realtime.types';

class InMemoryMatchRepository implements MatchRepository {
  private readonly matches = new Map<string, MatchRecord>();
  private readonly balls = new Map<string, BallRecord[]>();
  private locks = new Map<string, Promise<void>>();
  public getBallsSinceDelayMs = 0;

  seedMatch(match: MatchRecord) {
    this.matches.set(match.id, { ...match });
    this.balls.set(match.id, []);
  }

  async listMatches(): Promise<MatchRecord[]> {
    return Array.from(this.matches.values()).map((m) => ({ ...m }));
  }

  async findMatchById(id: string): Promise<MatchRecord | null> {
    const found = this.matches.get(id);
    return found ? { ...found } : null;
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallRecord[]> {
    if (this.getBallsSinceDelayMs > 0) {
      await new Promise((r) => setTimeout(r, this.getBallsSinceDelayMs));
    }
    return (this.balls.get(matchId) ?? [])
      .filter((b) => b.seq > sinceSeq)
      .sort((a, b) => a.seq - b.seq);
  }

  async getCycleBalls(matchId: string, cycleNumber: number): Promise<BallRecord[]> {
    return (this.balls.get(matchId) ?? [])
      .filter((b) => b.cycleNumber === cycleNumber)
      .sort((a, b) => a.seq - b.seq);
  }

  async appendBallAtomic(
    matchId: string,
    buildDraft: (match: MatchRecord, currentCycleBalls: BallRecord[]) => {
      draft: BallDraft;
      nextStatus: MatchRecord['status'];
      nextCurrentInnings: number;
      nextCycleNumber: number;
      overCompleted: boolean;
      inningsCompleted: boolean;
      cycleStarted: boolean;
    }
  ): Promise<PersistedBallResult> {
    const previousLock = this.locks.get(matchId) ?? Promise.resolve();
    let release!: () => void;
    const nextLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.locks.set(matchId, previousLock.then(() => nextLock));

    await previousLock;
    try {
      const match = this.matches.get(matchId);
      if (!match) {
        throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
      }
      const lockedMatch: MatchRecord = {
        ...match,
        lastSeq: match.lastSeq + 1,
        updatedAt: new Date(),
      };
      const allBalls = this.balls.get(matchId) ?? [];
      const currentCycleBalls = allBalls
        .filter((b) => b.cycleNumber === lockedMatch.cycleNumber)
        .sort((a, b) => a.seq - b.seq);
      const decision = buildDraft(lockedMatch, currentCycleBalls);
      const persistedBall: BallRecord = {
        id: crypto.randomUUID(),
        matchId,
        seq: lockedMatch.lastSeq,
        ...decision.draft,
        createdAt: new Date(),
      };
      const updatedMatch: MatchRecord = {
        ...lockedMatch,
        status: decision.nextStatus,
        currentInnings: decision.nextCurrentInnings,
        cycleNumber: decision.nextCycleNumber,
      };
      this.balls.set(matchId, [...allBalls, persistedBall]);
      this.matches.set(matchId, updatedMatch);

      return {
        ball: persistedBall,
        match: updatedMatch,
        overCompleted: decision.overCompleted,
        inningsCompleted: decision.inningsCompleted,
        cycleStarted: decision.cycleStarted,
      };
    } finally {
      release();
    }
  }
}

const SINGLE_OUTCOME = {
  runs: 1,
  batsmanRuns: 1,
  extras: 0,
  extraType: null,
  isLegal: true,
  isWicket: false,
  wicketType: null,
};

function connectClient(
  baseUrl: string,
  matchId: string,
  since: number,
  onBall?: (msg: BallBroadcastMessage) => void
): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const socket = createClient(baseUrl, {
      path: WS_PATH,
      query: { matchId, since: String(since) },
      transports: ['websocket'],
      reconnection: false,
      timeout: 5000,
    });
    if (onBall) {
      socket.on('ball', onBall);
    }
    const onConnect = () => {
      socket.off('connect_error', onError);
      resolve(socket);
    };
    const onError = (err: Error) => {
      socket.off('connect', onConnect);
      socket.close();
      reject(err);
    };
    socket.once('connect', onConnect);
    socket.once('connect_error', onError);
  });
}

function waitForSeq(received: number[], targetCount: number, timeoutMs = 4000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (received.length >= targetCount) {
        clearInterval(timer);
        resolve();
        return;
      }
      if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for ${targetCount} balls (got ${received.length})`));
      }
    }, 10);
  });
}

describe('Real-Time Socket.IO Hub (M3)', () => {
  let matchRepo: InMemoryMatchRepository;
  let matchService: MatchService;
  let server: http.Server;
  let hub: RealtimeHub;
  let baseUrl: string;
  const openSockets: ClientSocket[] = [];

  const track = (s: ClientSocket) => {
    openSockets.push(s);
    return s;
  };

  beforeEach(async () => {
    matchRepo = new InMemoryMatchRepository();
    matchRepo.seedMatch({
      id: 'demo',
      name: 'Krikbuzz Live Demo T20',
      homeTeam: 'India',
      awayTeam: 'Australia',
      status: 'live',
      currentInnings: 1,
      oversPerInnings: 20,
      lastSeq: 0,
      cycleNumber: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    matchService = new MatchService(matchRepo);
    server = http.createServer();
    hub = new RealtimeHub(server, matchService, { gapFlushMs: 120 });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    while (openSockets.length > 0) {
      const s = openSockets.pop()!;
      if (s.connected) s.disconnect();
      s.close();
    }
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('validates matchId and since query parameters during handshake', async () => {
    await expect(connectClient(baseUrl, '', 0)).rejects.toThrow(/matchId/i);
    await expect(connectClient(baseUrl, 'unknown-match', 0)).rejects.toThrow(/not found/i);

    await expect(
      new Promise((resolve, reject) => {
        const s = createClient(baseUrl, {
          path: WS_PATH,
          query: { matchId: 'demo', since: '-5' },
          transports: ['websocket'],
          reconnection: false,
        });
        s.once('connect', () => {
          s.close();
          resolve(true);
        });
        s.once('connect_error', (err) => {
          s.close();
          reject(err);
        });
      })
    ).rejects.toThrow(/since/i);
  });

  it('broadcasts exact { type: "ball", seq, matchId, data } contract', async () => {
    const messages: BallBroadcastMessage[] = [];
    const receivedSeqs: number[] = [];
    track(
      await connectClient(baseUrl, 'demo', 0, (msg) => {
        messages.push(msg);
        receivedSeqs.push(msg.seq);
      })
    );

    await new Promise((r) => setTimeout(r, 30));
    await matchService.recordSimulatedDelivery('demo', SINGLE_OUTCOME);
    await waitForSeq(receivedSeqs, 1);

    expect(messages[0]).toMatchObject({
      type: 'ball',
      seq: 1,
      matchId: 'demo',
    });
    expect(messages[0].data).toMatchObject({
      matchId: 'demo',
      seq: 1,
      innings: 1,
      overNumber: 1,
      ballNumber: 1,
      overDisplay: '0.1',
      runs: 1,
      isLegal: true,
    });
  });

  it('synchronizes replay and live deliveries with zero gaps and zero duplicates during slow DB replay', async () => {
    // Seed balls 1..5 before client connects
    for (let i = 0; i < 5; i += 1) {
      await matchService.recordSimulatedDelivery('demo', SINGLE_OUTCOME);
    }

    // Slow down DB replay query to widen the race window dramatically
    matchRepo.getBallsSinceDelayMs = 100;

    const socket = track(
      createClient(baseUrl, {
        path: WS_PATH,
        query: { matchId: 'demo', since: '2' },
        transports: ['websocket'],
        reconnection: false,
      })
    );

    const receivedSeqs: number[] = [];
    socket.on('ball', (msg: BallBroadcastMessage) => receivedSeqs.push(msg.seq));

    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });

    // While the 100ms DB replay query is still in flight, emit balls 6, 7, 8 live!
    await new Promise((r) => setTimeout(r, 20));
    await matchService.recordSimulatedDelivery('demo', SINGLE_OUTCOME); // 6
    await matchService.recordSimulatedDelivery('demo', SINGLE_OUTCOME); // 7
    await matchService.recordSimulatedDelivery('demo', SINGLE_OUTCOME); // 8

    await waitForSeq(receivedSeqs, 6); // expected 3,4,5,6,7,8

    // Emit one more live ball after transition to live room
    await matchService.recordSimulatedDelivery('demo', SINGLE_OUTCOME); // 9
    await waitForSeq(receivedSeqs, 7);

    expect(receivedSeqs).toEqual([3, 4, 5, 6, 7, 8, 9]);
  });

  it('reorders out-of-order concurrent deliveries strictly in ascending seq order', async () => {
    const socket = track(await connectClient(baseUrl, 'demo', 0));
    const receivedSeqs: number[] = [];
    socket.on('ball', (msg: BallBroadcastMessage) => receivedSeqs.push(msg.seq));

    await new Promise((r) => setTimeout(r, 30));

    const makeMsg = (seq: number): BallBroadcastMessage => ({
      type: 'ball',
      seq,
      matchId: 'demo',
      data: {
        id: `b-${seq}`,
        matchId: 'demo',
        seq,
        cycleNumber: 1,
        innings: 1,
        overNumber: 1,
        ballNumber: seq,
        overDisplay: `0.${seq}`,
        batter: 'Rohit Sharma',
        bowler: 'Mitchell Starc',
        runs: 1,
        batsmanRuns: 1,
        extras: 0,
        extraType: null,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        createdAt: new Date().toISOString(),
        emittedAt: new Date().toISOString(),
      },
    });

    hub.publishBallMessage(makeMsg(1));
    hub.publishBallMessage(makeMsg(3)); // out of order
    hub.publishBallMessage(makeMsg(4)); // out of order
    hub.publishBallMessage(makeMsg(2)); // fills gap -> drains 2, 3, 4 in order
    hub.publishBallMessage(makeMsg(2)); // duplicate -> ignored

    await waitForSeq(receivedSeqs, 4);
    expect(receivedSeqs).toEqual([1, 2, 3, 4]);
  });

  it('handles 50 simultaneous clients with under-1s latency, zero gaps, zero duplicates, and reconnect replay', async () => {
    const CLIENT_COUNT = 50;
    const receivedByClient: number[][] = Array.from({ length: CLIENT_COUNT }, () => []);
    const latenciesMs: number[] = [];
    const clients: ClientSocket[] = [];

    for (let i = 0; i < CLIENT_COUNT; i += 1) {
      const idx = i;
      const s = track(
        await connectClient(baseUrl, 'demo', 0, (msg) => {
          const latency = Date.now() - Date.parse(msg.data.emittedAt);
          latenciesMs.push(latency);
          receivedByClient[idx].push(msg.seq);
        })
      );
      clients.push(s);
    }

    // Give replay transitions a tick to join live rooms
    await new Promise((r) => setTimeout(r, 50));
    expect(hub.getViewerCount('demo')).toBe(CLIENT_COUNT);

    // Phase 1: Broadcast 10 live deliveries to all 50 clients
    for (let i = 0; i < 10; i += 1) {
      await matchService.recordSimulatedDelivery('demo', SINGLE_OUTCOME);
    }

    await Promise.all(receivedByClient.map((seqs) => waitForSeq(seqs, 10)));

    // Phase 2: Disconnect 15 clients, emit balls 11..15, reconnect those 15 with since=10, emit 16..18
    const reconnectingIndices = Array.from({ length: 15 }, (_, i) => i * 3);
    for (const idx of reconnectingIndices) {
      clients[idx].disconnect();
      clients[idx].close();
    }
    await new Promise((r) => setTimeout(r, 30));

    for (let i = 0; i < 5; i += 1) {
      await matchService.recordSimulatedDelivery('demo', SINGLE_OUTCOME);
    }

    for (const idx of reconnectingIndices) {
      const lastSeq = receivedByClient[idx][receivedByClient[idx].length - 1];
      expect(lastSeq).toBe(10);
      const reconnected = track(
        await connectClient(baseUrl, 'demo', lastSeq, (msg) => {
          receivedByClient[idx].push(msg.seq);
        })
      );
      clients[idx] = reconnected;
    }

    await new Promise((r) => setTimeout(r, 50));

    for (let i = 0; i < 3; i += 1) {
      await matchService.recordSimulatedDelivery('demo', SINGLE_OUTCOME);
    }

    const expectedAll = Array.from({ length: 18 }, (_, i) => i + 1);
    await Promise.all(receivedByClient.map((seqs) => waitForSeq(seqs, 18)));

    for (let i = 0; i < CLIENT_COUNT; i += 1) {
      expect(receivedByClient[i]).toEqual(expectedAll);
    }

    const maxLatency = Math.max(...latenciesMs);
    expect(maxLatency).toBeLessThan(1000);
  });
});
