import { Router } from 'express';
import { createRequireAuth } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import { createAuthController } from './auth.controller';
import { loginSchema, signupSchema } from './auth.schemas';
import { AuthService } from './auth.service';

export function createAuthRouter(authService: AuthService): Router {
  const router = Router();
  const controller = createAuthController(authService);
  const requireAuth = createRequireAuth(authService);

  router.post('/signup', validateBody(signupSchema), controller.signup);
  router.post('/login', validateBody(loginSchema), controller.login);
  router.get('/me', requireAuth, controller.me);

  return router;
}
