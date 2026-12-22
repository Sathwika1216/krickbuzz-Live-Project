import { ExtraType } from '../scoring/scoring.types';

export interface SimulatedOutcome {
  runs: number;
  batsmanRuns: number;
  extras: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
}

interface WeightedEntry {
  weight: number;
  build: (rng: () => number) => SimulatedOutcome;
}

const WICKET_TYPES = [
  { type: 'caught', weight: 45 },
  { type: 'bowled', weight: 22 },
  { type: 'lbw', weight: 15 },
  { type: 'run_out', weight: 8 },
  { type: 'stumped', weight: 5 },
  { type: 'caught_and_bowled', weight: 5 },
] as const;

function pickWicketType(rng: () => number): string {
  const total = WICKET_TYPES.reduce((sum, entry) => sum + entry.weight, 0);
  let cursor = rng() * total;
  for (const entry of WICKET_TYPES) {
    cursor -= entry.weight;
    if (cursor < 0) return entry.type;
  }
  return 'caught';
}

/**
 * Realistic T20 weighted delivery distribution (sums to 100):
 * - Dot ball (0):      32%
 * - Single (1):        31%
 * - Double (2):         8%
 * - Triple (3):         1%
 * - Four (4):          11%
 * - Six (6):            5%
 * - Wide (1 extra):     4%
 * - No-ball (1 + bat):  2%
 * - Bye / Leg-bye:      2%
 * - Wicket:             4%
 */
export const OUTCOME_WEIGHTS: readonly WeightedEntry[] = [
  {
    weight: 32,
    build: () => ({
      runs: 0,
      batsmanRuns: 0,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    }),
  },
  {
    weight: 31,
    build: () => ({
      runs: 1,
      batsmanRuns: 1,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    }),
  },
  {
    weight: 8,
    build: () => ({
      runs: 2,
      batsmanRuns: 2,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    }),
  },
  {
    weight: 1,
    build: () => ({
      runs: 3,
      batsmanRuns: 3,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    }),
  },
  {
    weight: 11,
    build: () => ({
      runs: 4,
      batsmanRuns: 4,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    }),
  },
  {
    weight: 5,
    build: () => ({
      runs: 6,
      batsmanRuns: 6,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    }),
  },
  {
    weight: 4,
    build: (rng) => {
      const extraRuns = rng() < 0.9 ? 1 : 2;
      return {
        runs: extraRuns,
        batsmanRuns: 0,
        extras: extraRuns,
        extraType: 'wide',
        isLegal: false,
        isWicket: false,
        wicketType: null,
      };
    },
  },
  {
    weight: 2,
    build: (rng) => {
      const r = rng();
      const bat = r < 0.45 ? 0 : r < 0.75 ? 1 : r < 0.9 ? 4 : 6;
      return {
        runs: bat + 1,
        batsmanRuns: bat,
        extras: 1,
        extraType: 'no_ball',
        isLegal: false,
        isWicket: false,
        wicketType: null,
      };
    },
  },
  {
    weight: 2,
    build: (rng) => {
      const extraType: ExtraType = rng() < 0.65 ? 'leg_bye' : 'bye';
      const extraRuns = rng() < 0.85 ? 1 : 2;
      return {
        runs: extraRuns,
        batsmanRuns: 0,
        extras: extraRuns,
        extraType,
        isLegal: true,
        isWicket: false,
        wicketType: null,
      };
    },
  },
  {
    weight: 4,
    build: (rng) => ({
      runs: 0,
      batsmanRuns: 0,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: true,
      wicketType: pickWicketType(rng),
    }),
  },
];

export const TOTAL_OUTCOME_WEIGHT = OUTCOME_WEIGHTS.reduce((sum, entry) => sum + entry.weight, 0);

export function generateOutcome(rng: () => number = Math.random): SimulatedOutcome {
  let cursor = rng() * TOTAL_OUTCOME_WEIGHT;
  for (const entry of OUTCOME_WEIGHTS) {
    cursor -= entry.weight;
    if (cursor < 0) {
      return entry.build(rng);
    }
  }
  return OUTCOME_WEIGHTS[0].build(rng);
}
