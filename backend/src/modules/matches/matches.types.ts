import { MatchMeta, MatchScoreboard, ScoringBallInput } from '../scoring/scoring.types';

export type MatchRecord = MatchMeta & {
  createdAt: Date;
  updatedAt: Date;
};

export type BallRecord = ScoringBallInput;

export interface BallDraft {
  cycleNumber: number;
  innings: number;
  overNumber: number;
  ballNumber: number;
  batter: string;
  bowler: string;
  runs: number;
  batsmanRuns: number;
  extras: number;
  extraType: ScoringBallInput['extraType'];
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
}

export interface PersistedBallResult {
  ball: BallRecord;
  match: MatchRecord;
  overCompleted: boolean;
  inningsCompleted: boolean;
  cycleStarted: boolean;
}

export interface MatchRepository {
  listMatches(): Promise<MatchRecord[]>;
  findMatchById(id: string): Promise<MatchRecord | null>;
  getBallsSince(matchId: string, sinceSeq: number): Promise<BallRecord[]>;
  getCycleBalls(matchId: string, cycleNumber: number): Promise<BallRecord[]>;
  /**
   * Atomically allocates the next strictly increasing seq for matchId inside a transaction,
   * computes the ball via buildDraft(match, currentCycleBalls, allocatedSeq),
   * persists the Ball row, and updates Match metadata before committing.
   */
  appendBallAtomic(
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
  ): Promise<PersistedBallResult>;
}

export type BallPersistedListener = (result: PersistedBallResult) => void | Promise<void>;

export interface MatchListItem {
  id: string;
  name: string;
  homeTeam: string;
  awayTeam: string;
  status: MatchRecord['status'];
  currentInnings: number;
  oversPerInnings: number;
  lastSeq: number;
  cycleNumber: number;
  scoreboard: MatchScoreboard;
}
