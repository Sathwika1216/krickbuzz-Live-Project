import { describe, expect, it } from 'vitest';
import {
  assertValidDelivery,
  calculateRunRate,
  computeBallPosition,
  computeInningsSummary,
  computeMatchScoreboard,
  formatBallOver,
  formatOvers,
} from '../src/modules/scoring/scoring.engine';
import { MatchMeta, ScoringBallInput } from '../src/modules/scoring/scoring.types';

let seqCounter = 1;
function makeBall(overrides: Partial<ScoringBallInput>): ScoringBallInput {
  const seq = overrides.seq ?? seqCounter++;
  return {
    id: `ball-${seq}`,
    matchId: 'demo',
    seq,
    cycleNumber: 1,
    innings: 1,
    overNumber: 1,
    ballNumber: 1,
    batter: 'Rohit Sharma',
    bowler: 'Mitchell Starc',
    runs: 0,
    batsmanRuns: 0,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    createdAt: new Date('2026-12-22T12:00:00Z'),
    ...overrides,
  };
}

const baseMatch: MatchMeta = {
  id: 'demo',
  name: 'Krikbuzz Live Demo T20',
  homeTeam: 'India',
  awayTeam: 'Australia',
  status: 'live',
  currentInnings: 1,
  oversPerInnings: 2,
  lastSeq: 0,
  cycleNumber: 1,
};

