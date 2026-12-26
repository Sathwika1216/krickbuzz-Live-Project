import crypto from 'node:crypto';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../src/middleware/errorHandler';
import { MatchService } from '../src/modules/matches/matches.service';
import {
  BallDraft,
  BallPersistedListener,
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

  setLastSeq(matchId: string, lastSeq: number): void {
    const match = this.matches.get(matchId);
    if (match) this.matches.set(matchId, { ...match, lastSeq });
  }

  seedBall(ball: BallRecord): void {
    this.balls.set(ball.matchId, [...(this.balls.get(ball.matchId) ?? []), ball]);
  }

  removeBall(matchId: string, seq: number): BallRecord | undefined {
    const current = this.balls.get(matchId) ?? [];
    const removed = current.find((ball) => ball.seq === seq);
    this.balls.set(matchId, current.filter((ball) => ball.seq !== seq));
    return removed;
  }

  async listMatches(): Promise<MatchRecord[]> {
    return Array.from(this.matches.values()).map((match) => ({ ...match }));
  }

  async findMatchById(id: string): Promise<MatchRecord | null> {
    const found = this.matches.get(id);
    return found ? { ...found } : null;
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallRecord[]> {
    if (this.getBallsSinceDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.getBallsSinceDelayMs));
    }
    return (this.balls.get(matchId) ?? [])
      .filter((ball) => ball.seq > sinceSeq)
      .sort((left, right) => left.seq - right.seq);
  }

  async getCycleBalls(matchId: string, cycleNumber: number): Promise<BallRecord[]> {
    return (this.balls.get(matchId) ?? [])
      .filter((ball) => ball.cycleNumber === cycleNumber)
      .sort((left, right) => left.seq - right.seq);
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
      if (!match) throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');

      const lockedMatch: MatchRecord = {
        ...match,
        lastSeq: match.lastSeq + 1,
        updatedAt: new Date(),
      };
      const allBalls = this.balls.get(matchId) ?? [];
      const currentCycleBalls = allBalls
        .filter((ball) => ball.cycleNumber === lockedMatch.cycleNumber)
        .sort((left, right) => left.seq - right.seq);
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

class ControlledMatchService extends MatchService {
  private readonly realtimeListeners = new Set<BallPersistedListener>();

  override onBallPersisted(listener: BallPersistedListener): () => void {
    this.realtimeListeners.add(listener);
    return () => this.realtimeListeners.delete(listener);
  }

  async persistOnly(): Promise<PersistedBallResult> {
    return super.recordSimulatedDelivery('demo', SINGLE_OUTCOME);
  }

  async persistAndPublish(): Promise<PersistedBallResult> {
    const result = await this.persistOnly();
    await this.publish(result);
    return result;
  }

  async publish(result: PersistedBallResult): Promise<void> {
    for (const listener of this.realtimeListeners) await listener(result);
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

function createUrl(baseUrl: string, matchId: string, since: string | number): URL {
  const url = new URL(WS_PATH, baseUrl);
  url.protocol = 'ws:';
  url.searchParams.set('matchId', matchId);
  url.searchParams.set('since', String(since));
  return url;
}

function connectClient(
  baseUrl: string,
  matchId: string,
  since: string | number,
  onBall?: (message: BallBroadcastMessage) => void
): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(createUrl(baseUrl, matchId, since));
    if (onBall) {
      socket.on('message', (data, isBinary) => {
        if (isBinary) return;
        const message = JSON.parse(data.toString()) as BallBroadcastMessage;
        if (message.type === 'ball') onBall(message);
      });
    }
    socket.once('open', () => resolve(socket));
    socket.once('unexpected-response', (_request, response) => {
      response.resume();
      reject(new Error(`WebSocket handshake failed with HTTP ${response.statusCode}`));
    });
    socket.once('error', (error) => reject(error));
  });
}

