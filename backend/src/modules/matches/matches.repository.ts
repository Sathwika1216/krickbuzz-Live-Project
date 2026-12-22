import { PrismaClient } from '@prisma/client';
import { AppError } from '../../middleware/errorHandler';
import { BallDraft, BallRecord, MatchRecord, MatchRepository, PersistedBallResult } from './matches.types';

export class PrismaMatchRepository implements MatchRepository {
  constructor(private readonly db: PrismaClient) {}

  async listMatches(): Promise<MatchRecord[]> {
    return this.db.match.findMany({
      orderBy: { createdAt: 'asc' },
    });
  }

  async findMatchById(id: string): Promise<MatchRecord | null> {
    return this.db.match.findUnique({ where: { id } });
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallRecord[]> {
    return this.db.ball.findMany({
      where: {
        matchId,
        seq: { gt: sinceSeq },
      },
      orderBy: { seq: 'asc' },
    });
  }

  async getCycleBalls(matchId: string, cycleNumber: number): Promise<BallRecord[]> {
    return this.db.ball.findMany({
      where: {
        matchId,
        cycleNumber,
      },
      orderBy: { seq: 'asc' },
    });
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
    return this.db.$transaction(async (tx) => {
      // Atomic row-level lock and sequence allocation in PostgreSQL.
      const updatedRows = await tx.$queryRaw<MatchRecord[]>`
        UPDATE "Match"
        SET "lastSeq" = "lastSeq" + 1,
            "updatedAt" = NOW()
        WHERE "id" = ${matchId}
        RETURNING "id", "name", "homeTeam", "awayTeam", "status", "currentInnings",
                  "oversPerInnings", "lastSeq", "cycleNumber", "createdAt", "updatedAt"
      `;

      const lockedMatch = updatedRows[0];
      if (!lockedMatch) {
        throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
      }

      const currentCycleBalls = await tx.ball.findMany({
        where: {
          matchId,
          cycleNumber: lockedMatch.cycleNumber,
        },
        orderBy: { seq: 'asc' },
      });

      const decision = buildDraft(lockedMatch, currentCycleBalls);

      const ball = await tx.ball.create({
        data: {
          matchId,
          seq: lockedMatch.lastSeq,
          cycleNumber: decision.draft.cycleNumber,
          innings: decision.draft.innings,
          overNumber: decision.draft.overNumber,
          ballNumber: decision.draft.ballNumber,
          batter: decision.draft.batter,
          bowler: decision.draft.bowler,
          runs: decision.draft.runs,
          batsmanRuns: decision.draft.batsmanRuns,
          extras: decision.draft.extras,
          extraType: decision.draft.extraType,
          isLegal: decision.draft.isLegal,
          isWicket: decision.draft.isWicket,
          wicketType: decision.draft.wicketType,
        },
      });

      const updatedMatch = await tx.match.update({
        where: { id: matchId },
        data: {
          status: decision.nextStatus,
          currentInnings: decision.nextCurrentInnings,
          cycleNumber: decision.nextCycleNumber,
        },
      });

      return {
        ball,
        match: updatedMatch,
        overCompleted: decision.overCompleted,
        inningsCompleted: decision.inningsCompleted,
        cycleStarted: decision.cycleStarted,
      };
    });
  }
}
