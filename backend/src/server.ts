import http from 'http';
import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { prisma } from './db/prisma';

const app = createApp();
const server = http.createServer(app);

server.listen(env.PORT, () => {
  logger.info('Krikbuzz Live backend listening', { port: env.PORT, env: env.NODE_ENV });
});

async function shutdown(signal: string) {
  logger.info('Graceful shutdown initiated', { signal });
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