describe('Cricket Scoring Engine (M2)', () => {
  it('formats overs in cricket notation, never decimal division', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(1)).toBe('0.1');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(27)).toBe('4.3');
    expect(formatBallOver(5, 3)).toBe('4.3');
  });

  it('calculates run rate as totalRuns / legalOvers', () => {
    expect(calculateRunRate(10, 0)).toBe(0);
    expect(calculateRunRate(9, 6)).toBe(9);
    expect(calculateRunRate(27, 18)).toBe(9);
    expect(calculateRunRate(45, 27)).toBe(10); // 45 / 4.5 legal overs = 10.00
    expect(calculateRunRate(38, 25)).toBe(9.12);
  });

  it('computes ball positions properly for legal and illegal deliveries', () => {
    expect(computeBallPosition(0, true)).toEqual({ overNumber: 1, ballNumber: 1 });
    expect(computeBallPosition(0, false)).toEqual({ overNumber: 1, ballNumber: 0 });
    expect(computeBallPosition(5, true)).toEqual({ overNumber: 1, ballNumber: 6 });
    expect(computeBallPosition(6, true)).toEqual({ overNumber: 2, ballNumber: 1 });
    expect(computeBallPosition(26, true)).toEqual({ overNumber: 5, ballNumber: 3 });
  });

  it('enforces valid delivery invariants', () => {
    expect(() =>
      assertValidDelivery({
        runs: 4,
        batsmanRuns: 4,
        extras: 0,
        extraType: null,
        isLegal: true,
        isWicket: false,
      })
    ).not.toThrow();

    expect(() =>
      assertValidDelivery({
        runs: 1,
        batsmanRuns: 0,
        extras: 1,
        extraType: 'wide',
        isLegal: true,
        isWicket: false,
      })
    ).toThrow(/wide/i);

    expect(() =>
      assertValidDelivery({
        runs: 5,
        batsmanRuns: 4,
        extras: 1,
        extraType: 'no_ball',
        isLegal: false,
        isWicket: false,
      })
    ).not.toThrow();

    expect(() =>
      assertValidDelivery({
        runs: 2,
        batsmanRuns: 1,
        extras: 1,
        extraType: 'leg_bye',
        isLegal: true,
        isWicket: false,
      })
    ).toThrow(/leg_bye/i);

    expect(() =>
      assertValidDelivery({
        runs: 5,
        batsmanRuns: 4,
        extras: 0,
        extraType: null,
        isLegal: true,
        isWicket: false,
      })
    ).toThrow(/Total runs/);
  });

  it('handles wides, no-balls, byes, leg-byes, wickets, batter & bowler stats accurately', () => {
    const balls: ScoringBallInput[] = [
      // 0.1: dot
      makeBall({ seq: 1, overNumber: 1, ballNumber: 1, batter: 'Rohit', bowler: 'Starc' }),
      // wide: +1 extra, NOT legal, NOT a ball faced by batter, charged to bowler
      makeBall({
        seq: 2,
        overNumber: 1,
        ballNumber: 1,
        batter: 'Rohit',
        bowler: 'Starc',
        runs: 1,
        batsmanRuns: 0,
        extras: 1,
        extraType: 'wide',
        isLegal: false,
      }),
      // no-ball with 4 off the bat: +5 total, NOT legal, DOES count as ball faced, charged to bowler
      makeBall({
        seq: 3,
        overNumber: 1,
        ballNumber: 1,
        batter: 'Rohit',
        bowler: 'Starc',
        runs: 5,
        batsmanRuns: 4,
        extras: 1,
        extraType: 'no_ball',
        isLegal: false,
      }),
      // 0.2: 6 off bat
      makeBall({
        seq: 4,
        overNumber: 1,
        ballNumber: 2,
        batter: 'Rohit',
        bowler: 'Starc',
        runs: 6,
        batsmanRuns: 6,
      }),
      // 0.3: 1 bye (legal, NOT batter run, NOT charged to bowler)
      makeBall({
        seq: 5,
        overNumber: 1,
        ballNumber: 3,
        batter: 'Rohit',
        bowler: 'Starc',
        runs: 1,
        batsmanRuns: 0,
        extras: 1,
        extraType: 'bye',
        isLegal: true,
      }),
      // 0.4: 2 leg-byes (legal, NOT batter run, NOT charged to bowler)
      makeBall({
        seq: 6,
        overNumber: 1,
        ballNumber: 4,
        batter: 'Gill',
        bowler: 'Starc',
        runs: 2,
        batsmanRuns: 0,
        extras: 2,
        extraType: 'leg_bye',
        isLegal: true,
      }),
      // 0.5: bowler wicket (caught)
      makeBall({
        seq: 7,
        overNumber: 1,
        ballNumber: 5,
        batter: 'Gill',
        bowler: 'Starc',
        isLegal: true,
        isWicket: true,
        wicketType: 'caught',
      }),
      // 0.6: run_out (wicket counts for team, NOT credited to bowler)
      makeBall({
        seq: 8,
        overNumber: 1,
        ballNumber: 6,
        batter: 'Kohli',
        bowler: 'Starc',
        isLegal: true,
        isWicket: true,
        wicketType: 'run_out',
      }),
    ];

    const summary = computeInningsSummary(balls, 1, 'India', 'Australia', 20);
    expect(summary.totalRuns).toBe(15);
    expect(summary.wickets).toBe(2);
    expect(summary.legalBalls).toBe(6);
    expect(summary.overs).toBe('1.0');
    expect(summary.runRate).toBe(15);
    expect(summary.extras).toEqual({
      total: 5,
      wides: 1,
      noBalls: 1,
      byes: 1,
      legByes: 2,
    });
    expect(summary.recentDeliveries).toHaveLength(6);
    expect(summary.recentDeliveries[0].seq).toBe(3);

    const rohit = summary.batsmen.find((b) => b.name === 'Rohit')!;
    expect(rohit.runs).toBe(10);
    expect(rohit.ballsFaced).toBe(4); // dot + nb + 6 + bye (wide excluded)
    expect(rohit.fours).toBe(1);
    expect(rohit.sixes).toBe(1);
    expect(rohit.strikeRate).toBe(250);
    expect(rohit.isOut).toBe(false);

    const starc = summary.bowlers.find((b) => b.name === 'Starc')!;
    expect(starc.legalBalls).toBe(6);
    expect(starc.overs).toBe('1.0');
    expect(starc.runsConceded).toBe(12); // wide(1) + nb(5) + six(6); bye & leg-bye excluded
    expect(starc.wickets).toBe(1); // caught only; run_out excluded
    expect(starc.wides).toBe(1);
    expect(starc.noBalls).toBe(1);
    expect(starc.economy).toBe(12);
  });

  it('computes match scoreboard target, requiredRuns, and result accurately', () => {
    const firstInnings = Array.from({ length: 12 }, (_, idx) =>
      makeBall({
        seq: idx + 1,
        innings: 1,
        overNumber: Math.floor(idx / 6) + 1,
        ballNumber: (idx % 6) + 1,
        runs: 2,
        batsmanRuns: 2,
      })
    );
    const secondInnings = Array.from({ length: 5 }, (_, idx) =>
      makeBall({
        seq: 13 + idx,
        innings: 2,
        overNumber: 1,
        ballNumber: idx + 1,
        batter: 'Travis Head',
        bowler: 'Jasprit Bumrah',
        runs: 6,
        batsmanRuns: 6,
      })
    );

    const scoreboard = computeMatchScoreboard([...firstInnings, ...secondInnings], {
      ...baseMatch,
      currentInnings: 2,
      status: 'completed',
      lastSeq: 17,
    });

    expect(scoreboard.firstInnings.totalRuns).toBe(24);
    expect(scoreboard.target).toBe(25);
    expect(scoreboard.secondInnings?.totalRuns).toBe(30);
    expect(scoreboard.overs).toBe('0.5');
    expect(scoreboard.requiredRuns).toBe(0);
    expect(scoreboard.result).toBe('Australia won by 10 wickets');
  });
});
