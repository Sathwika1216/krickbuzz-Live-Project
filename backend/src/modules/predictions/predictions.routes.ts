import { Router } from 'express';
import { createRequireAuth } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import { AuthService } from '../auth/auth.service';
import { createPredictionsController } from './predictions.controller';
import { createPredictionSchema } from './predictions.schemas';
import { PredictionsService } from './predictions.service';

export function createPredictionsRouter(
  predictionsService: PredictionsService,
  authService: AuthService
): Router {
  const router = Router({ mergeParams: true });
  const controller = createPredictionsController(predictionsService);
  const requireAuth = createRequireAuth(authService);

  router.post('/predictions', requireAuth, validateBody(createPredictionSchema), controller.create);
  router.get('/predictions/me', requireAuth, controller.myPredictions);
  router.get('/leaderboard', controller.leaderboard);

  return router;
}
