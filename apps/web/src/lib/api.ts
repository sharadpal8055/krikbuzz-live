import type {
  AuthUser,
  BallEvent,
  ChatMessageItem,
  LeaderboardEntry,
  MatchState,
  PredictionBucket,
  PredictionRecord,
} from "./types";

export const API_BASE = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000"
).replace(/\/$/, "");

export const WS_BASE = (
  process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:5000/ws"
).replace(/\/$/, "");

export class ApiError extends Error {
  status: number;
  retryAfterSec?: number;
  reason?: string;

  constructor(
    status: number,
    message: string,
    extra?: { retryAfterSec?: number; reason?: string }
  ) {
    super(message);
    this.status = status;
    this.retryAfterSec = extra?.retryAfterSec;
    this.reason = extra?.reason;
  }
}

async function request<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const { token, headers, ...rest } = options;
  const mergedHeaders = new Headers(headers);
  if (rest.body && !mergedHeaders.has("Content-Type")) {
    mergedHeaders.set("Content-Type", "application/json");
  }
  if (token) {
    mergedHeaders.set("Authorization", `Bearer ${token}`);
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...rest,
      headers: mergedHeaders,
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "Network error — could not reach Krikbuzz API.");
  }

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;

  if (!res.ok) {
    const message =
      (typeof data.reason === "string" && data.reason) ||
      (typeof data.error === "string" && data.error) ||
      `Request failed (${res.status})`;
    throw new ApiError(res.status, message, {
      retryAfterSec:
        typeof data.retryAfterSec === "number" ? data.retryAfterSec : undefined,
      reason: typeof data.reason === "string" ? data.reason : undefined,
    });
  }

  return data as T;
}

export const api = {
  signup(payload: { name: string; email: string; password: string }) {
    return request<{ token: string; user: AuthUser }>("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  login(payload: { email: string; password: string }) {
    return request<{ token: string; user: AuthUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  me(token: string) {
    return request<{ user: AuthUser }>("/api/auth/me", { token });
  },
  getMatch(matchId: string) {
    return request<{ match: MatchState }>(
      `/api/matches/${encodeURIComponent(matchId)}`
    );
  },
  getBalls(matchId: string, since = 0) {
    return request<{ balls: BallEvent[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`
    );
  },
  submitPrediction(
    matchId: string,
    token: string,
    payload: { innings: 1 | 2; over: number; bucket: PredictionBucket }
  ) {
    return request<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: "POST", token, body: JSON.stringify(payload) }
    );
  },
  getMyPredictions(matchId: string, token: string) {
    return request<{ predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      { token }
    );
  },
  getLeaderboard(matchId: string) {
    return request<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    );
  },
  getChat(matchId: string) {
    return request<{ messages: ChatMessageItem[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`
    );
  },
  sendChat(matchId: string, token: string, text: string) {
    return request<{ message: ChatMessageItem }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: "POST", token, body: JSON.stringify({ text }) }
    );
  },
  askMatch(matchId: string, question: string, token?: string | null) {
    return request<{
      answer: string;
      grounded?: boolean;
      refused?: boolean;
      source?: string;
      checkedNumbers?: string[];
      sources?: string[];
    }>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: "POST",
      token,
      body: JSON.stringify({ question }),
    });
  },
  simulateBall(
    matchId: string,
    token: string,
    payload: {
      runsOffBat?: number;
      extraType?: "WD" | "NB" | null;
      extraRuns?: number;
      isWicket?: boolean;
      wicketType?: "BOWLED" | "CAUGHT" | "LBW" | "RUN_OUT" | "STUMPED";
      count?: number;
    }
  ) {
    return request<{ ball: BallEvent; balls: BallEvent[]; match: MatchState }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: "POST", token, body: JSON.stringify(payload) }
    );
  },
  getPushPublicKey() {
    return request<{ enabled: boolean; publicKey: string | null }>(
      "/api/push/public-key"
    );
  },
  subscribePush(matchId: string, subscription: PushSubscriptionJSON) {
    return request<{ ok: boolean }>("/api/push/subscribe", {
      method: "POST",
      body: JSON.stringify({ matchId, subscription }),
    });
  },
  unsubscribePush(endpoint: string) {
    return request<{ ok: boolean }>("/api/push/unsubscribe", {
      method: "POST",
      body: JSON.stringify({ endpoint }),
    });
  },
};