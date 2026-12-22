import { AppError } from '../../middleware/errorHandler';
import { MatchService } from '../matches/matches.service';
import { scorePrediction } from './predictions.scoring';
import {
  BucketValue,
  FinalizeOverResult,
  LeaderboardEntry,
  PredictionRecord,
  PredictionsRepository,
} from './predictions.types';

export type LeaderboardUpdatedListener = (
  matchId: string,
  payload: { matchId: string; leaderboard: LeaderboardEntry[]; finalized: FinalizeOverResult }
) => void;

export class PredictionsService {
  private readonly listeners = new Set<LeaderboardUpdatedListener>();

  constructor(
    private readonly repository: PredictionsRepository,
    private readonly matchService: MatchService
  ) {}

  onLeaderboardUpdated(listener: LeaderboardUpdatedListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async submitPrediction(params: {
    userId: string;
    matchId: string;
    innings: number;
    over: number;
    bucket: BucketValue;
  }): Promise<PredictionRecord> {
    return this.repository.createLockedPrediction({
      userId: params.userId,
      matchId: params.matchId,
      innings: params.innings,
      overNumber: params.over,
      bucket: params.bucket,
    });
  }

  async finalizeOver(
    matchId: string,
    cycleNumber: number,
    innings: number,
    overNumber: number
  ): Promise<FinalizeOverResult | null> {
    const finalized = await this.repository.finalizeOverPredictions(
      matchId,
      cycleNumber,
      innings,
      overNumber,
      scorePrediction
    );

    if (finalized && finalized.scoredCount > 0) {
      const leaderboard = await this.repository.getLeaderboard(matchId);
      const payload = { matchId, leaderboard, finalized };
      for (const listener of this.listeners) {
        listener(matchId, payload);
      }
    }

    return finalized;
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const match = await this.matchService.getMatchById(matchId);
    if (!match) {
      throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
    }
    return this.repository.getLeaderboard(matchId);
  }

  async getUserPredictions(matchId: string, userId: string): Promise<PredictionRecord[]> {
    const match = await this.matchService.getMatchById(matchId);
    if (!match) {
      throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
    }
    return this.repository.getUserPredictions(matchId, userId);
  }

  /**
   * Hooks into MatchService.onBallPersisted so predictions finalize automatically
   * whenever an over or innings finishes.
   */
  attachToMatchService(): () => void {
    return this.matchService.onBallPersisted(async (result) => {
      if (result.overCompleted || result.inningsCompleted) {
        await this.finalizeOver(
          result.ball.matchId,
          result.ball.cycleNumber,
          result.ball.innings,
          result.ball.overNumber
        );
      }
    });
  }
}
