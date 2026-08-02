import type { FirestoreMoment } from "../types";

export function formatPula(amount: number): string {
  return `P${Math.round(amount).toLocaleString("en-US")}`;
}

export function toMillis(value: FirestoreMoment): number | null {
  if (!value) return null;
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof value.toDate === "function") return value.toDate().getTime();
  return null;
}

export interface CountdownParts {
  totalMs: number;
  label: string;
  urgency: "closed" | "urgent" | "warning" | "comfortable";
}

// Urgency thresholds: comfortable while more than 10 minutes remain, amber inside the last
// 10 minutes (matches the default anti-sniping trigger window so the color change lines up
// with "a bid here could extend the clock"), red inside the final 2 minutes.
const WARNING_THRESHOLD_MS = 10 * 60 * 1000;
const URGENT_THRESHOLD_MS = 2 * 60 * 1000;

export function countdownFrom(closeAtMs: number | null, nowMs: number): CountdownParts {
  if (closeAtMs === null) {
    return { totalMs: 0, label: "--", urgency: "comfortable" };
  }
  const totalMs = closeAtMs - nowMs;
  if (totalMs <= 0) {
    return { totalMs: 0, label: "Closed", urgency: "closed" };
  }

  const totalSeconds = Math.floor(totalMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  let label: string;
  if (days > 0) {
    label = `${days}d ${hours}h`;
  } else if (hours > 0) {
    label = `${hours}h ${minutes}m`;
  } else {
    label = `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  }

  const urgency = totalMs <= URGENT_THRESHOLD_MS ? "urgent" : totalMs <= WARNING_THRESHOLD_MS ? "warning" : "comfortable";
  return { totalMs, label, urgency };
}

export function formatClockTime(ms: number | null): string {
  if (ms === null) return "--";
  return new Date(ms).toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  });
}
