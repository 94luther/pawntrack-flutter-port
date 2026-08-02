import { auth } from "./firebase";
import type { BidResponse, PublicAuction, PublicBid } from "../types";

const API_BASE = import.meta.env.VITE_API_BASE || "http://127.0.0.1:8810/api";

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("content-type", "application/json");

  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    headers.set("authorization", `Bearer ${token}`);
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  } catch {
    throw new ApiError(0, "Could not reach the server. Check your connection and try again.");
  }

  const text = await res.text();
  const body = text ? JSON.parse(text) : {};

  if (!res.ok && body.ok !== false) {
    throw new ApiError(res.status, body.error || body.message || "Something went wrong.");
  }

  return body as T;
}

export { ApiError };

export function fetchLiveAuctions(status = "live"): Promise<{ ok: true; auctions: PublicAuction[] }> {
  return request(`/auctions?status=${encodeURIComponent(status)}`);
}

export function fetchAuction(id: string): Promise<{ ok: true; auction: PublicAuction; recentBids: PublicBid[] }> {
  return request(`/auctions/${encodeURIComponent(id)}`);
}

export function placeBid(auctionId: string, amount: number, idempotencyKey: string): Promise<BidResponse> {
  return request(`/auctions/${encodeURIComponent(auctionId)}/bid`, {
    method: "POST",
    body: JSON.stringify({ amount, idempotencyKey })
  });
}

export function watchAuction(auctionId: string): Promise<{ ok: true }> {
  return request(`/auctions/${encodeURIComponent(auctionId)}/watch`, { method: "POST" });
}

export function unwatchAuction(auctionId: string): Promise<{ ok: true }> {
  return request(`/auctions/${encodeURIComponent(auctionId)}/watch`, { method: "DELETE" });
}
