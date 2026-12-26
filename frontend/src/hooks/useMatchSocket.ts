'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, WS_BASE_URL } from '@/lib/api';
import { createWebSocketUrl } from '@/lib/realtimeUrl';
import { readCachedScorecard, ScorecardStorage, writeCachedScorecard } from '@/lib/scorecardCache';
import {
  BallData,
  ChatMessage,
  CommentaryItem,
  LeaderboardEntry,
  LeaderboardUpdatePayload,
  MatchScoreboard,
} from '@/lib/types';

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'offline';

const MAX_DISPLAY_BALLS = 60;
const seqStorageKey = (matchId: string) => `krikbuzz:lastSeq:${matchId}`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isBallData(value: unknown): value is BallData {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.matchId === 'string' &&
    Number.isSafeInteger(value.seq) &&
    typeof value.innings === 'number' &&
    typeof value.overNumber === 'number' &&
    typeof value.ballNumber === 'number' &&
    typeof value.batter === 'string' &&
    typeof value.bowler === 'string' &&
    typeof value.runs === 'number' &&
    typeof value.batsmanRuns === 'number' &&
    typeof value.extras === 'number' &&
    typeof value.isLegal === 'boolean' &&
    typeof value.isWicket === 'boolean' &&
    typeof value.createdAt === 'string'
  );
}

function isCommentaryItem(value: Record<string, unknown>): value is Record<string, unknown> & CommentaryItem {
  return (
    typeof value.id === 'string' &&
    typeof value.matchId === 'string' &&
    typeof value.ballId === 'string' &&
    typeof value.seq === 'number' &&
    typeof value.text === 'string' &&
    (value.source === 'ai' || value.source === 'fallback') &&
    typeof value.createdAt === 'string'
  );
}

function isChatMessage(value: Record<string, unknown>): value is Record<string, unknown> & ChatMessage {
  return (
    typeof value.id === 'string' &&
    typeof value.matchId === 'string' &&
    typeof value.userId === 'string' &&
    typeof value.userName === 'string' &&
    typeof value.text === 'string' &&
    typeof value.createdAt === 'string'
  );
}

function isLeaderboardEntry(value: unknown): value is LeaderboardEntry {
  return (
    isRecord(value) &&
    typeof value.rank === 'number' &&
    typeof value.userId === 'string' &&
    typeof value.name === 'string' &&
    typeof value.totalPoints === 'number' &&
    typeof value.correctPredictions === 'number' &&
    typeof value.totalPredictions === 'number'
  );
}

function readStoredSeq(matchId: string): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(seqStorageKey(matchId));
    if (!raw || !/^\d+$/.test(raw)) return 0;
    const seq = Number(raw);
    return Number.isSafeInteger(seq) ? seq : 0;
  } catch {
    return 0;
  }
}

function writeStoredSeq(matchId: string, seq: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(seqStorageKey(matchId), String(seq));
  } catch {
    // The in-memory contiguous sequence remains authoritative for this session.
  }
}

function getScorecardStorage(): ScorecardStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export interface UseMatchSocketResult {
  scoreboard: MatchScoreboard | null;
  scoreboardFromCache: boolean;
  balls: BallData[];
  commentaryBySeq: Record<number, CommentaryItem>;
  chatMessages: ChatMessage[];
  leaderboard: LeaderboardEntry[];
  connectionState: ConnectionState;
  lastSeq: number;
  lastUpdatedAt: string | null;
  isLoading: boolean;
  error: string | null;
  refreshScoreboard: () => Promise<void>;
  refreshLeaderboard: () => Promise<void>;
  appendChatMessage: (msg: ChatMessage) => void;
}

