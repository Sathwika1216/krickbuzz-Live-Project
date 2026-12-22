import { Router } from 'express';
import { createRequireAuth, requireRole } from '../../middleware/auth';
import { AuthService } from '../auth/auth.service';
import { SimulatorService } from '../simulator/simulator.service';
import { createMatchesController } from './matches.controller';
import { MatchService } from './matches.service';

export function createMatchesRouter(
  matchService: MatchService,
  simulatorService: SimulatorService,
  authService: AuthService
): Router {
  const router = Router();
  const controller = createMatchesController(matchService, simulatorService);
  const requireAuth = createRequireAuth(authService);

  router.get('/', controller.listMatches);
  router.get('/:id/balls', controller.getBalls);
  router.get('/:id/scoreboard', controller.getScoreboard);
  router.post('/:id/simulate', requireAuth, requireRole('admin'), controller.simulate);

  return router;
}
