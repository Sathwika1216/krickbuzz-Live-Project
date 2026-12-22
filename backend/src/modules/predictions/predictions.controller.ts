import { Request, Response } from 'express';
import { AppError } from '../../middleware/errorHandler';
import { CreatePredictionInput } from './predictions.schemas';
import { PredictionsService } from './predictions.service';

export function createPredictionsController(predictionsService: PredictionsService) {
  return {
    async create(req: Request, res: Response) {
      if (!req.user) {
        throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
      }

      const matchId = String(req.params.id);
      const body = req.body as CreatePredictionInput;

      const prediction = await predictionsService.submitPrediction({
        userId: req.user.id,
        matchId,
        innings: body.innings,
        over: body.over,
        bucket: body.bucket,
      });

      res.status(201).json({ prediction });
    },

    async leaderboard(req: Request, res: Response) {
      const matchId = String(req.params.id);
      const leaderboard = await predictionsService.getLeaderboard(matchId);
      res.status(200).json({ leaderboard });
    },

    async myPredictions(req: Request, res: Response) {
      if (!req.user) {
        throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
      }
      const matchId = String(req.params.id);
      const predictions = await predictionsService.getUserPredictions(matchId, req.user.id);
      res.status(200).json({ predictions });
    },
  };
}
