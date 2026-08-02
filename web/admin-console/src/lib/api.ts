import { auth } from "./firebase";

const API_BASE = import.meta.env.VITE_API_BASE || "http://127.0.0.1:8810/api";

export class ApiError extends Error {
  status: number;
  reason?: string;
  payload?: unknown;

  constructor(status: number, message: string, reason?: string, payload?: unknown) {
    super(message);
    this.status = status;
    this.reason = reason;
    this.payload = payload;
  }
}

async function authHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new ApiError(401, "Not signed in.");
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

interface ApiEnvelope {
  ok?: boolean;
  error?: string;
  message?: string;
  reason?: string;
  [key: string]: unknown;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(await authHeaders()),
    ...((options.headers as Record<string, string>) || {})
  };

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  } catch {
    throw new ApiError(0, "Could not reach the server. Check your connection and try again.");
  }

  let body: ApiEnvelope | null = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (!res.ok || body?.ok === false) {
    const message = body?.message || body?.error || `Request failed (${res.status}).`;
    throw new ApiError(res.status, message, body?.reason, body);
  }

  return (body ?? {}) as T;
}

export const api = {
  get: <T,>(path: string) => request<T>(path, { method: "GET" }),
  post: <T,>(path: string, data?: unknown) =>
    request<T>(path, { method: "POST", body: data === undefined ? undefined : JSON.stringify(data) }),
  patch: <T,>(path: string, data?: unknown) =>
    request<T>(path, { method: "PATCH", body: data === undefined ? undefined : JSON.stringify(data) })
};