export function useMatchSocket(matchId: string): UseMatchSocketResult {
  const [scoreboard, setScoreboard] = useState<MatchScoreboard | null>(null);
  const [scoreboardFromCache, setScoreboardFromCache] = useState<boolean>(false);
  const [balls, setBalls] = useState<BallData[]>([]);
  const [commentaryBySeq, setCommentaryBySeq] = useState<Record<number, CommentaryItem>>({});
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [lastSeq, setLastSeq] = useState<number>(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const lastSeqRef = useRef<number>(0);
  const pendingBallsRef = useRef<Map<number, BallData>>(new Map());
  const recoveryInFlightRef = useRef(false);
  const recoveryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenChatIdsRef = useRef<Set<string>>(new Set());
  const scoreboardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshScoreboard = useCallback(async () => {
    try {
      const res = await api.getScoreboard(matchId);
      setScoreboard(res.scoreboard);
      setScoreboardFromCache(false);
      setLastUpdatedAt(new Date().toISOString());
      setError(null);
      writeCachedScorecard(matchId, res.scoreboard, getScorecardStorage());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load scoreboard');
    }
  }, [matchId]);

  const scheduleScoreboardRefresh = useCallback(() => {
    if (scoreboardTimerRef.current) return;
    scoreboardTimerRef.current = setTimeout(() => {
      scoreboardTimerRef.current = null;
      void refreshScoreboard();
    }, 150);
  }, [refreshScoreboard]);

  const refreshLeaderboard = useCallback(async () => {
    try {
      const res = await api.getLeaderboard(matchId);
      setLeaderboard(res.leaderboard);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load leaderboard');
    }
  }, [matchId]);

  const appendChatMessage = useCallback((msg: ChatMessage) => {
    if (seenChatIdsRef.current.has(msg.id)) return;
    seenChatIdsRef.current.add(msg.id);
    setChatMessages((prev) => [...prev.slice(-99), msg]);
  }, []);

  useEffect(() => {
    let active = true;
    let currentSocket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempt = 0;
    let firstConnection = true;
    const storedSeq = readStoredSeq(matchId);
    const cachedScoreboard = readCachedScorecard(matchId, getScorecardStorage());

    lastSeqRef.current = 0;
    pendingBallsRef.current.clear();
    recoveryInFlightRef.current = false;
    seenChatIdsRef.current = new Set();
    setScoreboard(cachedScoreboard);
    setScoreboardFromCache(Boolean(cachedScoreboard));
    setLastSeq(0);
    setIsLoading(true);
    setError(null);
    setConnectionState('connecting');

    const drainPendingBalls = () => {
      let advanced = false;
      while (pendingBallsRef.current.has(lastSeqRef.current + 1)) {
        const nextSeq = lastSeqRef.current + 1;
        const ball = pendingBallsRef.current.get(nextSeq);
        if (!ball) break;

        pendingBallsRef.current.delete(nextSeq);
        lastSeqRef.current = nextSeq;
        advanced = true;
        writeStoredSeq(matchId, nextSeq);
        setBalls((prev) =>
          [ball, ...prev.filter((item) => item.seq !== ball.seq)]
            .sort((left, right) => right.seq - left.seq)
            .slice(0, MAX_DISPLAY_BALLS)
        );
        setLastUpdatedAt(new Date().toISOString());
        scheduleScoreboardRefresh();
      }

      if (advanced) setLastSeq(lastSeqRef.current);
      const hasLaterBall = [...pendingBallsRef.current.keys()].some(
        (seq) => seq > lastSeqRef.current + 1
      );
      if (hasLaterBall) void recoverMissingBalls();
    };

    async function recoverMissingBalls(): Promise<void> {
      if (!active || recoveryInFlightRef.current) return;
      recoveryInFlightRef.current = true;
      try {
        const response = await api.getBallsSince(matchId, lastSeqRef.current);
        for (const ball of response.balls) {
          if (ball.seq > lastSeqRef.current && !pendingBallsRef.current.has(ball.seq)) {
            pendingBallsRef.current.set(ball.seq, ball);
          }
        }
        drainPendingBalls();
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to recover missed deliveries');
        }
      } finally {
        recoveryInFlightRef.current = false;
        const stillHasGap = [...pendingBallsRef.current.keys()].some(
          (seq) => seq > lastSeqRef.current + 1
        );
        if (active && stillHasGap && !recoveryTimerRef.current) {
          recoveryTimerRef.current = setTimeout(() => {
            recoveryTimerRef.current = null;
            void recoverMissingBalls();
          }, 500);
        }
      }
    }

    const enqueueBall = (ball: BallData) => {
      if (!active || !Number.isSafeInteger(ball.seq) || ball.seq <= lastSeqRef.current) return;
      pendingBallsRef.current.set(ball.seq, ball);
      drainPendingBalls();
    };

    // Hydrate snapshots through REST; balls are reconciled by contiguous sequence, not max seq.
    Promise.allSettled([
      api.getScoreboard(matchId),
      api.getBallsSince(matchId, 0),
      api.getCommentary(matchId, 60),
      api.getChat(matchId, 50),
      api.getLeaderboard(matchId),
    ]).then(([sbRes, ballsRes, commRes, chatRes, lbRes]) => {
      if (!active) return;

      if (sbRes.status === 'fulfilled') {
        setScoreboard(sbRes.value.scoreboard);
        setScoreboardFromCache(false);
        setLastUpdatedAt(new Date().toISOString());
        writeCachedScorecard(matchId, sbRes.value.scoreboard, getScorecardStorage());
      } else {
        setError(sbRes.reason instanceof Error ? sbRes.reason.message : 'Failed to reach backend');
      }

      if (ballsRes.status === 'fulfilled') {
        for (const ball of ballsRes.value.balls) enqueueBall(ball);
      } else {
        setError(ballsRes.reason instanceof Error ? ballsRes.reason.message : 'Unable to load deliveries');
      }

      if (commRes.status === 'fulfilled') {
        const map: Record<number, CommentaryItem> = {};
        for (const item of commRes.value.commentary) {
          map[item.seq] = item;
        }
        setCommentaryBySeq((prev) => ({ ...map, ...prev }));
      }

      if (chatRes.status === 'fulfilled') {
        for (const msg of chatRes.value.messages) seenChatIdsRef.current.add(msg.id);
        setChatMessages(chatRes.value.messages);
      }

      if (lbRes.status === 'fulfilled') {
        setLeaderboard(lbRes.value.leaderboard);
      }

      setIsLoading(false);
    });

    const handleMessage = (event: MessageEvent<string>) => {
      if (!active || typeof event.data !== 'string') return;

      let message: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(event.data);
        if (!isRecord(parsed)) return;
        message = parsed;
      } catch {
        setError('Received an invalid realtime message');
        return;
      }

      if (message.matchId !== matchId) return;
      if (
        message.type === 'ball' &&
        Number.isSafeInteger(message.seq) &&
        isBallData(message.data) &&
        message.data.seq === message.seq
      ) {
        enqueueBall(message.data);
        return;
      }

      if (message.type === 'commentary' && isCommentaryItem(message)) {
        setCommentaryBySeq((prev) => ({
          ...prev,
          [message.seq]: message,
        }));
      } else if (message.type === 'chat' && isChatMessage(message)) {
        appendChatMessage(message);
      } else if (
        message.type === 'leaderboard' &&
        Array.isArray(message.leaderboard) &&
        message.leaderboard.every(isLeaderboardEntry)
      ) {
        setLeaderboard(message.leaderboard);
      }
    };

    const connect = () => {
      if (!active || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        setConnectionState('offline');
        return;
      }

      const since = firstConnection ? storedSeq : lastSeqRef.current;
      firstConnection = false;
      try {
        const socket = new WebSocket(createWebSocketUrl(WS_BASE_URL, matchId, since));
        currentSocket = socket;
        setConnectionState(reconnectAttempt === 0 ? 'connecting' : 'reconnecting');

        socket.addEventListener('open', () => {
          if (!active || currentSocket !== socket) return;
          reconnectAttempt = 0;
          setConnectionState('connected');
          setError(null);
        });
        socket.addEventListener('message', handleMessage);
        socket.addEventListener('error', () => {
          if (active && currentSocket === socket) {
            setConnectionState(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting');
          }
        });
        socket.addEventListener('close', () => {
          if (!active || currentSocket !== socket) return;
          currentSocket = null;
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            setConnectionState('offline');
            return;
          }
          setConnectionState('reconnecting');
          const delayMs = Math.min(500 * (2 ** reconnectAttempt), 4000);
          reconnectAttempt += 1;
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            connect();
          }, delayMs);
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to open realtime connection');
        setConnectionState('offline');
      }
    };

    const onOnline = () => {
      if (!active || (currentSocket && currentSocket.readyState <= WebSocket.OPEN) || reconnectTimer) return;
      setConnectionState('reconnecting');
      connect();
    };
    const onOffline = () => {
      if (!active) return;
      setConnectionState('offline');
      currentSocket?.close();
    };

    connect();
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (recoveryTimerRef.current) {
        clearTimeout(recoveryTimerRef.current);
        recoveryTimerRef.current = null;
      }
      if (scoreboardTimerRef.current) {
        clearTimeout(scoreboardTimerRef.current);
        scoreboardTimerRef.current = null;
      }
      currentSocket?.close();
    };
  }, [matchId, appendChatMessage, scheduleScoreboardRefresh]);

  return {
    scoreboard,
    scoreboardFromCache,
    balls,
    commentaryBySeq,
    chatMessages,
    leaderboard,
    connectionState,
    lastSeq,
    lastUpdatedAt,
    isLoading,
    error,
    refreshScoreboard,
    refreshLeaderboard,
    appendChatMessage,
  };
}
