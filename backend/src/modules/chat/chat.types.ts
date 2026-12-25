export interface ChatMessageRecord {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: Date;
}

export interface ChatBroadcastPayload {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface CreateChatMessageInput {
  matchId: string;
  userId: string;
  text: string;
}

export interface ChatRepository {
  createMessage(input: CreateChatMessageInput): Promise<ChatMessageRecord>;
  getRecentMessages(matchId: string, limit: number): Promise<ChatMessageRecord[]>;
}
