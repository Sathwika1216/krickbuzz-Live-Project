import { describe, expect, it } from 'vitest';
import { MatchScoreboard } from './types';
import { readCachedScorecard, writeCachedScorecard, ScorecardStorage } from './scorecardCache';

class MemoryStorage implements ScorecardStorage {
  values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

function scoreboard(matchId: string): MatchScoreboard {
  return {
    matchId,
    name: 'Demo',
    homeTeam: 'India',
    awayTeam: 'Australia',
    status: 'live',
    cycleNumber: 1,
    lastSeq: 12,
    oversPerInnings: 20,
    currentInnings: 1,
    currentOver: 2,
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    totalRuns: 18,
    wickets: 1,
    legalBalls: 8,
    overs: '1.2',
    runRate: 9,
    extras: { total: 1, wides: 1, noBalls: 0, byes: 0, legByes: 0 },
    target: null,
    requiredRuns: null,
    result: null,
    recentDeliveries: [],
    batsmen: [],
    bowlers: [],
    currentBatter: null,
    currentBowler: null,
    firstInnings: {
      innings: 1,
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      totalRuns: 18,
      wickets: 1,
      legalBalls: 8,
      overs: '1.2',
      runRate: 9,
      extras: { total: 1, wides: 1, noBalls: 0, byes: 0, legByes: 0 },
      isComplete: false,
      recentDeliveries: [],
      batsmen: [],
      bowlers: [],
    },
    secondInnings: null,
  };
}

describe('offline scorecard cache', () => {
  it('round-trips the last scorecard for a match', () => {
    const storage = new MemoryStorage();
    writeCachedScorecard('demo', scoreboard('demo'), storage);
    expect(readCachedScorecard('demo', storage)?.totalRuns).toBe(18);
    expect(readCachedScorecard('other', storage)).toBeNull();
  });

  it('ignores a cached payload for a different match or broken JSON', () => {
    const storage = new MemoryStorage();
    storage.setItem('krikbuzz:scorecard:demo', JSON.stringify(scoreboard('final')));
    expect(readCachedScorecard('demo', storage)).toBeNull();
    storage.setItem('krikbuzz:scorecard:demo', '{');
    expect(readCachedScorecard('demo', storage)).toBeNull();
    expect(readCachedScorecard('demo', null)).toBeNull();
  });
});
