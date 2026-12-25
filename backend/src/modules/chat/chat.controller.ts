import { Request, Response } from 'express';
import { AppError } from '../../middleware/errorHandler';
import { PostChatInput } from './chat.schemas';
import { ChatService, RateLimitError } from './chat.service';

export function createChatController(chatService: ChatService) {
  return {
    async listMessages(req: Request, res: Response) {
      const matchId = String(req.params.id);
      const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
      const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
      const messages = await chatService.getRecentMessages(matchId, limit);
      res.status(200).json({ messages });
    },

    async postMessage(req: Request, res: Response) {
      if (!req.user) {
        throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
      }

      const matchId = String(req.params.id);
      const { text } = req.body as PostChatInput;

      try {
        const message = await chatService.postMessage({
          matchId,
          userId: req.user.id,
          text,
        });
        res.status(201).json({ message });
      } catch (err) {
        if (err instanceof RateLimitError) {
          res.setHeader('Retry-After', String(err.retryAfterSeconds));
        }
        throw err;
      }
    },
  };
}
