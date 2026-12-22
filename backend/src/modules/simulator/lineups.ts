import { BALLS_PER_OVER, MAX_WICKETS } from '../scoring/scoring.engine';
import { ScoringBallInput } from '../scoring/scoring.types';

export interface TeamLineup {
  batters: string[];
  bowlers: string[];
}

const TEAM_LINEUPS: Record<string, TeamLineup> = {
  India: {
    batters: [
      'Rohit Sharma',
      'Shubman Gill',
      'Virat Kohli',
      'Suryakumar Yadav',
      'Rishabh Pant',
      'Hardik Pandya',
      'Ravindra Jadeja',
      'Axar Patel',
      'Kuldeep Yadav',
      'Jasprit Bumrah',
      'Mohammed Siraj',
    ],
    bowlers: [
      'Jasprit Bumrah',
      'Mohammed Siraj',
      'Hardik Pandya',
      'Axar Patel',
      'Kuldeep Yadav',
      'Ravindra Jadeja',
    ],
  },
  Australia: {
    batters: [
      'Travis Head',
      'David Warner',
      'Mitchell Marsh',
      'Steve Smith',
      'Glenn Maxwell',
      'Marcus Stoinis',
      'Josh Inglis',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood',
    ],
    bowlers: [
      'Mitchell Starc',
      'Josh Hazlewood',
      'Pat Cummins',
      'Adam Zampa',
      'Glenn Maxwell',
      'Marcus Stoinis',
    ],
  },
};

export function getTeamLineup(teamName: string): TeamLineup {
  const known = TEAM_LINEUPS[teamName];
  if (known) return known;

  const prefix = teamName.trim().split(/\s+/)[0] || 'Team';
  const batters = Array.from({ length: 11 }, (_, idx) => `${prefix} Batter ${idx + 1}`);
  const bowlers = [
    `${prefix} Batter 10`,
    `${prefix} Batter 11`,
    `${prefix} Batter 8`,
    `${prefix} Batter 9`,
    `${prefix} Batter 6`,
  ];
  return { batters, bowlers };
}

export interface NextActors {
  striker: string;
  nonStriker: string;
  bowler: string;
  legalBallsBefore: number;
}

function oddRunsRotated(ball: ScoringBallInput): boolean {
  if (ball.extraType === 'wide') {
    return (ball.extras - 1) % 2 === 1;
  }
  if (ball.extraType === 'bye' || ball.extraType === 'leg_bye') {
    return ball.extras % 2 === 1;
  }
  return ball.batsmanRuns % 2 === 1;
}

/**
 * Deterministically reconstructs striker, non-striker, and next bowler from innings deliveries.
 */
export function resolveNextActors(
  inningsBalls: ScoringBallInput[],
  battingTeam: string,
  bowlingTeam: string
): NextActors {
  const battingLineup = getTeamLineup(battingTeam).batters;
  const bowlingLineup = getTeamLineup(bowlingTeam).bowlers;

  let striker = battingLineup[0];
  let nonStriker = battingLineup[1];
  let nextBatterIdx = 2;
  let legalBallsBefore = 0;

  for (const ball of inningsBalls) {
    if (ball.isLegal) {
      legalBallsBefore += 1;
    }

    if (ball.isWicket) {
      const replacement = battingLineup[nextBatterIdx] ?? `Tailender ${nextBatterIdx + 1}`;
      nextBatterIdx += 1;
      if (ball.batter === nonStriker && nextBatterIdx <= MAX_WICKETS + 1) {
        nonStriker = replacement;
      } else {
        striker = replacement;
      }
    }

    if (oddRunsRotated(ball)) {
      const prevStriker = striker;
      striker = nonStriker;
      nonStriker = prevStriker;
    }

    if (ball.isLegal && ball.ballNumber === BALLS_PER_OVER) {
      const prevStriker = striker;
      striker = nonStriker;
      nonStriker = prevStriker;
    }
  }

  const upcomingOverIndex = Math.floor(legalBallsBefore / BALLS_PER_OVER);
  const bowler = bowlingLineup[upcomingOverIndex % bowlingLineup.length];

  return {
    striker,
    nonStriker,
    bowler,
    legalBallsBefore,
  };
}
