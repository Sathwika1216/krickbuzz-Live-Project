import { PredictionBucket, Prisma, PrismaClient } from '@prisma/client';
import { AppError } from '../../middleware/errorHandler';
import type { MatchRecord } from '../matches/matches.types';
import { EXACT_MATCH_POINTS, getBucketForRuns } from './predictions.scoring';
import {
  BucketValue,
  CreatePredictionParams,
  FinalizeOverResult,
  LeaderboardEntry,
  PredictionRecord,
  PredictionsRepository,
} from './predictions.types';

function toPrismaBucket(bucket: BucketValue): PredictionBucket {
  if (bucket === '0-5') return PredictionBucket.ZERO_TO_FIVE;
  if (bucket === '6-10') return PredictionBucket.SIX_TO_TEN;
  return PredictionBucket.ELEVEN_PLUS;
}

function fromPrismaBucket(bucket: PredictionBucket): BucketValue {
  if (bucket === PredictionBucket.ZERO_TO_FIVE) return '0-5';
  if (bucket === PredictionBucket.SIX_TO_TEN) return '6-10';
  return '11+';
}

function mapPrediction(row: {
  id: string;
  userId: string;
  matchId: string;
  cycleNumber: number;
  innings: number;
  overNumber: number;
  bucket: PredictionBucket;
  points: number | null;
  actualRuns: number | null;
  scoredAt: Date | null;
  createdAt: Date;
}): PredictionRecord {
  return {
    id: row.id,
    userId: row.userId,
    matchId: row.matchId,
    cycleNumber: row.cycleNumber,
    innings: row.innings,
    overNumber: row.overNumber,
    bucket: fromPrismaBucket(row.bucket),
    points: row.points,
    actualRuns: row.actualRuns,
    scoredAt: row.scoredAt,
    createdAt: row.createdAt,
  };
}

export function buildLeaderboardFromRows(
  rows: Array<{ userId: string; name: string; totalPoints: number; correctPredictions: number; totalPredictions: number }>
): LeaderboardEntry[] {
  const sorted = [...rows].sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.correctPredictions !== a.correctPredictions) {
      return b.correctPredictions - a.correctPredictions;
    }
    return a.name.localeCompare(b.name);
  });

  const entries: LeaderboardEntry[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const row = sorted[i];
    const prev = entries[i - 1];
    const rank =
      prev &&
      prev.totalPoints === row.totalPoints &&
      prev.correctPredictions === row.correctPredictions
        ? prev.rank
        : i + 1;
    entries.push({
      rank,
      userId: row.userId,
      name: row.name,
      totalPoints: row.totalPoints,
      correctPredictions: row.correctPredictions,
      totalPredictions: row.totalPredictions,
    });
  }
  return entries;
}

export class PrismaPredictionsRepository implements PredictionsRepository {
  constructor(private readonly db: PrismaClient) {}

