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
      const row = await this.db.commentary.create({
        data: {
          ballId: input.ballId,
          text: input.text,
          source: input.source,
        },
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
