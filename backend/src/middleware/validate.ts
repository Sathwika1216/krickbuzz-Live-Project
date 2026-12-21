import { Request, Response, NextFunction } from 'express';
import { ZodTypeAny } from 'zod';
import { AppError } from './errorHandler';

export function validateBody<T extends ZodTypeAny>(schema: T) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      next(
        new AppError(400, 'Validation failed', 'VALIDATION_ERROR', result.error.flatten().fieldErrors)
      );
      return;
    }
    req.body = result.data;
    next();
  };
}
