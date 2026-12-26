import http from 'http';
import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { prisma } from './db/prisma';
import { AiClient } from './modules/ai/ai.client';
import { AskMatchService } from './modules/ai/ask.service';
import { PrismaCommentaryRepository } from './modules/ai/commentary.repository';
import { CommentaryService } from './modules/ai/commentary.service';
import { ModerationService } from './modules/ai/moderation.service';
import { PrismaAuthRepository } from './modules/auth/auth.repository';
import { AuthService } from './modules/auth/auth.service';
import { PrismaChatRepository } from './modules/chat/chat.repository';
import { ChatService } from './modules/chat/chat.service';
import { PrismaMatchRepository } from './modules/matches/matches.repository';
import { DEMO_MATCH_ID, MatchService } from './modules/matches/matches.service';
import { PrismaPredictionsRepository } from './modules/predictions/predictions.repository';
import { PredictionsService } from './modules/predictions/predictions.service';
import { RealtimeHub, WS_PATH } from './modules/realtime/realtime.hub';
import { SimulatorService } from './modules/simulator/simulator.service';

const aiClient = new AiClient();
const moderationService = new ModerationService(aiClient);
const authService = new AuthService(new PrismaAuthRepository(prisma));
const matchService = new MatchService(new PrismaMatchRepository(prisma));
const predictionsService = new PredictionsService(
  new PrismaPredictionsRepository(prisma),
  matchService
);
const chatService = new ChatService(
  new PrismaChatRepository(prisma),
  matchService,
  moderationService
);
const commentaryService = new CommentaryService(
  new PrismaCommentaryRepository(prisma),
  matchService,
  aiClient
);
const askMatchService = new AskMatchService(matchService, aiClient);
const simulatorService = new SimulatorService(matchService, {
  defaultIntervalMs: env.SIMULATOR_INTERVAL_MS,
});

const app = createApp({
  authService,
  matchService,
  simulatorService,
  predictionsService,
  chatService,
  askMatchService,
  commentaryService,
});
const server = http.createServer(app);
const realtimeHub = new RealtimeHub(server, matchService, {
  corsOrigin: env.CORS_ORIGIN,
});

// Automatically finalize predictions when an over/innings finishes and push leaderboard updates.
predictionsService.attachToMatchService();
predictionsService.onLeaderboardUpdated((matchId, payload) => {
  realtimeHub.emitToMatch(matchId, 'leaderboard', payload);
});

// Broadcast approved and persisted fan chat messages to the match room.
chatService.onMessagePublished((matchId, payload) => {
  realtimeHub.emitToMatch(matchId, 'chat', payload);
});

// Generate AI commentary asynchronously after persistence/broadcast (never blocks live feed).
commentaryService.attachToMatchService();
commentaryService.onCommentaryPublished((matchId, payload) => {
  realtimeHub.emitToMatch(matchId, 'commentary', payload);
});

async function autoStartDemoSimulator() {
  if (!env.SIMULATOR_AUTO_START) {
    logger.info('Demo simulator auto-start disabled');
    return;
  }

  try {
    const demo = await matchService.getMatchById(DEMO_MATCH_ID);
    if (!demo) {
      logger.warn('Demo match not found in database; run seed script before auto-start', {
        matchId: DEMO_MATCH_ID,
      });
      return;
    }

    const result = simulatorService.start(DEMO_MATCH_ID, env.SIMULATOR_INTERVAL_MS);
    logger.info('Demo simulator initialization complete', {
      status: result.status,
      intervalMs: result.simulator.intervalMs,
    });
  } catch (err) {
    logger.warn('Could not auto-start demo simulator (database unavailable?)', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

server.listen(env.PORT, () => {
  logger.info('Krikbuzz Live backend listening', {
    port: env.PORT,
    env: env.NODE_ENV,
    wsPath: WS_PATH,
  });
  void commentaryService.backfillRecentCommentary().then(
    (count) => logger.info('Recent ball commentary backfill completed', { processed: count }),
    (err) =>
      logger.error('Recent ball commentary backfill failed', {
        error: err instanceof Error ? err.message : String(err),
      })
  );
  void autoStartDemoSimulator();
});

async function shutdown(signal: string) {
  logger.info('Graceful shutdown initiated', { signal });
  simulatorService.stopAll();
  await realtimeHub.close();
  server.close(async () => {
    await prisma.$disconnect();
    logger.info('Shutdown complete');
    process.exit(0);
  });

  setTimeout(() => {
    logger.warn('Forced shutdown after timeout');
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
