import { ExtraType } from '../scoring/scoring.types';

export interface CommentaryBallInput {
  id: string;
  matchId: string;
  seq: number;
  overNumber: number;
  ballNumber: number;
  runs: number;
  batsmanRuns: number;
  extras: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
}

export interface CommentaryRecord {
  id: string;
  ballId: string;
  text: string;
  source: 'ai' | 'fallback';
  createdAt: Date;
}

export interface CommentaryBroadcastPayload {
  id: string;
  matchId: string;
  ballId: string;
  seq: number;
  text: string;
  source: 'ai' | 'fallback';
  createdAt: string;
}

export interface CommentaryRepository {
  findByBallId(ballId: string): Promise<CommentaryRecord | null>;
  listBallsNeedingCommentary(
    matchId: string,
    afterSeq: number,
    limit: number
  ): Promise<CommentaryBallInput[]>;
  saveCommentary(input: {
    ballId: string;
    text: string;
    source: 'ai' | 'fallback';
  }): Promise<CommentaryRecord>;
  listByMatch(matchId: string, limit: number): Promise<Array<CommentaryRecord & { seq: number }>>;
}
