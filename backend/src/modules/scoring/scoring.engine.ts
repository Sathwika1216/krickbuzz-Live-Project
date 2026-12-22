import {
  BatterStats,
  BowlerStats,
  ExtraType,
  ExtrasBreakdown,
  InningsSummary,
  MatchMeta,
  MatchScoreboard,
  ScoringBallInput,
} from './scoring.types';

export const BALLS_PER_OVER = 6;
export const MAX_WICKETS = 10;

/**
 * Formats legal ball count into standard cricket overs notation.
 * Example: 27 legal balls -> "4.3" (NOT "4.5").
 */
export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / BALLS_PER_OVER);
  const remainingBalls = safeBalls % BALLS_PER_OVER;
  return `${completedOvers}.${remainingBalls}`;
}

/**
 * Computes run rate = totalRuns / (legalBalls / 6), rounded to 2 decimal places.
 */
export function calculateRunRate(totalRuns: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  const legalOvers = legalBalls / BALLS_PER_OVER;
  return Number((totalRuns / legalOvers).toFixed(2));
}

/**
 * Computes strike rate = (runs / ballsFaced) * 100, rounded to 2 decimal places.
 */
export function calculateStrikeRate(runs: number, ballsFaced: number): number {
  if (ballsFaced <= 0) {
    return 0;
  }
  return Number(((runs / ballsFaced) * 100).toFixed(2));
}

/**
 * Computes 1-indexed overNumber and ballNumber from legal balls bowled BEFORE this delivery.
 * Example: before ball 1 (0 legal balls) -> legal delivery gets overNumber=1, ballNumber=1 (0.1).
 * An illegal delivery (wide/no-ball) keeps the current ballNumber slot before re-bowling.
 */
export function computeBallPosition(
  legalBallsBefore: number,
  isLegal: boolean
): { overNumber: number; ballNumber: number } {
  const safeBefore = Math.max(0, Math.floor(legalBallsBefore));
  const overNumber = Math.floor(safeBefore / BALLS_PER_OVER) + 1;
  const ballNumber = isLegal ? (safeBefore % BALLS_PER_OVER) + 1 : safeBefore % BALLS_PER_OVER;
  return { overNumber, ballNumber };
}

/**
 * Formats a persisted delivery's display over notation (e.g. overNumber=5, ballNumber=3 -> "4.3").
 */
export function formatBallOver(overNumber: number, ballNumber: number): string {
  return `${Math.max(0, overNumber - 1)}.${Math.max(0, ballNumber)}`;
}

/**
 * Enforces fundamental cricket scoring invariants for a delivery.
 */
export function assertValidDelivery(input: {
  runs: number;
  batsmanRuns: number;
  extras: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
}): void {
  if (input.runs < 0 || input.batsmanRuns < 0 || input.extras < 0) {
    throw new Error('Runs and extras must be non-negative');
  }
  if (input.runs !== input.batsmanRuns + input.extras) {
    throw new Error(`Total runs (${input.runs}) must equal batsmanRuns (${input.batsmanRuns}) + extras (${input.extras})`);
  }
  if (input.extraType === 'wide') {
    if (input.isLegal) throw new Error('A wide delivery cannot be legal');
    if (input.extras < 1) throw new Error('A wide must include at least 1 extra run');
    if (input.batsmanRuns !== 0) throw new Error('Batsman runs cannot be scored off a wide');
  } else if (input.extraType === 'no_ball') {
    if (input.isLegal) throw new Error('A no-ball delivery cannot be legal');
    if (input.extras < 1) throw new Error('A no-ball must include at least 1 extra run');
  } else if (input.extraType === 'bye' || input.extraType === 'leg_bye') {
    if (!input.isLegal) throw new Error(`${input.extraType} deliveries must be legal`);
    if (input.batsmanRuns !== 0) throw new Error(`Batsman runs cannot be credited on a ${input.extraType}`);
    if (input.extras < 1) throw new Error(`A ${input.extraType} must include at least 1 extra run`);
  } else {
    if (!input.isLegal) throw new Error('Normal deliveries must be legal');
    if (input.extras !== 0) throw new Error('Normal deliveries cannot have extras');
  }
}

