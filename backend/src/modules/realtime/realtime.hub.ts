import http from 'http';
import { Server as SocketIOServer, Socket } from 'socket.io';
import { logger } from '../../config/logger';
import { MatchService } from '../matches/matches.service';
import { PersistedBallResult } from '../matches/matches.types';
import {
  BallBroadcastMessage,
  toBallBroadcastMessageFromBall,
  toBallBroadcastMessageFromResult,
} from './realtime.types';

export const WS_PATH = '/ws';
const DEFAULT_GAP_FLUSH_MS = 200;

interface SocketReplayState {
  socket: Socket;
  buffer: BallBroadcastMessage[];
  highWatermark: number;
}

interface LiveSocketState {
  socket: Socket;
  lastSentSeq: number;
}

interface MatchChannel {
  matchId: string;
  replaying: Map<string, SocketReplayState>;
  live: Map<string, LiveSocketState>;
  lastDispatchedSeq: number | null;
  pendingBySeq: Map<number, BallBroadcastMessage>;
  gapTimer: NodeJS.Timeout | null;
}

export interface RealtimeHubOptions {
  corsOrigin?: string | string[];
  gapFlushMs?: number;
}

function getQueryString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

export function parseSinceSeq(raw: unknown): number | null {
  const str = getQueryString(raw);
  if (str === undefined || str === '') {
    return 0;
  }
  if (!/^\d+$/.test(str)) {
    return null;
  }
  const num = Number(str);
  if (!Number.isSafeInteger(num) || num < 0) {
    return null;
  }
  return num;
}

export function matchRoomName(matchId: string): string {
  return `match:${matchId}`;
}

export class RealtimeHub {
  public readonly io: SocketIOServer;
  private readonly channels = new Map<string, MatchChannel>();
  private readonly gapFlushMs: number;
  private readonly unsubscribeBallPersisted: () => void;

  constructor(
    httpServer: http.Server,
    private readonly matchService: MatchService,
    options: RealtimeHubOptions = {}
  ) {
    this.gapFlushMs = options.gapFlushMs ?? DEFAULT_GAP_FLUSH_MS;

    const origins = options.corsOrigin
      ? Array.isArray(options.corsOrigin)
        ? options.corsOrigin
        : options.corsOrigin.split(',').map((o) => o.trim())
      : '*';

    this.io = new SocketIOServer(httpServer, {
      path: WS_PATH,
      cors: {
        origin: origins,
        credentials: true,
      },
      // Prefer WebSocket transport with HTTP long-polling fallback.
      transports: ['websocket', 'polling'],
      serveClient: false,
    });

    this.setupMiddleware();
    this.setupConnectionHandler();

    // Every persisted delivery is broadcast strictly after DB commit.
    this.unsubscribeBallPersisted = this.matchService.onBallPersisted((result) => {
      this.publishBallResult(result);
    });
  }

  private getOrCreateChannel(matchId: string): MatchChannel {
    let channel = this.channels.get(matchId);
    if (!channel) {
      channel = {
        matchId,
        replaying: new Map(),
        live: new Map(),
        lastDispatchedSeq: null,
        pendingBySeq: new Map(),
        gapTimer: null,
      };
      this.channels.set(matchId, channel);
    }
    return channel;
  }

  private setupMiddleware(): void {
    this.io.use(async (socket, next) => {
      try {
        const matchId = getQueryString(socket.handshake.query.matchId)?.trim();
        if (!matchId) {
          next(new Error('matchId query parameter is required'));
          return;
        }

        const sinceSeq = parseSinceSeq(socket.handshake.query.since);
        if (sinceSeq === null) {
          next(new Error('since query parameter must be a non-negative integer'));
          return;
        }

        const match = await this.matchService.getMatchById(matchId);
        if (!match) {
          next(new Error(`Match '${matchId}' not found`));
          return;
        }

        socket.data.matchId = matchId;
        socket.data.sinceSeq = sinceSeq;
        next();
      } catch (err) {
        next(err instanceof Error ? err : new Error('Handshake validation failed'));
      }
    });
  }

