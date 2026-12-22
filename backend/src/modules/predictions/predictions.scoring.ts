import { BucketValue } from './predictions.types';

const BUCKET_INDEX: Record<BucketValue, number> = {
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
};

export const EXACT_MATCH_POINTS = 10;
export const ADJACENT_BUCKET_POINTS = 3;
export const WRONG_BUCKET_POINTS = 0;

/**
 * Classifies total runs scored in an over into the prediction bucket.
 */
export function getBucketForRuns(runs: number): BucketValue {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/**
 * Scores a fan's bucket prediction against actual runs scored in the over.
 * - Exact bucket: 10 points
 * - Adjacent bucket (0-5 <-> 6-10, 6-10 <-> 11+): 3 points
 * - Non-adjacent bucket (0-5 <-> 11+): 0 points
 */
export function scorePrediction(predicted: BucketValue, actualRuns: number): number {
  const actualBucket = getBucketForRuns(actualRuns);
  const distance = Math.abs(BUCKET_INDEX[predicted] - BUCKET_INDEX[actualBucket]);
  if (distance === 0) return EXACT_MATCH_POINTS;
  if (distance === 1) return ADJACENT_BUCKET_POINTS;
  return WRONG_BUCKET_POINTS;
}
