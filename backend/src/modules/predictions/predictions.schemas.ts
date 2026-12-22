import { z } from 'zod';

export const ALLOWED_BUCKETS = ['0-5', '6-10', '11+'] as const;

export const createPredictionSchema = z.object({
  innings: z.number().int().min(1, 'innings must be 1 or 2').max(2, 'innings must be 1 or 2'),
  over: z.number().int().min(1, 'over must be at least 1').max(50, 'over is out of range'),
  bucket: z.enum(ALLOWED_BUCKETS, {
    errorMap: () => ({ message: 'bucket must be one of: 0-5, 6-10, 11+' }),
  }),
});

export type CreatePredictionInput = z.infer<typeof createPredictionSchema>;
