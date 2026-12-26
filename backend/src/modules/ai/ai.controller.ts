import { Request, Response } from 'express';
import { AppError } from '../../middleware/errorHandler';
import { MatchService } from '../matches/matches.service';
import { AskMatchInput } from './ai.schemas';
import { AskMatchService, AskRateLimitError } from './ask.service';
import { CommentaryService } from './commentary.service';

export function createAiController(
  askMatchService: AskMatchService,
  commentaryService: CommentaryService,
  matchService: MatchService
) {
  return {
    async ask(req: Request, res: Response) {
      const matchId = String(req.params.id);
      const { question } = req.body as AskMatchInput;
      try {
        const result = await askMatchService.ask(matchId, question, req.ip ?? 'unknown');
        res.status(200).json(result);
      } catch (err) {
        if (err instanceof AskRateLimitError) {
          res.setHeader('Retry-After', String(err.retryAfterSeconds));
        }
        throw err;
      }
    },

    async listCommentary(req: Request, res: Response) {
      const matchId = String(req.params.id);
      const match = await matchService.getMatchById(matchId);
      if (!match) {
        throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
      }
      const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
      const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
      const commentary = await commentaryService.getMatchCommentary(matchId, limit);
      res.status(200).json({ commentary });
    },
  };
}