  private setupConnectionHandler(): void {
    this.io.on('connection', (socket) => {
      const matchId = socket.data.matchId as string;
      const sinceSeq = socket.data.sinceSeq as number;
      const channel = this.getOrCreateChannel(matchId);

      // STEP 1: Register socket as replaying BEFORE querying historical deliveries.
      // Any live delivery published while the DB query runs is buffered here.
      const replayState: SocketReplayState = {
        socket,
        buffer: [],
        highWatermark: sinceSeq,
      };
      channel.replaying.set(socket.id, replayState);

      socket.once('disconnect', () => {
        channel.replaying.delete(socket.id);
        channel.live.delete(socket.id);
        this.cleanupChannelIfIdle(channel);
      });

      void this.performReplayThenSubscribe(channel, replayState, sinceSeq);
    });
  }

  private async performReplayThenSubscribe(
    channel: MatchChannel,
    replayState: SocketReplayState,
    sinceSeq: number
  ): Promise<void> {
    const { socket } = replayState;

    try {
      // STEP 2: Query persisted missed balls in strictly ascending sequence order.
      const historicalBalls = await this.matchService.getBallsSince(channel.matchId, sinceSeq);

      // Client may have disconnected during the async DB query.
      if (!socket.connected || !channel.replaying.has(socket.id)) {
        return;
      }

      // STEPS 3–5 run synchronously with NO awaits in a single Node.js event-loop tick.
      // This guarantees zero gaps, zero duplicates, and strict ascending order.

      // STEP 3: Replay historical balls from DB.
      for (const ball of historicalBalls) {
        if (ball.seq > replayState.highWatermark) {
          replayState.highWatermark = ball.seq;
          socket.emit('ball', toBallBroadcastMessageFromBall(ball));
        }
      }

      // STEP 4: Drain any live deliveries buffered during the DB query, deduplicating by seq.
      if (replayState.buffer.length > 0) {
        const orderedBuffer = replayState.buffer.sort((a, b) => a.seq - b.seq);
        for (const msg of orderedBuffer) {
          if (msg.seq > replayState.highWatermark) {
            replayState.highWatermark = msg.seq;
            socket.emit('ball', msg);
          }
        }
        replayState.buffer.length = 0;
      }

      // STEP 5: Atomically transition socket from replaying -> live room subscriber.
      channel.replaying.delete(socket.id);
      channel.live.set(socket.id, {
        socket,
        lastSentSeq: replayState.highWatermark,
      });
      socket.data.lastSentSeq = replayState.highWatermark;
      socket.join(matchRoomName(channel.matchId));
    } catch (err) {
      logger.error('Socket replay failed', {
        matchId: channel.matchId,
        socketId: socket.id,
        sinceSeq,
        error: err instanceof Error ? err.message : String(err),
      });
      channel.replaying.delete(socket.id);
      socket.emit('error', { message: 'Failed to replay match events' });
      socket.disconnect(true);
    }
  }

  private cleanupChannelIfIdle(channel: MatchChannel): void {
    if (
      channel.replaying.size === 0 &&
      channel.live.size === 0 &&
      channel.pendingBySeq.size === 0 &&
      channel.gapTimer === null
    ) {
      // Keep lastDispatchedSeq only if needed; deleting when idle prevents unbounded memory growth.
      this.channels.delete(channel.matchId);
    }
  }

  /**
   * Publishes a persisted delivery result to the match's ordered broadcast queue.
   */
  public publishBallResult(result: PersistedBallResult): void {
    const message = toBallBroadcastMessageFromResult(result);
    this.publishBallMessage(message);
  }

