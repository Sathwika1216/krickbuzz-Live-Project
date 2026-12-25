import { Router } from 'express';
import { validateBody } from '../../middleware/validate';
import { MatchService } from '../matches/matches.service';
import { createAiController } from './ai.controller';
import { askMatchSchema } from './ai.schemas';
import { AskMatchService } from './ask.service';
import { CommentaryService } from './commentary.service';

export function createAiRouter(
  askMatchService: AskMatchService,
  commentaryService: CommentaryService,
  matchService: MatchService
): Router {
  const router = Router({ mergeParams: true });
  const controller = createAiController(askMatchService, commentaryService, matchService);

  router.post('/ask', validateBody(askMatchSchema), controller.ask);
  router.get('/commentary', controller.listCommentary);

  return router;
}
