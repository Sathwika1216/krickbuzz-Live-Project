'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { api, WS_BASE_URL } from '@/lib/api';
import {
  BallBroadcastMessage,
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

function readStoredSeq(matchId: string): number {
  if (typeof window === 'undefined') return 0;
  const raw = window.localStorage.getItem(seqStorageKey(matchId));
  if (!raw || !/^\d+$/.test(raw)) return 0;
  return Number(raw);
}

function writeStoredSeq(matchId: string, seq: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(seqStorageKey(matchId), String(seq));
  } catch {
    // Ignore storage quota errors
  }
}

export interface UseMatchSocketResult {
  scoreboard: MatchScoreboard | null;
  balls: BallData[]; // newest first for live feed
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
  const seenSeqsRef = useRef<Set<number>>(new Set());
  const seenChatIdsRef = useRef<Set<string>>(new Set());
  const scoreboardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshScoreboard = useCallback(async () => {
    try {
      const res = await api.getScoreboard(matchId);
      setScoreboard(res.scoreboard);
      setLastUpdatedAt(new Date().toISOString());
      setError(null);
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
    } catch {
      // Keep existing leaderboard on transient error
    }
  }, [matchId]);

  const appendChatMessage = useCallback((msg: ChatMessage) => {
    if (seenChatIdsRef.current.has(msg.id)) return;
    seenChatIdsRef.current.add(msg.id);
    setChatMessages((prev) => [...prev.slice(-99), msg]);
  }, []);

  useEffect(() => {
    let active = true;
    seenSeqsRef.current = new Set();
    seenChatIdsRef.current = new Set();

    const storedSeq = readStoredSeq(matchId);
    lastSeqRef.current = storedSeq;
    setLastSeq(storedSeq);
    setIsLoading(true);
    setError(null);
    setConnectionState('connecting');

    // Hydrate initial snapshots via REST (scoreboard, recent balls, commentary, chat, leaderboard)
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
        setLastUpdatedAt(new Date().toISOString());
      } else {
        setError(sbRes.reason instanceof Error ? sbRes.reason.message : 'Failed to reach backend');
      }

      if (ballsRes.status === 'fulfilled') {
        const allBalls = ballsRes.value.balls;
        let maxSeq = 0;
        for (const b of allBalls) {
          seenSeqsRef.current.add(b.seq);
          if (b.seq > maxSeq) maxSeq = b.seq;
        }
        // Align to authoritative server lastSeq (handles fresh DB restarts cleanly).
        if (sbRes.status === 'fulfilled') {
          maxSeq = Math.max(maxSeq, sbRes.value.scoreboard.lastSeq);
        }
        lastSeqRef.current = maxSeq;
        setLastSeq(maxSeq);
        writeStoredSeq(matchId, maxSeq);
        setBalls([...allBalls].slice(-MAX_DISPLAY_BALLS).reverse());
      }

      if (commRes.status === 'fulfilled') {
        const map: Record<number, CommentaryItem> = {};
        for (const item of commRes.value.commentary) {
          map[item.seq] = item;
        }
        setCommentaryBySeq((prev) => ({ ...map, ...prev }));
      }

      if (chatRes.status === 'fulfilled') {
        for (const msg of chatRes.value.messages) {
          seenChatIdsRef.current.add(msg.id);
        }
        setChatMessages(chatRes.value.messages);
      }

      if (lbRes.status === 'fulfilled') {
        setLeaderboard(lbRes.value.leaderboard);
      }

      setIsLoading(false);
    });

    // Establish Socket.IO connection at /ws?matchId=<id>&since=<seq>
    // Attach listeners IMMEDIATELY before handshake completes so early replay events are never missed.
    const socket: Socket = io(WS_BASE_URL, {
      path: '/ws',
      query: { matchId, since: String(storedSeq) },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500,
      reconnectionDelayMax: 4000,
    });

    const handleBall = (msg: BallBroadcastMessage) => {
      if (!active || msg.matchId !== matchId) return;
      if (seenSeqsRef.current.has(msg.seq)) return;
      seenSeqsRef.current.add(msg.seq);

      if (msg.seq > lastSeqRef.current) {
        lastSeqRef.current = msg.seq;
        setLastSeq(msg.seq);
        writeStoredSeq(matchId, msg.seq);
      }

      setBalls((prev) => {
        if (prev.some((b) => b.seq === msg.seq)) return prev;
        return [msg.data, ...prev].sort((a, b) => b.seq - a.seq).slice(0, MAX_DISPLAY_BALLS);
      });
      setLastUpdatedAt(new Date().toISOString());
      scheduleScoreboardRefresh();
    };

    const handleCommentary = (payload: CommentaryItem) => {
      if (!active || payload.matchId !== matchId) return;
      setCommentaryBySeq((prev) => ({ ...prev, [payload.seq]: payload }));
    };

    const handleChat = (payload: ChatMessage) => {
      if (!active || payload.matchId !== matchId) return;
      appendChatMessage(payload);
    };

    const handleLeaderboard = (payload: LeaderboardUpdatePayload) => {
      if (!active || payload.matchId !== matchId) return;
      setLeaderboard(payload.leaderboard);
    };

    // Register event listeners BEFORE connect resolves!
    socket.on('ball', handleBall);
    socket.on('commentary', handleCommentary);
    socket.on('chat', handleChat);
    socket.on('leaderboard', handleLeaderboard);

    socket.on('connect', () => {
      if (!active) return;
      setConnectionState('connected');
      setError(null);
    });

    socket.on('disconnect', () => {
      if (!active) return;
      setConnectionState(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting');
    });

    socket.on('connect_error', () => {
      if (!active) return;
      setConnectionState(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting');
    });

    // Always send the LATEST persisted seq on automatic reconnection.
    socket.io.on('reconnect_attempt', () => {
      if (!active) return;
      setConnectionState('reconnecting');
      socket.io.opts.query = {
        matchId,
        since: String(lastSeqRef.current),
      };
    });

    const onOnline = () => {
      if (!active) return;
      if (!socket.connected) {
        socket.io.opts.query = { matchId, since: String(lastSeqRef.current) };
        setConnectionState('reconnecting');
        socket.connect();
      }
    };
    const onOffline = () => {
      if (!active) return;
      setConnectionState('offline');
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (scoreboardTimerRef.current) {
        clearTimeout(scoreboardTimerRef.current);
        scoreboardTimerRef.current = null;
      }
      socket.off('ball', handleBall);
      socket.off('commentary', handleCommentary);
      socket.off('chat', handleChat);
      socket.off('leaderboard', handleLeaderboard);
      socket.disconnect();
    };
  }, [matchId, appendChatMessage, scheduleScoreboardRefresh]);

  return {
    scoreboard,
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
