import { MatchScoreboard } from './types';

export interface ScorecardStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const keyFor = (matchId: string) => `krikbuzz:scorecard:${matchId}`;

function isScoreboard(value: unknown): value is MatchScoreboard {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const board = value as Partial<MatchScoreboard>;
  return (
    typeof board.matchId === 'string' &&
    typeof board.name === 'string' &&
    typeof board.battingTeam === 'string' &&
    typeof board.bowlingTeam === 'string' &&
    typeof board.totalRuns === 'number' &&
    typeof board.wickets === 'number' &&
    typeof board.overs === 'string' &&
    typeof board.runRate === 'number' &&
    Array.isArray(board.batsmen) &&
    Array.isArray(board.bowlers)
  );
}

export function readCachedScorecard(
  matchId: string,
  storage: ScorecardStorage | null
): MatchScoreboard | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(keyFor(matchId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isScoreboard(parsed) || parsed.matchId !== matchId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeCachedScorecard(
  matchId: string,
  scoreboard: MatchScoreboard,
  storage: ScorecardStorage | null
): void {
  if (!storage || scoreboard.matchId !== matchId) return;
  try {
    storage.setItem(keyFor(matchId), JSON.stringify(scoreboard));
  } catch {
    // A full or blocked store must not stop the live scoreboard.
  }
}
