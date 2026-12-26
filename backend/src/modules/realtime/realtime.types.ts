import { BallRecord, PersistedBallResult } from '../matches/matches.types';
import { formatBallOver } from '../scoring/scoring.engine';

export type RealtimeEventName = 'chat' | 'commentary' | 'leaderboard';

export interface BallBroadcastData {
  id: string;
  matchId: string;
  seq: number;
  cycleNumber: number;
  innings: number;
  overNumber: number;
  ballNumber: number;
  overDisplay: string;
  batter: string;
  bowler: string;
  runs: number;
  batsmanRuns: number;
  extras: number;
  extraType: BallRecord['extraType'];
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  createdAt: string;
  overCompleted?: boolean;
  inningsCompleted?: boolean;
  cycleStarted?: boolean;
  emittedAt: string;
}

export interface BallBroadcastMessage {
  type: 'ball';
  seq: number;
  matchId: string;
  data: BallBroadcastData;
}

export function toBallBroadcastMessageFromBall(ball: BallRecord): BallBroadcastMessage {
  return {
    type: 'ball',
    seq: ball.seq,
    matchId: ball.matchId,
    data: {
      id: ball.id,
      matchId: ball.matchId,
      seq: ball.seq,
      cycleNumber: ball.cycleNumber,
      innings: ball.innings,
      overNumber: ball.overNumber,
      ballNumber: ball.ballNumber,
      overDisplay: formatBallOver(ball.overNumber, ball.ballNumber),
      batter: ball.batter,
      bowler: ball.bowler,
      runs: ball.runs,
      batsmanRuns: ball.batsmanRuns,
      extras: ball.extras,
      extraType: ball.extraType,
      isLegal: ball.isLegal,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      createdAt: ball.createdAt.toISOString(),
      emittedAt: new Date().toISOString(),
    },
  };
}

export function toBallBroadcastMessageFromResult(
  result: PersistedBallResult
): BallBroadcastMessage {
  const msg = toBallBroadcastMessageFromBall(result.ball);
  msg.data.overCompleted = result.overCompleted;
  msg.data.inningsCompleted = result.inningsCompleted;
  msg.data.cycleStarted = result.cycleStarted;
  return msg;
}
