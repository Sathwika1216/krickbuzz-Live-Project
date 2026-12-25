import { PrismaClient } from '@prisma/client';
import { ChatMessageRecord, ChatRepository, CreateChatMessageInput } from './chat.types';

export class PrismaChatRepository implements ChatRepository {
  constructor(private readonly db: PrismaClient) {}

  async createMessage(input: CreateChatMessageInput): Promise<ChatMessageRecord> {
    const created = await this.db.chatMessage.create({
      data: {
        matchId: input.matchId,
        userId: input.userId,
        text: input.text,
      },
      include: {
        user: {
          select: { name: true },
        },
      },
    });

    return {
      id: created.id,
      matchId: created.matchId,
      userId: created.userId,
      userName: created.user.name,
      text: created.text,
      createdAt: created.createdAt,
    };
  }

  async getRecentMessages(matchId: string, limit: number): Promise<ChatMessageRecord[]> {
    const rows = await this.db.chatMessage.findMany({
      where: { matchId },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        user: {
          select: { name: true },
        },
      },
    });

    return rows.reverse().map((row) => ({
      id: row.id,
      matchId: row.matchId,
      userId: row.userId,
      userName: row.user.name,
      text: row.text,
      createdAt: row.createdAt,
    }));
  }
}
