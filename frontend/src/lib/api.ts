import {
  AuthResponse,
  BallData,
  ChatMessage,
  CommentaryItem,
  LeaderboardEntry,
  MatchListItem,
  MatchScoreboard,
  PredictionBucket,
  PredictionItem,
  PublicUser,
} from './types';

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000'
).replace(/\/$/, '');

export const WS_BASE_URL = (
  process.env.NEXT_PUBLIC_WS_URL || API_BASE_URL
).replace(/\/$/, '');

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly retryAfterSeconds?: number;

  constructor(status: number, message: string, code?: string, retryAfterSeconds?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string> | undefined) ?? {}),
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
    cache: 'no-store',
  });

  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }

  if (!res.ok) {
    const retryHeader = res.headers.get('retry-after');
    const retryAfter = retryHeader ? Number(retryHeader) : undefined;
    throw new ApiError(
      res.status,
      typeof data.error === 'string' ? data.error : `Request failed (${res.status})`,
      typeof data.code === 'string' ? data.code : undefined,
      Number.isFinite(retryAfter) ? retryAfter : undefined
    );
  }

  return data as T;
}

export const api = {
  signup(input: { email: string; password: string; name: string }) {
    return request<AuthResponse>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  login(input: { email: string; password: string }) {
    return request<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  me(token: string) {
    return request<{ user: PublicUser }>('/api/auth/me', {}, token);
  },

  listMatches() {
    return request<{ matches: MatchListItem[] }>('/api/matches');
  },

  getScoreboard(matchId: string) {
    return request<{ scoreboard: MatchScoreboard }>(`/api/matches/${encodeURIComponent(matchId)}/scoreboard`);
  },

  getBallsSince(matchId: string, since = 0) {
    return request<{ balls: BallData[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`
    );
  },

  getLeaderboard(matchId: string) {
    return request<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    );
  },

  getMyPredictions(matchId: string, token: string) {
    return request<{ predictions: PredictionItem[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      {},
      token
    );
  },

  submitPrediction(
    matchId: string,
    input: { innings: number; over: number; bucket: PredictionBucket },
    token: string
  ) {
    return request<{ prediction: PredictionItem }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
      token
    );
  },

  getChat(matchId: string, limit = 50) {
    return request<{ messages: ChatMessage[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat?limit=${limit}`
    );
  },

  postChat(matchId: string, text: string, token: string) {
    return request<{ message: ChatMessage }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      },
      token
    );
  },

  getCommentary(matchId: string, limit = 50) {
    return request<{ commentary: CommentaryItem[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/commentary?limit=${limit}`
    );
  },

  askMatch(matchId: string, question: string) {
    return request<{ answer: string; source?: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      {
        method: 'POST',
        body: JSON.stringify({ question }),
      }
    );
  },

  simulateStep(matchId: string, token: string) {
    return request<{ ball: BallData }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      {
        method: 'POST',
        body: JSON.stringify({ action: 'step' }),
      },
      token
    );
  },
};
