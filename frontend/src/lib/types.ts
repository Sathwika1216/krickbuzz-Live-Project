export type UserRole = 'fan' | 'admin';
export type ExtraType = 'wide' | 'no_ball' | 'bye' | 'leg_bye';
export type MatchStatus = 'scheduled' | 'live' | 'innings_break' | 'completed';
export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

export interface BallData {
  id: string;
  matchId: string;
  seq: number;
  cycleNumber: number;
  innings: number;
  overNumber: number;
  ballNumber: number;
  overDisplay?: string;
  batter: string;
  bowler: string;
  runs: number;
  batsmanRuns: number;
  extras: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  createdAt: string;
  overCompleted?: boolean;
  inningsCompleted?: boolean;
  cycleStarted?: boolean;
  emittedAt?: string;
}

export interface BallBroadcastMessage {
  type: 'ball';
  seq: number;
  matchId: string;
  data: BallData;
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
  recentDeliveries: BallData[];
  batsmen: BatterStats[];
  bowlers: BowlerStats[];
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
  currentOver: number;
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
  recentDeliveries: BallData[];
  batsmen: BatterStats[];
  bowlers: BowlerStats[];
  currentBatter: string | null;
  currentBowler: string | null;
  firstInnings: InningsSummary;
  secondInnings: InningsSummary | null;
}

export interface MatchListItem {
  id: string;
  name: string;
  homeTeam: string;
  awayTeam: string;
  status: MatchStatus;
  currentInnings: number;
  oversPerInnings: number;
  lastSeq: number;
  cycleNumber: number;
  scoreboard: MatchScoreboard;
}

export interface PredictionItem {
  id: string;
  userId: string;
  matchId: string;
  cycleNumber: number;
  innings: number;
  overNumber: number;
  bucket: PredictionBucket;
  points: number | null;
  actualRuns: number | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  correctPredictions: number;
  totalPredictions: number;
}

export interface LeaderboardUpdatePayload {
  matchId: string;
  leaderboard: LeaderboardEntry[];
  finalized: {
    matchId: string;
    cycleNumber: number;
    innings: number;
    overNumber: number;
    actualRuns: number;
    actualBucket: PredictionBucket;
    scoredCount: number;
  };
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface CommentaryItem {
  id: string;
  matchId: string;
  ballId: string;
  seq: number;
  text: string;
  source: 'ai' | 'fallback';
  createdAt: string;
}
