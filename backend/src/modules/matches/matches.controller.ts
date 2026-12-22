import { Request, Response } from 'express';
import { AppError } from '../../middleware/errorHandler';
import { SimulatorService } from '../simulator/simulator.service';
import { ballsSinceQuerySchema, simulateRequestSchema } from './matches.schemas';
import { MatchService } from './matches.service';

export function createMatchesController(
  matchService: MatchService,
  simulatorService: SimulatorService
) {
  return {
    async listMatches(_req: Request, res: Response) {
      const matches = await matchService.listMatches();
      res.status(200).json({ matches });
    },

    async getBalls(req: Request, res: Response) {
      const matchId = String(req.params.id);
      const parsedQuery = ballsSinceQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        throw new AppError(
          400,
          'Invalid query parameters',
          'VALIDATION_ERROR',
          parsedQuery.error.flatten().fieldErrors
        );
      }

      const balls = await matchService.getBallsSince(matchId, parsedQuery.data.since);
      res.status(200).json({ balls });
    },

    async getScoreboard(req: Request, res: Response) {
      const matchId = String(req.params.id);
      const scoreboard = await matchService.getScoreboard(matchId);
      res.status(200).json({ scoreboard });
    },

    async simulate(req: Request, res: Response) {
      const matchId = String(req.params.id);
      const match = await matchService.getMatchById(matchId);
      if (!match) {
        throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
      }

      const parsedBody = simulateRequestSchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        throw new AppError(
          400,
          'Validation failed',
          'VALIDATION_ERROR',
          parsedBody.error.flatten().fieldErrors
        );
      }

      const { action, intervalMs } = parsedBody.data;

      if (action === 'stop') {
        const result = simulatorService.stop(matchId);
        res.status(200).json({
          matchId,
          status: result.stopped ? 'stopped' : 'not_running',
          simulator: result.simulator,
        });
        return;
      }

      if (action === 'step') {
        const emitted = await simulatorService.emitOne(matchId);
        res.status(201).json({
          matchId,
          status: 'stepped',
          ball: emitted.ball,
          overCompleted: emitted.overCompleted,
          inningsCompleted: emitted.inningsCompleted,
          cycleStarted: emitted.cycleStarted,
        });
        return;
      }

      const startResult = simulatorService.start(matchId, intervalMs);
      res.status(200).json({
        matchId,
        status: startResult.status,
        simulator: startResult.simulator,
      });
    },
  };
}