  /**
   * Orders concurrent deliveries by seq before fanning out to replaying buffers and live sockets.
   */
  public publishBallMessage(message: BallBroadcastMessage): void {
    const channel = this.getOrCreateChannel(message.matchId);

    if (channel.lastDispatchedSeq === null) {
      channel.lastDispatchedSeq = message.seq;
      this.dispatchOrderedMessage(channel, message);
      return;
    }

    if (message.seq <= channel.lastDispatchedSeq) {
      // Duplicate or late delivery already surpassed by higher seq.
      // Still ignore for live sockets to guarantee monotonic ascending sequence.
      return;
    }

    if (message.seq === channel.lastDispatchedSeq + 1) {
      this.dispatchAndDrain(channel, message);
      return;
    }

    // Out-of-order arrival (e.g., seq N+1 reached hub before seq N committed): buffer briefly.
    channel.pendingBySeq.set(message.seq, message);
    if (!channel.gapTimer) {
      channel.gapTimer = setTimeout(() => {
        channel.gapTimer = null;
        this.flushPendingGap(channel);
      }, this.gapFlushMs);
      channel.gapTimer.unref?.();
    }
  }

  private dispatchAndDrain(channel: MatchChannel, message: BallBroadcastMessage): void {
    let currentSeq = message.seq;
    channel.lastDispatchedSeq = currentSeq;
    this.dispatchOrderedMessage(channel, message);

    while (true) {
      const nextSeq: number = currentSeq + 1;
      const nextMsg = channel.pendingBySeq.get(nextSeq);
      if (!nextMsg) break;
      channel.pendingBySeq.delete(nextSeq);
      currentSeq = nextSeq;
      channel.lastDispatchedSeq = currentSeq;
      this.dispatchOrderedMessage(channel, nextMsg);
    }

    if (channel.pendingBySeq.size === 0 && channel.gapTimer) {
      clearTimeout(channel.gapTimer);
      channel.gapTimer = null;
    }
  }

  private flushPendingGap(channel: MatchChannel): void {
    if (channel.pendingBySeq.size === 0) return;

    const orderedPending = Array.from(channel.pendingBySeq.values()).sort((a, b) => a.seq - b.seq);
    channel.pendingBySeq.clear();

    for (const msg of orderedPending) {
      if (channel.lastDispatchedSeq === null || msg.seq > channel.lastDispatchedSeq) {
        channel.lastDispatchedSeq = msg.seq;
        this.dispatchOrderedMessage(channel, msg);
      }
    }
  }

  private dispatchOrderedMessage(channel: MatchChannel, message: BallBroadcastMessage): void {
    // 1. Buffer for sockets still waiting on historical DB replay.
    for (const replayState of channel.replaying.values()) {
      replayState.buffer.push(message);
    }

    // 2. Emit immediately to live sockets with per-socket duplicate/monotonic guard.
    for (const liveState of channel.live.values()) {
      if (!liveState.socket.connected) {
        channel.live.delete(liveState.socket.id);
        continue;
      }
      if (message.seq > liveState.lastSentSeq) {
        liveState.lastSentSeq = message.seq;
        liveState.socket.data.lastSentSeq = message.seq;
        liveState.socket.emit('ball', message);
      }
    }
  }

  /**
   * Broadcasts non-ball match events (commentary, chat, leaderboard) via Socket.IO room.
   */
  public emitToMatch(matchId: string, event: string, payload: unknown): void {
    this.io.to(matchRoomName(matchId)).emit(event, payload);
  }

  public getViewerCount(matchId: string): number {
    const channel = this.channels.get(matchId);
    if (!channel) return 0;
    return channel.replaying.size + channel.live.size;
  }

  public getTotalConnections(): number {
    return this.io.engine.clientsCount;
  }

  public async close(): Promise<void> {
    this.unsubscribeBallPersisted();
    for (const channel of this.channels.values()) {
      if (channel.gapTimer) {
        clearTimeout(channel.gapTimer);
        channel.gapTimer = null;
      }
    }
    this.channels.clear();
    await new Promise<void>((resolve) => {
      this.io.close(() => resolve());
    });
  }
}
