import { z } from 'zod';

export const askMatchSchema = z.object({
  question: z
    .string({ required_error: 'question is required' })
    .trim()
    .min(2, 'Question is too short')
    .max(300, 'Question must be at most 300 characters'),
});

export type AskMatchInput = z.infer<typeof askMatchSchema>;