export function isBowlerWicket(wicketType: string | null): boolean {
  if (!wicketType) return false;
  const nonBowlerDismissals = new Set(['run_out', 'retired_hurt', 'obstructing_field', 'timed_out']);
  return !nonBowlerDismissals.has(wicketType.toLowerCase());
}

export function isInningsComplete(
  balls: ScoringBallInput[],
  oversPerInnings: number,
  targetRuns: number | null = null
): boolean {
  let wickets = 0;
  let legalBalls = 0;
  let totalRuns = 0;
  for (const ball of balls) {
    totalRuns += ball.runs;
    if (ball.isWicket) wickets += 1;
    if (ball.isLegal) legalBalls += 1;
  }

  if (wickets >= MAX_WICKETS) return true;
  if (legalBalls >= oversPerInnings * BALLS_PER_OVER) return true;
  if (targetRuns !== null && totalRuns >= targetRuns) return true;
  return false;
}

export function computeInningsSummary(
  balls: ScoringBallInput[],
  innings: number,
  battingTeam: string,
  bowlingTeam: string,
  oversPerInnings: number,
  targetRuns: number | null = null
): InningsSummary {
  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;
  const extras: ExtrasBreakdown = {
    total: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
  };

  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();

  const ensureBatter = (name: string): BatterStats => {
    let entry = batterMap.get(name);
    if (!entry) {
      entry = {
        name,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: null,
      };
      batterMap.set(name, entry);
    }
    return entry;
  };

  const ensureBowler = (name: string): BowlerStats => {
    let entry = bowlerMap.get(name);
    if (!entry) {
      entry = {
        name,
        legalBalls: 0,
        overs: '0.0',
        runsConceded: 0,
        wickets: 0,
        economy: 0,
        wides: 0,
        noBalls: 0,
      };
      bowlerMap.set(name, entry);
    }
    return entry;
  };

  for (const ball of balls) {
    totalRuns += ball.runs;
    if (ball.isLegal) {
      legalBalls += 1;
    }
    if (ball.isWicket) {
      wickets += 1;
    }

    extras.total += ball.extras;
    if (ball.extraType === 'wide') extras.wides += ball.extras;
    if (ball.extraType === 'no_ball') extras.noBalls += ball.extras;
    if (ball.extraType === 'bye') extras.byes += ball.extras;
    if (ball.extraType === 'leg_bye') extras.legByes += ball.extras;

    // Batter stats: wides do NOT count as balls faced; no-balls DO count as balls faced.
    const batter = ensureBatter(ball.batter);
    batter.runs += ball.batsmanRuns;
    if (ball.extraType !== 'wide') {
      batter.ballsFaced += 1;
    }
    if (ball.batsmanRuns === 4) batter.fours += 1;
    if (ball.batsmanRuns === 6) batter.sixes += 1;
    if (ball.isWicket) {
      batter.isOut = true;
      batter.dismissal = ball.wicketType ?? 'out';
    }

    // Bowler stats: byes and leg-byes do NOT count against bowler's runs conceded.
    const bowler = ensureBowler(ball.bowler);
    if (ball.isLegal) {
      bowler.legalBalls += 1;
    }
    if (ball.extraType === 'wide') {
      bowler.runsConceded += ball.extras;
      bowler.wides += 1;
    } else if (ball.extraType === 'no_ball') {
      bowler.runsConceded += ball.batsmanRuns + ball.extras;
      bowler.noBalls += 1;
    } else if (ball.extraType === 'bye' || ball.extraType === 'leg_bye') {
      // Byes and leg-byes are not charged to the bowler.
    } else {
      bowler.runsConceded += ball.batsmanRuns;
    }
    if (ball.isWicket && isBowlerWicket(ball.wicketType)) {
      bowler.wickets += 1;
    }
  }

  const batsmen = Array.from(batterMap.values()).map((b) => ({
    ...b,
    strikeRate: calculateStrikeRate(b.runs, b.ballsFaced),
  }));

  const bowlers = Array.from(bowlerMap.values()).map((bw) => ({
    ...bw,
    overs: formatOvers(bw.legalBalls),
    economy: calculateRunRate(bw.runsConceded, bw.legalBalls),
  }));

  const isComplete =
    wickets >= MAX_WICKETS ||
    legalBalls >= oversPerInnings * BALLS_PER_OVER ||
    (targetRuns !== null && totalRuns >= targetRuns);

  return {
    innings,
    battingTeam,
    bowlingTeam,
    totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(totalRuns, legalBalls),
    extras,
    isComplete,
    recentDeliveries: balls.slice(-6),
    batsmen,
    bowlers,
  };
}

