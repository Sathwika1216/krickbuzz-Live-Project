import { z } from 'zod';

export const simulateRequestSchema = z.object({
  action: z.enum(['start', 'stop', 'step']).default('start'),
  intervalMs: z.number().int().min(500).max(3000).optional(),
});

export const ballsSinceQuerySchema = z.object({
  since: z
    .string()
    .optional()
    .transform((val) => {
      if (val === undefined || val === '') return 0;
      if (!/^\d+$/.test(val)) {
        return Number.NaN;
      }
      return Number(val);
    })
    .refine((num) => Number.isSafeInteger(num) && num >= 0, {
      message: 'since must be a non-negative integer',
    }),
});

export type SimulateRequestInput = z.infer<typeof simulateRequestSchema>;