  async createLockedPrediction(params: CreatePredictionParams): Promise<PredictionRecord> {
    try {
      return await this.db.$transaction(async (tx) => {
        const lockedMatches = await tx.$queryRaw<MatchRecord[]>`
          SELECT "id", "name", "homeTeam", "awayTeam", "status", "currentInnings",
                 "oversPerInnings", "lastSeq", "cycleNumber", "createdAt", "updatedAt"
          FROM "Match"
          WHERE "id" = ${params.matchId}
          FOR UPDATE
        `;
        const match = lockedMatches[0];
        if (!match) {
          throw new AppError(404, `Match '${params.matchId}' not found`, 'MATCH_NOT_FOUND');
        }

        if (params.overNumber > match.oversPerInnings) {
          throw new AppError(
            400,
            `Over must be between 1 and ${match.oversPerInnings}`,
            'INVALID_OVER'
          );
        }

        if (match.status === 'completed') {
          throw new AppError(
            409,
            'Predictions are locked for completed matches',
            'MATCH_COMPLETED'
          );
        }

        const nextInnings = match.status === 'innings_break'
          ? match.currentInnings + 1
          : match.currentInnings;
        const ballsInNextInnings = await tx.ball.findMany({
          where: {
            matchId: params.matchId,
            cycleNumber: match.cycleNumber,
            innings: nextInnings,
          },
          select: { overNumber: true },
        });
        const nextOver = ballsInNextInnings.reduce(
          (highest, ball) => Math.max(highest, ball.overNumber),
          0
        ) + 1;

        if (
          params.innings < nextInnings ||
          (params.innings === nextInnings && params.overNumber < nextOver)
        ) {
          throw new AppError(
            409,
            'Predictions are locked because the over has already started',
            'OVER_LOCKED'
          );
        }

        if (params.innings !== nextInnings || params.overNumber !== nextOver) {
          throw new AppError(
            409,
            `Predictions are only open for innings ${nextInnings}, over ${nextOver}`,
            'NOT_NEXT_OVER'
          );
        }

        const created = await tx.prediction.create({
          data: {
            userId: params.userId,
            matchId: params.matchId,
            cycleNumber: match.cycleNumber,
            innings: params.innings,
            overNumber: params.overNumber,
            bucket: toPrismaBucket(params.bucket),
          },
        });

        return mapPrediction(created);
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new AppError(
          409,
          'You have already submitted a prediction for this over',
          'DUPLICATE_PREDICTION'
        );
      }
      throw err;
    }
  }

  async finalizeOverPredictions(
    matchId: string,
    cycleNumber: number,
    innings: number,
    overNumber: number,
    scoreFn: (bucket: BucketValue, actualRuns: number) => number
  ): Promise<FinalizeOverResult | null> {
    return this.db.$transaction(async (tx) => {
      const unscored = await tx.prediction.findMany({
        where: {
          matchId,
          cycleNumber,
          innings,
          overNumber,
          points: null,
        },
      });

      if (unscored.length === 0) {
        return null;
      }

      const overAggregate = await tx.ball.aggregate({
        where: {
          matchId,
          cycleNumber,
          innings,
          overNumber,
        },
        _sum: {
          runs: true,
        },
      });

      const actualRuns = overAggregate._sum.runs ?? 0;
      const actualBucket = getBucketForRuns(actualRuns);
      const now = new Date();
      let scoredCount = 0;

      for (const pred of unscored) {
        const points = scoreFn(fromPrismaBucket(pred.bucket), actualRuns);
        const updated = await tx.prediction.updateMany({
          where: { id: pred.id, points: null },
          data: {
            points,
            actualRuns,
            scoredAt: now,
          },
        });
        scoredCount += updated.count;
      }

      return {
        matchId,
        cycleNumber,
        innings,
        overNumber,
        actualRuns,
        actualBucket,
        scoredCount,
      };
    });
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const scoredPredictions = await this.db.prediction.findMany({
      where: {
        matchId,
        points: { not: null },
      },
      select: {
        userId: true,
        points: true,
        user: {
          select: { name: true },
        },
      },
    });

    const totals = new Map<
      string,
      { userId: string; name: string; totalPoints: number; correctPredictions: number; totalPredictions: number }
    >();

    for (const pred of scoredPredictions) {
      const pts = pred.points ?? 0;
      let entry = totals.get(pred.userId);
      if (!entry) {
        entry = {
          userId: pred.userId,
          name: pred.user.name,
          totalPoints: 0,
          correctPredictions: 0,
          totalPredictions: 0,
        };
        totals.set(pred.userId, entry);
      }
      entry.totalPoints += pts;
      entry.totalPredictions += 1;
      if (pts === EXACT_MATCH_POINTS) {
        entry.correctPredictions += 1;
      }
    }

    return buildLeaderboardFromRows(Array.from(totals.values()));
  }

  async getUserPredictions(matchId: string, userId: string): Promise<PredictionRecord[]> {
    const rows = await this.db.prediction.findMany({
      where: { matchId, userId },
      orderBy: [{ createdAt: 'desc' }],
      take: 50,
    });
    return rows.map(mapPrediction);
  }
}
