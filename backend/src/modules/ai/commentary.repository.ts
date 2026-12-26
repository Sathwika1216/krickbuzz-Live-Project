import { Prisma, PrismaClient } from '@prisma/client';
import { CommentaryRecord, CommentaryRepository } from './commentary.types';

export class PrismaCommentaryRepository implements CommentaryRepository {
  constructor(private readonly db: PrismaClient) {}

  async findByBallId(ballId: string): Promise<CommentaryRecord | null> {
    const row = await this.db.commentary.findUnique({ where: { ballId } });
    if (!row) return null;
    return {
      id: row.id,
      ballId: row.ballId,
      text: row.text,
      source: row.source === 'ai' ? 'ai' : 'fallback',
      createdAt: row.createdAt,
    };
  }

  async saveCommentary(input: {
    ballId: string;
    text: string;
    source: 'ai' | 'fallback';
  }): Promise<CommentaryRecord> {
    try {
      const row = await this.db.commentary.upsert({
        where: { ballId: input.ballId },
        create: {
          ballId: input.ballId,
          text: input.text,
          source: input.source,
        },
        update: input.source === 'ai'
          ? { text: input.text, source: input.source }
          : {},
      });
      return {
        id: row.id,
        ballId: row.ballId,
        text: row.text,
        source: row.source === 'ai' ? 'ai' : 'fallback',
        createdAt: row.createdAt,
      };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.findByBallId(input.ballId);
        if (existing) return existing;
      }
      throw err;
    }
  }

  async listBallsNeedingCommentary(matchId: string, afterSeq: number, limit: number) {
    const rows = await this.db.ball.findMany({
      where: {
        matchId,
        seq: { gt: afterSeq },
        OR: [
          { commentary: { is: null } },
          { commentary: { is: { source: 'fallback' } } },
        ],
      },
      orderBy: { seq: 'asc' },
      take: limit,
    });

    return rows.map((row) => ({
      id: row.id,
      matchId: row.matchId,
      seq: row.seq,
      overNumber: row.overNumber,
      ballNumber: row.ballNumber,
      runs: row.runs,
      batsmanRuns: row.batsmanRuns,
      extras: row.extras,
      extraType: row.extraType,
      isLegal: row.isLegal,
      isWicket: row.isWicket,
      wicketType: row.wicketType,
    }));
  }

  async listByMatch(
    matchId: string,
    limit: number
  ): Promise<Array<CommentaryRecord & { seq: number }>> {
    const rows = await this.db.commentary.findMany({
      where: {
        ball: {
          matchId,
        },
      },
      include: {
        ball: {
          select: { seq: true },
        },
      },
      orderBy: {
        ball: { seq: 'desc' },
      },
      take: limit,
    });

    return rows.reverse().map((row) => ({
      id: row.id,
      ballId: row.ballId,
      seq: row.ball.seq,
      text: row.text,
      source: row.source === 'ai' ? 'ai' : 'fallback',
      createdAt: row.createdAt,
    }));
  }
}
