import express, { Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env';
import { prisma } from './db/prisma';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { AiClient } from './modules/ai/ai.client';
import { createAiRouter } from './modules/ai/ai.routes';
import { AskMatchService } from './modules/ai/ask.service';
import { PrismaCommentaryRepository } from './modules/ai/commentary.repository';
import { CommentaryService } from './modules/ai/commentary.service';
import { ModerationService } from './modules/ai/moderation.service';
import { PrismaAuthRepository } from './modules/auth/auth.repository';
import { createAuthRouter } from './modules/auth/auth.routes';
import { AuthService } from './modules/auth/auth.service';
import { PrismaChatRepository } from './modules/chat/chat.repository';
import { createChatRouter } from './modules/chat/chat.routes';
import { ChatService } from './modules/chat/chat.service';
import { PrismaMatchRepository } from './modules/matches/matches.repository';
import { createMatchesRouter } from './modules/matches/matches.routes';
import { MatchService } from './modules/matches/matches.service';
import { PrismaPredictionsRepository } from './modules/predictions/predictions.repository';
import { createPredictionsRouter } from './modules/predictions/predictions.routes';
import { PredictionsService } from './modules/predictions/predictions.service';
import { SimulatorService } from './modules/simulator/simulator.service';

export interface AppDependencies {
  authService?: AuthService;
  matchService?: MatchService;
  simulatorService?: SimulatorService;
  predictionsService?: PredictionsService;
  chatService?: ChatService;
  askMatchService?: AskMatchService;
  commentaryService?: CommentaryService;
}

export function createApp(deps: AppDependencies = {}): Express {
  const app = express();
  app.set('trust proxy', 1);

  const aiClient = new AiClient();
  const authService = deps.authService ?? new AuthService(new PrismaAuthRepository(prisma));
  const matchService = deps.matchService ?? new MatchService(new PrismaMatchRepository(prisma));
  const simulatorService =
    deps.simulatorService ??
    new SimulatorService(matchService, { defaultIntervalMs: env.SIMULATOR_INTERVAL_MS });
  const predictionsService =
    deps.predictionsService ??
    new PredictionsService(new PrismaPredictionsRepository(prisma), matchService);
  const chatService =
    deps.chatService ??
    new ChatService(
      new PrismaChatRepository(prisma),
      matchService,
      new ModerationService(aiClient)
    );
  const commentaryService =
    deps.commentaryService ??
    new CommentaryService(new PrismaCommentaryRepository(prisma), matchService, aiClient);
  const askMatchService = deps.askMatchService ?? new AskMatchService(matchService, aiClient);

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(',').map((origin) => origin.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.use('/api/auth', createAuthRouter(authService));
  app.use('/api/matches', createMatchesRouter(matchService, simulatorService, authService));
  app.use('/api/matches/:id', createPredictionsRouter(predictionsService, authService));
  app.use('/api/matches/:id', createChatRouter(chatService, authService));
  app.use('/api/matches/:id', createAiRouter(askMatchService, commentaryService, matchService));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
