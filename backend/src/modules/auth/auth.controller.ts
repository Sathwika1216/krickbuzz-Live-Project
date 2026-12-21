import { Request, Response } from 'express';
import { AppError } from '../../middleware/errorHandler';
import { LoginInput, SignupInput } from './auth.schemas';
import { AuthService } from './auth.service';

export function createAuthController(authService: AuthService) {
  return {
    async signup(req: Request, res: Response) {
      const result = await authService.signup(req.body as SignupInput);
      res.status(201).json(result);
    },

    async login(req: Request, res: Response) {
      const result = await authService.login(req.body as LoginInput);
      res.status(200).json(result);
    },

    me(req: Request, res: Response) {
      if (!req.user) {
        throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
      }
      res.status(200).json({ user: req.user });
    },
  };
}
