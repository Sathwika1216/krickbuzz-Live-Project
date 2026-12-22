export type ExtraType = 'wide' | 'no_ball' | 'bye' | 'leg_bye';
export type MatchStatus = 'scheduled' | 'live' | 'innings_break' | 'completed';

export interface ScoringBallInput {
  id: string;
  matchId: string;
  seq: number;
  cycleNumber: number;
  innings: number;
  overNumber: number; // 1-indexed (e.g. 5 = 5th over)
  ballNumber: number; // 1..6 for legal balls, 0..5 for extras before re-bowl
  batter: string;
  bowler: string;
  runs: number;
  batsmanRuns: number;
  extras: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  createdAt: Date;
}

export interface ExtrasBreakdown {
  total: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
}

export interface BatterStats {
  name: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number;
  wides: number;
  noBalls: number;
}

export interface InningsSummary {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: ExtrasBreakdown;
  isComplete: boolean;
  recentDeliveries: ScoringBallInput[];
  batsmen: BatterStats[];
  bowlers: BowlerStats[];
}

export interface MatchMeta {
  id: string;
  name: string;
  homeTeam: string;
  awayTeam: string;
  status: MatchStatus;
  currentInnings: number;
  oversPerInnings: number;
  lastSeq: number;
  cycleNumber: number;
}

export interface MatchScoreboard {
  matchId: string;
  name: string;
  homeTeam: string;
  awayTeam: string;
  status: MatchStatus;
  cycleNumber: number;
  lastSeq: number;
  oversPerInnings: number;
  currentInnings: number;
  currentOver: number; // 1-indexed over currently in progress (or last over if complete)
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: ExtrasBreakdown;
  target: number | null;
  requiredRuns: number | null;
  result: string | null;
  recentDeliveries: ScoringBallInput[];
  batsmen: BatterStats[];
  bowlers: BowlerStats[];
  currentBatter: string | null;
  currentBowler: string | null;
  firstInnings: InningsSummary;
  secondInnings: InningsSummary | null;
}