function waitForCount(received: number[], expected: number, timeoutMs = 4000): Promise<void> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (received.length >= expected) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - startedAt > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for ${expected} balls (received ${received.length})`));
      }
    }, 10);
  });
}

describe('Native WebSocket realtime hub', () => {
  let matchRepo: InMemoryMatchRepository;
  let matchService: ControlledMatchService;
  let server: http.Server;
  let hub: RealtimeHub;
  let baseUrl: string;
  const openSockets: WebSocket[] = [];

  const track = (socket: WebSocket) => {
    openSockets.push(socket);
    return socket;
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
    matchService = new ControlledMatchService(matchRepo);
    server = http.createServer();
    hub = new RealtimeHub(server, matchService);

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    for (const socket of openSockets.splice(0)) socket.terminate();
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('rejects invalid query parameters and unknown matches during the HTTP upgrade', async () => {
    await expect(connectClient(baseUrl, '', 0)).rejects.toThrow('HTTP 400');
    await expect(connectClient(baseUrl, 'demo', '-5')).rejects.toThrow('HTTP 400');
    await expect(connectClient(baseUrl, 'unknown-match', 0)).rejects.toThrow('HTTP 404');

    const url = new URL(WS_PATH, baseUrl);
    url.protocol = 'ws:';
    url.searchParams.set('matchId', 'demo');
    await expect(
      new Promise<WebSocket>((_resolve, reject) => {
        const socket = new WebSocket(url);
        socket.once('unexpected-response', (_request, response) => {
          response.resume();
          reject(new Error(`HTTP ${response.statusCode}`));
        });
        socket.once('error', reject);
      })
    ).rejects.toThrow('HTTP 400');
  });

  it('broadcasts plain JSON ball messages with the required type and increasing sequence', async () => {
    const messages: BallBroadcastMessage[] = [];
    const receivedSeqs: number[] = [];
    track(await connectClient(baseUrl, 'demo', 0, (message) => {
      messages.push(message);
      receivedSeqs.push(message.seq);
    }));

    await matchService.persistAndPublish();
    await matchService.persistAndPublish();
    await waitForCount(receivedSeqs, 2);

    expect(receivedSeqs).toEqual([1, 2]);
    expect(messages[0]).toMatchObject({ type: 'ball', seq: 1, matchId: 'demo' });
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

  it('replays missed balls before buffering live balls during a slow database replay', async () => {
    for (let i = 0; i < 5; i += 1) await matchService.persistAndPublish();
    matchRepo.getBallsSinceDelayMs = 100;

    const receivedSeqs: number[] = [];
    track(await connectClient(baseUrl, 'demo', 2, (message) => receivedSeqs.push(message.seq)));

    await new Promise((resolve) => setTimeout(resolve, 20));
    for (let i = 0; i < 3; i += 1) await matchService.persistAndPublish();
    await waitForCount(receivedSeqs, 6);

    await matchService.persistAndPublish();
    await waitForCount(receivedSeqs, 7);
    expect(receivedSeqs).toEqual([3, 4, 5, 6, 7, 8, 9]);
  });

  it('clamps a reconnect cursor beyond the current sequence so future balls remain live', async () => {
    await matchService.persistAndPublish();
    const receivedSeqs: number[] = [];
    track(await connectClient(baseUrl, 'demo', 999, (message) => receivedSeqs.push(message.seq)));

    await matchService.persistAndPublish();
    await waitForCount(receivedSeqs, 1);
    expect(receivedSeqs).toEqual([2]);
  });

  it('fetches missing persisted balls from the database before delivering a later sequence', async () => {
    const receivedSeqs: number[] = [];
    track(await connectClient(baseUrl, 'demo', 0, (message) => receivedSeqs.push(message.seq)));

    const first = await matchService.persistOnly();
    const second = await matchService.persistOnly();
    const third = await matchService.persistOnly();
    await matchService.publish(third);
    await waitForCount(receivedSeqs, 3);

    expect(receivedSeqs).toEqual([1, 2, 3]);
    await matchService.publish(first);
    await matchService.publish(second);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(receivedSeqs).toEqual([1, 2, 3]);
  });

  it('does not send a later event when its sequence gap is not yet present in the database', async () => {
    const receivedSeqs: number[] = [];
    track(await connectClient(baseUrl, 'demo', 0, (message) => receivedSeqs.push(message.seq)));

    matchRepo.setLastSeq('demo', 1);
    const second = await matchService.persistOnly();
    await matchService.publish(second);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(receivedSeqs).toEqual([]);

    const firstBall: BallRecord = { ...second.ball, id: 'late-ball-1', seq: 1 };
    matchRepo.seedBall(firstBall);
    await matchService.publish({ ...second, ball: firstBall });
    await waitForCount(receivedSeqs, 2);
    expect(receivedSeqs).toEqual([1, 2]);
  });

  it('does not skip a missing sequence during replay and resumes when the database row is available', async () => {
    const first = await matchService.persistOnly();
    await matchService.persistOnly();
    const removedBall = matchRepo.removeBall('demo', first.ball.seq);
    expect(removedBall).toBeDefined();

    const receivedSeqs: number[] = [];
    track(await connectClient(baseUrl, 'demo', 0, (message) => receivedSeqs.push(message.seq)));
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(receivedSeqs).toEqual([]);

    matchRepo.seedBall(first.ball);
    await waitForCount(receivedSeqs, 2);
    expect(receivedSeqs).toEqual([1, 2]);
  });

  it('supports 50 raw WebSocket clients and exact reconnect replay', async () => {
    const clientCount = 50;
    const receivedByClient: number[][] = Array.from({ length: clientCount }, () => []);
    const sockets: WebSocket[] = [];
    const clients = await Promise.all(
      Array.from({ length: clientCount }, async (_, index) => {
        const socket = track(await connectClient(baseUrl, 'demo', 0, (message) => {
          receivedByClient[index].push(message.seq);
        }));
        sockets[index] = socket;
        return socket;
      })
    );

    expect(hub.getViewerCount('demo')).toBe(clientCount);
    for (let i = 0; i < 10; i += 1) await matchService.persistAndPublish();
    await Promise.all(receivedByClient.map((sequences) => waitForCount(sequences, 10)));

    const reconnectingIndices = Array.from({ length: 15 }, (_, index) => index * 3);
    for (const index of reconnectingIndices) {
      sockets[index].close();
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
    for (let i = 0; i < 5; i += 1) await matchService.persistAndPublish();

    for (const index of reconnectingIndices) {
      const lastSeq = receivedByClient[index].at(-1) ?? 0;
      sockets[index] = track(await connectClient(baseUrl, 'demo', lastSeq, (message) => {
        receivedByClient[index].push(message.seq);
      }));
    }

    for (let i = 0; i < 3; i += 1) await matchService.persistAndPublish();
    const expected = Array.from({ length: 18 }, (_, index) => index + 1);
    await Promise.all(receivedByClient.map((sequences) => waitForCount(sequences, 18)));
    expect(receivedByClient.every((sequences) => JSON.stringify(sequences) === JSON.stringify(expected))).toBe(true);
    expect(clients).toHaveLength(clientCount);
  });
});
