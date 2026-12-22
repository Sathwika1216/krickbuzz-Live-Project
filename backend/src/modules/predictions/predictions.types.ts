export type BucketValue = '0-5' | '6-10' | '11+';

export interface PredictionRecord {
  id: string;
  userId: string;
  matchId: string;
  cycleNumber: number;
  innings: number;
  overNumber: number;
  bucket: BucketValue;
  points: number | null;
  actualRuns: number | null;
  scoredAt: Date | null;
  createdAt: Date;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  correctPredictions: number;
  totalPredictions: number;
}

export interface CreatePredictionParams {
  userId: string;
  matchId: string;
  innings: number;
  overNumber: number;
  bucket: BucketValue;
}

export interface FinalizeOverResult {
  matchId: string;
  cycleNumber: number;
  innings: number;
  overNumber: number;
  actualRuns: number;
  actualBucket: BucketValue;
  scoredCount: number;
}

export interface PredictionsRepository {
  createLockedPrediction(params: CreatePredictionParams): Promise<PredictionRecord>;
  finalizeOverPredictions(
    matchId: string,
    cycleNumber: number,
    innings: number,
    overNumber: number,
    scoreFn: (bucket: BucketValue, actualRuns: number) => number
  ): Promise<FinalizeOverResult | null>;
  getLeaderboard(matchId: string): Promise<LeaderboardEntry[]>;
  getUserPredictions(matchId: string, userId: string): Promise<PredictionRecord[]>;
}