export function computeMatchScoreboard(
  allBallsInCycle: ScoringBallInput[],
  match: MatchMeta
): MatchScoreboard {
  const ordered = [...allBallsInCycle].sort((a, b) => a.seq - b.seq);
  const innings1Balls = ordered.filter((b) => b.innings === 1);
  const innings2Balls = ordered.filter((b) => b.innings === 2);

  const firstInnings = computeInningsSummary(
    innings1Balls,
    1,
    match.homeTeam,
    match.awayTeam,
    match.oversPerInnings,
    null
  );

  const hasSecondInnings = match.currentInnings === 2 || innings2Balls.length > 0;
  const target = firstInnings.isComplete || hasSecondInnings ? firstInnings.totalRuns + 1 : null;

  const secondInnings = hasSecondInnings
    ? computeInningsSummary(
        innings2Balls,
        2,
        match.awayTeam,
        match.homeTeam,
        match.oversPerInnings,
        target
      )
    : null;

  const active = secondInnings ?? firstInnings;
  const activeBalls = secondInnings ? innings2Balls : innings1Balls;
  const lastBall = activeBalls.length > 0 ? activeBalls[activeBalls.length - 1] : null;

  const currentOver = active.isComplete
    ? Math.max(1, Math.ceil(active.legalBalls / BALLS_PER_OVER))
    : Math.floor(active.legalBalls / BALLS_PER_OVER) + 1;

  let result: string | null = null;
  let requiredRuns: number | null = null;
  if (secondInnings && target !== null) {
    if (secondInnings.totalRuns >= target) {
      const wicketsRemaining = Math.max(0, MAX_WICKETS - secondInnings.wickets);
      result = `${match.awayTeam} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}`;
      requiredRuns = 0;
    } else if (secondInnings.isComplete) {
      if (secondInnings.totalRuns === firstInnings.totalRuns) {
        result = 'Match tied';
      } else {
        const margin = firstInnings.totalRuns - secondInnings.totalRuns;
        result = `${match.homeTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
      }
      requiredRuns = Math.max(0, target - secondInnings.totalRuns);
    } else {
      requiredRuns = Math.max(0, target - secondInnings.totalRuns);
    }
  }

  return {
    matchId: match.id,
    name: match.name,
    homeTeam: match.homeTeam,
    awayTeam: match.awayTeam,
    status: match.status,
    cycleNumber: match.cycleNumber,
    lastSeq: match.lastSeq,
    oversPerInnings: match.oversPerInnings,
    currentInnings: active.innings,
    currentOver,
    battingTeam: active.battingTeam,
    bowlingTeam: active.bowlingTeam,
    totalRuns: active.totalRuns,
    wickets: active.wickets,
    legalBalls: active.legalBalls,
    overs: active.overs,
    runRate: active.runRate,
    extras: active.extras,
    target,
    requiredRuns,
    result,
    recentDeliveries: active.recentDeliveries,
    batsmen: active.batsmen,
    bowlers: active.bowlers,
    currentBatter: lastBall?.batter ?? null,
    currentBowler: lastBall?.bowler ?? null,
    firstInnings,
    secondInnings,
  };
}
