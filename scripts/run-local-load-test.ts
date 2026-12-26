/**
 * Executes the 50-client raw-WebSocket load test against a locally booted
 * Express + RealtimeHub server using an in-memory transactional repository.
 *
 * Note: For deployed Render + Supabase verification, run scripts/load-test.ts
 * directly with LOAD_TEST_URL=https://<your-backend-url>.
 */

import crypto from 'crypto';
import http from 'http';
import { AddressInfo } from 'net';
import { createApp } from '../backend/src/app';
import { MatchService } from '../backend/src/modules/matches/matches.service';
import {
  BallDraft,
  BallRecord,
  MatchRecord,
  MatchRepository,
  PersistedBallResult,
} from '../backend/src/modules/matches/matches.types';
import { RealtimeHub } from '../backend/src/modules/realtime/realtime.hub';
import { generateOutcome } from '../backend/src/modules/simulator/outcomes';
import { runLoadTest } from './load-test';

class LoadTestMatchRepo implements MatchRepository {
  private match: MatchRecord = {
    id: 'demo',
    name: 'Krikbuzz Live Demo T20',
    homeTeam: 'India',
    awayTeam: 'Australia',
    status: 'live',
    currentInnings: 1,
    oversPerInnings: 20,
    lastSeq: 100,
    cycleNumber: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  private balls: BallRecord[] = [];
  private lock: Promise<void> = Promise.resolve();

  async listMatches() {
    return [this.match];
  }
  async findMatchById(id: string) {
    return id === 'demo' ? this.match : null;
  }
  async getBallsSince(matchId: string, sinceSeq: number) {
    if (matchId !== 'demo') return [];
    return this.balls.filter((b) => b.seq > sinceSeq).sort((a, b) => a.seq - b.seq);
  }
  async getCycleBalls(matchId: string, cycleNumber: number) {
    if (matchId !== 'demo') return [];
    return this.balls.filter((b) => b.cycleNumber === cycleNumber).sort((a, b) => a.seq - b.seq);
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
    if (matchId !== 'demo') throw new Error('Match not found');
    const prev = this.lock;
    let release!: () => void;
    this.lock = prev.then(() => new Promise<void>((r) => (release = r)));
    await prev;
    try {
      const locked: MatchRecord = { ...this.match, lastSeq: this.match.lastSeq + 1, updatedAt: new Date() };
      const cycle = this.balls.filter((b) => b.cycleNumber === locked.cycleNumber);
      const dec = buildDraft(locked, cycle);
      const ball: BallRecord = {
        id: crypto.randomUUID(),
        matchId,
        seq: locked.lastSeq,
        ...dec.draft,
        createdAt: new Date(),
      };
      this.balls.push(ball);
      this.match = {
        ...locked,
        status: dec.nextStatus,
        currentInnings: dec.nextCurrentInnings,
        cycleNumber: dec.nextCycleNumber,
      };
      return {
        ball,
        match: this.match,
        overCompleted: dec.overCompleted,
        inningsCompleted: dec.inningsCompleted,
        cycleStarted: dec.cycleStarted,
      };
    } finally {
      release();
    }
  }
}

async function main() {
  const matchService = new MatchService(new LoadTestMatchRepo());
  const app = createApp({ matchService });
  const server = http.createServer(app);
  const hub = new RealtimeHub(server, matchService);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${port}`;

  try {
    const report = await runLoadTest({
      url,
      matchId: 'demo',
      clients: 50,
      reconnectCount: 15,
      expectedLiveBalls: 12,
      offlineBalls: 6,
      postReconnectBalls: 6,
      timeoutMs: 15_000,
      emitStepFn: async () => {
        await matchService.recordSimulatedDelivery('demo', generateOutcome(), { loopForever: true });
      },
    });
    console.log('\n=== 50-Client Local Load Test Report ===');
    console.log(JSON.stringify(report, null, 2));
    if (!report.passed) {
      process.exitCode = 1;
    }
  } finally {
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
