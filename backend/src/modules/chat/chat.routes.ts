import { Router } from 'express';
import { createRequireAuth } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import { AuthService } from '../auth/auth.service';
import { createChatController } from './chat.controller';
import { postChatSchema } from './chat.schemas';
import { ChatService } from './chat.service';

export function createChatRouter(chatService: ChatService, authService: AuthService): Router {
  const router = Router({ mergeParams: true });
  const controller = createChatController(chatService);
  const requireAuth = createRequireAuth(authService);

  router.get('/chat', controller.listMessages);
  router.post('/chat', requireAuth, validateBody(postChatSchema), controller.postMessage);

  return router;
}
