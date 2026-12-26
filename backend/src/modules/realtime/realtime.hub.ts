import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import {
  type BallBroadcastMessage,
  type RealtimeEventName,
  toBallBroadcastMessageFromBall,
  toBallBroadcastMessageFromResult
} from './realtime.types';
import type {
  BallPersistedListener,
  MatchRecord,
  PersistedBallResult
} from '../matches/matches.types';
import type { MatchService } from '../matches/matches.service';
import { logger } from '../../config/logger';

export const WS_PATH = '/ws';
const MAX_WS_PAYLOAD_BYTES = 64 * 1024;

interface RealtimeHubOptions {
  corsOrigin?: string;
}

interface RealtimeClient {
  phase: 'replaying' | 'live';
  bufferedBalls: BallBroadcastMessage[];
  lastSentSeq: number;
}

interface MatchChannel {
  lastDispatchedSeq: number;
  pendingBySeq: Map<number, BallBroadcastMessage>;
  clients: Map<WebSocket, RealtimeClient>;
  draining: boolean;
  retryTimer: ReturnType<typeof setTimeout> | null;
  retryAttempt: number;
}

export function parseSinceSeq(value: unknown): number {
  const scalar = Array.isArray(value) ? value[0] : value;
  const parsed = Number(scalar ?? 0);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

export class RealtimeHub {
  private readonly websocketServer = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD_BYTES
  });
  private readonly channels = new Map<string, MatchChannel>();
  private readonly allowedOrigins: Set<string> | null;
  private readonly persistedBallListener: BallPersistedListener;
  private readonly unsubscribeBallListener: () => void;
  private closed = false;

  private readonly upgradeHandler = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    void this.handleUpgrade(request, socket, head);
  };

  constructor(
    private readonly httpServer: HttpServer,
    private readonly matchService: MatchService,
    options: RealtimeHubOptions = {}
  ) {
    this.allowedOrigins = options.corsOrigin
      ? new Set(options.corsOrigin.split(',').map((origin) => origin.trim()).filter(Boolean))
      : null;
    this.persistedBallListener = (result) => this.publishBallResult(result);
    this.unsubscribeBallListener = this.matchService.onBallPersisted(this.persistedBallListener);
    this.httpServer.on('upgrade', this.upgradeHandler);
  }

  emitToMatch(matchId: string, event: RealtimeEventName, payload: unknown): void {
    const channel = this.channels.get(matchId);
    if (!channel) return;

    const message = this.messageWithType(event, matchId, payload);
    for (const [client, state] of channel.clients) {
      if (state.phase === 'live' && client.readyState === WebSocket.OPEN) {
        this.send(client, message);
      }
    }
  }

  getViewerCount(matchId: string): number {
    return this.channels.get(matchId)?.clients.size ?? 0;
  }

  getTotalConnections(): number {
    return this.websocketServer.clients.size;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.unsubscribeBallListener();
    this.httpServer.off('upgrade', this.upgradeHandler);

    for (const channel of this.channels.values()) {
      if (channel.retryTimer) clearTimeout(channel.retryTimer);
      for (const client of channel.clients.keys()) {
        client.close(1001, 'Server shutting down');
      }
    }
    this.channels.clear();

    await new Promise<void>((resolve) => {
      this.websocketServer.close(() => resolve());
    });
  }

  private async handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    if (this.closed) {
      this.rejectUpgrade(socket, 503, 'Service Unavailable', 'Realtime service is shutting down');
      return;
    }

    let requestUrl: URL;
    try {
      requestUrl = new URL(request.url ?? '/', 'http://localhost');
    } catch {
      this.rejectUpgrade(socket, 400, 'Bad Request', 'Invalid WebSocket URL');
      return;
    }

    if (requestUrl.pathname !== WS_PATH) {
      this.rejectUpgrade(socket, 404, 'Not Found', 'WebSocket endpoint not found');
      return;
    }

    const matchId = requestUrl.searchParams.get('matchId')?.trim();
    const sinceValue = requestUrl.searchParams.get('since');
    if (
      !matchId ||
      sinceValue === null ||
      !/^\d+$/.test(sinceValue) ||
      !Number.isSafeInteger(Number(sinceValue))
    ) {
      this.rejectUpgrade(socket, 400, 'Bad Request', 'matchId and a non-negative since sequence are required');
      return;
    }

    const origin = request.headers.origin;
    if (origin && this.allowedOrigins && !this.allowedOrigins.has('*') && !this.allowedOrigins.has(origin)) {
      this.rejectUpgrade(socket, 403, 'Forbidden', 'Origin is not allowed');
      return;
    }

    const requestedSinceSeq = parseSinceSeq(sinceValue);
    let match: MatchRecord | null;
    try {
      match = await this.matchService.getMatchById(matchId);
    } catch (error) {
      logger.error('WebSocket match lookup failed', { matchId, error });
      this.rejectUpgrade(socket, 500, 'Internal Server Error', 'Could not load match');
      return;
    }

    if (!match) {
      this.rejectUpgrade(socket, 404, 'Not Found', 'Match not found');
      return;
    }
    if (this.closed || socket.destroyed || !socket.writable) return;

    const sinceSeq = Math.min(requestedSinceSeq, match.lastSeq);
    const channel = this.getOrCreateChannel(matchId, match.lastSeq);
    this.websocketServer.handleUpgrade(request, socket, head, (websocket) => {
      this.openClient(websocket, channel, matchId, sinceSeq);
    });
  }

  private openClient(
    websocket: WebSocket,
    channel: MatchChannel,
    matchId: string,
    sinceSeq: number
  ): void {
    const state: RealtimeClient = {
      phase: 'replaying',
      bufferedBalls: [],
      lastSentSeq: sinceSeq
    };
    channel.clients.set(websocket, state);

    websocket.on('error', (error) => {
      logger.warn('WebSocket client error', { matchId, error });
    });
    websocket.on('close', () => {
      channel.clients.delete(websocket);
      this.removeChannelIfIdle(matchId, channel);
    });

    void this.replayThenGoLive(websocket, channel, state, matchId, sinceSeq);
  }

  private async replayThenGoLive(
    websocket: WebSocket,
    channel: MatchChannel,
    state: RealtimeClient,
    matchId: string,
    sinceSeq: number
  ): Promise<void> {
    try {
      const history = await this.matchService.getBallsSince(matchId, sinceSeq);
      for (const ball of history) {
        if (ball.seq > state.lastSentSeq) {
          state.bufferedBalls.push(toBallBroadcastMessageFromBall(ball));
        }
      }

      let retryAttempt = 0;
      while (websocket.readyState === WebSocket.OPEN && state.bufferedBalls.length > 0) {
        const bufferedBySeq = new Map(
          state.bufferedBalls
            .filter((message) => message.seq > state.lastSentSeq)
            .map((message) => [message.seq, message])
        );
        state.bufferedBalls = [];

        const nextSeq = state.lastSentSeq + 1;
        const nextMessage = bufferedBySeq.get(nextSeq);
        if (nextMessage) {
          this.sendBall(websocket, state, nextMessage);
          state.bufferedBalls.push(...bufferedBySeq.values());
          retryAttempt = 0;
          continue;
        }

        if (bufferedBySeq.size === 0) break;

        const recovered = await this.matchService.getBallsSince(matchId, state.lastSentSeq);
        for (const ball of recovered) {
          if (!bufferedBySeq.has(ball.seq)) {
            bufferedBySeq.set(ball.seq, toBallBroadcastMessageFromBall(ball));
          }
        }
        state.bufferedBalls.push(...bufferedBySeq.values());

        if (!bufferedBySeq.has(nextSeq)) {
          const delayMs = Math.min(50 * (2 ** retryAttempt), 1000);
          retryAttempt += 1;
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
      if (websocket.readyState === WebSocket.OPEN) state.phase = 'live';
    } catch (error) {
      logger.error('WebSocket replay failed', { matchId, sinceSeq, error });
      if (websocket.readyState === WebSocket.OPEN) {
        websocket.close(1011, 'Unable to replay match history');
      }
      channel.clients.delete(websocket);
      this.removeChannelIfIdle(matchId, channel);
    }
  }

  private publishBallResult(result: PersistedBallResult): void {
    const matchId = result.match.id;
    const channel = this.channels.get(matchId);
    if (!channel) return;

    const message = toBallBroadcastMessageFromResult(result);
    if (message.seq <= channel.lastDispatchedSeq) return;
    channel.pendingBySeq.set(message.seq, message);

    if (channel.retryTimer) {
      clearTimeout(channel.retryTimer);
      channel.retryTimer = null;
    }
    void this.drainPendingBalls(matchId, channel);
  }

  private async drainPendingBalls(matchId: string, channel: MatchChannel): Promise<void> {
    if (channel.draining || this.closed) return;
    channel.draining = true;

    try {
      while (!this.closed && channel.pendingBySeq.size > 0) {
        const nextSeq = channel.lastDispatchedSeq + 1;
        const nextMessage = channel.pendingBySeq.get(nextSeq);
        if (nextMessage) {
          channel.pendingBySeq.delete(nextSeq);
          channel.lastDispatchedSeq = nextSeq;
          this.dispatchBall(channel, nextMessage);
          channel.retryAttempt = 0;
          continue;
        }

        for (const seq of channel.pendingBySeq.keys()) {
          if (seq <= channel.lastDispatchedSeq) channel.pendingBySeq.delete(seq);
        }
        const hasLaterSequence = [...channel.pendingBySeq.keys()].some((seq) => seq > nextSeq);
        if (!hasLaterSequence) continue;

        const recoveredBalls = await this.matchService.getBallsSince(matchId, channel.lastDispatchedSeq);
        for (const ball of recoveredBalls) {
          if (ball.seq > channel.lastDispatchedSeq && !channel.pendingBySeq.has(ball.seq)) {
            channel.pendingBySeq.set(ball.seq, {
              ...toBallBroadcastMessageFromBall(ball),
              matchId
            });
          }
        }

        if (!channel.pendingBySeq.has(nextSeq)) {
          this.scheduleGapRetry(matchId, channel);
          return;
        }
      }
    } catch (error) {
      logger.error('WebSocket missing-ball recovery failed', { matchId, error });
      this.scheduleGapRetry(matchId, channel);
    } finally {
      channel.draining = false;
      this.removeChannelIfIdle(matchId, channel);
    }
  }

  private scheduleGapRetry(matchId: string, channel: MatchChannel): void {
    if (channel.retryTimer || this.closed) return;
    const delayMs = Math.min(50 * (2 ** channel.retryAttempt), 1000);
    channel.retryAttempt += 1;
    channel.retryTimer = setTimeout(() => {
      channel.retryTimer = null;
      void this.drainPendingBalls(matchId, channel);
    }, delayMs);
  }

  private dispatchBall(channel: MatchChannel, message: BallBroadcastMessage): void {
    for (const [client, state] of channel.clients) {
      if (state.phase === 'replaying') {
        state.bufferedBalls.push(message);
      } else if (message.seq > state.lastSentSeq) {
        this.sendBall(client, state, message);
      }
    }
  }

  private sendBall(websocket: WebSocket, state: RealtimeClient, message: BallBroadcastMessage): void {
    if (message.seq <= state.lastSentSeq) return;
    this.send(websocket, message);
    state.lastSentSeq = message.seq;
  }

  private send(websocket: WebSocket, message: unknown): void {
    if (websocket.readyState !== WebSocket.OPEN) return;
    websocket.send(JSON.stringify(message), (error) => {
      if (error) logger.warn('WebSocket send failed', { error });
    });
  }

  private messageWithType(
    event: RealtimeEventName,
    matchId: string,
    payload: unknown
  ): Record<string, unknown> {
    const details = typeof payload === 'object' && payload !== null && !Array.isArray(payload)
      ? payload as Record<string, unknown>
      : { data: payload };
    return { ...details, matchId, type: event };
  }

  private getOrCreateChannel(matchId: string, initialSeq: number): MatchChannel {
    let channel = this.channels.get(matchId);
    if (!channel) {
      channel = {
        lastDispatchedSeq: initialSeq,
        pendingBySeq: new Map(),
        clients: new Map(),
        draining: false,
        retryTimer: null,
        retryAttempt: 0
      };
      this.channels.set(matchId, channel);
    }
    return channel;
  }

  private removeChannelIfIdle(matchId: string, channel: MatchChannel): void {
    if (channel.clients.size > 0 || channel.pendingBySeq.size > 0 || channel.draining) return;
    if (channel.retryTimer) clearTimeout(channel.retryTimer);
    this.channels.delete(matchId);
  }

  private rejectUpgrade(socket: Duplex, status: number, reason: string, message: string): void {
    if (socket.destroyed || !socket.writable) return;
    const body = JSON.stringify({ error: message });
    socket.end(
      `HTTP/1.1 ${status} ${reason}\r\n` +
      'Connection: close\r\n' +
      'Content-Type: application/json\r\n' +
      `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n` +
      body
    );
  }
}
