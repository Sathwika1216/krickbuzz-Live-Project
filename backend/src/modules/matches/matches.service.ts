import { logger } from '../../config/logger';
import { AppError } from '../../middleware/errorHandler';
import {
  BALLS_PER_OVER,
  assertValidDelivery,
  computeBallPosition,
  computeMatchScoreboard,
  isInningsComplete,
} from '../scoring/scoring.engine';
import { resolveNextActors } from '../simulator/lineups';
import { SimulatedOutcome } from '../simulator/outcomes';
import {
  BallPersistedListener,
  BallRecord,
  MatchListItem,
  MatchRepository,
  PersistedBallResult,
} from './matches.types';

export const DEMO_MATCH_ID = 'demo';

export class MatchService {
  private readonly listeners = new Set<BallPersistedListener>();

  constructor(private readonly repository: MatchRepository) {}

  onBallPersisted(listener: BallPersistedListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async listMatches(): Promise<MatchListItem[]> {
    const matches = await this.repository.listMatches();
    return Promise.all(
      matches.map(async (match) => {
        const cycleBalls = await this.repository.getCycleBalls(match.id, match.cycleNumber);
        const scoreboard = computeMatchScoreboard(cycleBalls, match);
        return {
          id: match.id,
          name: match.name,
          homeTeam: match.homeTeam,
          awayTeam: match.awayTeam,
          status: match.status,
          currentInnings: match.currentInnings,
          oversPerInnings: match.oversPerInnings,
          lastSeq: match.lastSeq,
          cycleNumber: match.cycleNumber,
          scoreboard,
        };
      })
    );
  }

  async getMatchById(matchId: string) {
    return this.repository.findMatchById(matchId);
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallRecord[]> {
    const match = await this.repository.findMatchById(matchId);
    if (!match) {
      throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
    }
    return this.repository.getBallsSince(matchId, sinceSeq);
  }

  async getCycleBalls(matchId: string, cycleNumber: number): Promise<BallRecord[]> {
    return this.repository.getCycleBalls(matchId, cycleNumber);
  }

  async getScoreboard(matchId: string) {
    const match = await this.repository.findMatchById(matchId);
    if (!match) {
      throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
    }
    const cycleBalls = await this.repository.getCycleBalls(matchId, match.cycleNumber);
    return computeMatchScoreboard(cycleBalls, match);
  }

  /**
   * Persists a single simulated delivery using atomic DB sequence allocation,
   * handles innings transitions and demo match infinite cycling (seq never resets),
   * and notifies registered listeners strictly AFTER commit.
   */
  async recordSimulatedDelivery(
    matchId: string,
    outcome: SimulatedOutcome,
    options: { loopForever?: boolean } = {}
  ): Promise<PersistedBallResult> {
    assertValidDelivery(outcome);
    const loopForever = options.loopForever ?? matchId === DEMO_MATCH_ID;

    const result = await this.repository.appendBallAtomic(matchId, (match, cycleBalls) => {
      let cycleNumber = match.cycleNumber;
      let cycleStarted = false;
      let innings = match.currentInnings;

      let innings1Balls = cycleBalls.filter((b) => b.innings === 1);
      let innings2Balls = cycleBalls.filter((b) => b.innings === 2);

      const firstComplete = isInningsComplete(innings1Balls, match.oversPerInnings, null);
      const firstRuns = innings1Balls.reduce((sum, b) => sum + b.runs, 0);
      const target = firstComplete ? firstRuns + 1 : null;
      const secondComplete =
        target !== null && isInningsComplete(innings2Balls, match.oversPerInnings, target);

      if (innings === 1 && firstComplete) {
        innings = 2;
      } else if (innings === 2 && secondComplete) {
        if (!loopForever) {
          throw new AppError(409, `Match '${matchId}' has already completed`, 'MATCH_COMPLETED');
        }
        // Start a fresh match cycle while keeping Ball.seq strictly increasing forever.
        cycleNumber += 1;
        cycleStarted = true;
        innings = 1;
        innings1Balls = [];
        innings2Balls = [];
      }

      const activeInningsBalls = innings === 1 ? innings1Balls : innings2Balls;
      const battingTeam = innings === 1 ? match.homeTeam : match.awayTeam;
      const bowlingTeam = innings === 1 ? match.awayTeam : match.homeTeam;
      const activeTarget =
        innings === 2 ? innings1Balls.reduce((sum, b) => sum + b.runs, 0) + 1 : null;

      const actors = resolveNextActors(activeInningsBalls, battingTeam, bowlingTeam);
      const position = computeBallPosition(actors.legalBallsBefore, outcome.isLegal);

      const draft = {
        cycleNumber,
        innings,
        overNumber: position.overNumber,
        ballNumber: position.ballNumber,
        batter: actors.striker,
        bowler: actors.bowler,
        runs: outcome.runs,
        batsmanRuns: outcome.batsmanRuns,
        extras: outcome.extras,
        extraType: outcome.extraType,
        isLegal: outcome.isLegal,
        isWicket: outcome.isWicket,
        wicketType: outcome.wicketType,
      };

      const syntheticBall: BallRecord = {
        id: 'pending',
        matchId,
        seq: match.lastSeq,
        ...draft,
        createdAt: new Date(),
      };

      const updatedInningsBalls = [...activeInningsBalls, syntheticBall];
      const overCompleted = outcome.isLegal && position.ballNumber === BALLS_PER_OVER;
      const inningsCompleted = isInningsComplete(
        updatedInningsBalls,
        match.oversPerInnings,
        activeTarget
      );

      const nextStatus =
        innings === 2 && inningsCompleted && !loopForever
          ? 'completed'
          : innings === 1 && inningsCompleted
            ? 'innings_break'
            : 'live';

      return {
        draft,
        nextStatus,
        nextCurrentInnings: innings,
        nextCycleNumber: cycleNumber,
        overCompleted,
        inningsCompleted,
        cycleStarted,
      };
    });

    // Notify listeners only AFTER the delivery is persisted and committed.
    for (const listener of this.listeners) {
      try {
        await listener(result);
      } catch (err) {
        logger.error('Ball persisted listener failed', {
          matchId,
          seq: result.ball.seq,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return result;
  }
}
