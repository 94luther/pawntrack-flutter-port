interface FirestoreLikeTimestamp {
  toDate: () => Date;
}

function isFirestoreTimestamp(value: unknown): value is FirestoreLikeTimestamp {
  return typeof value === "object" && value !== null && typeof (value as FirestoreLikeTimestamp).toDate === "function";
}

export function toDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (isFirestoreTimestamp(value)) return value.toDate();
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

export function formatPula(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return "P0";
  return `P${Math.round(amount).toLocaleString("en-US")}`;
}

export function formatDateTime(value: unknown): string {
  const date = toDate(value);
  if (!date) return "—";
  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

export function formatRelative(value: unknown): string {
  const date = toDate(value);
  if (!date) return "—";
  const diffMs = date.getTime() - Date.now();
  const abs = Math.abs(diffMs);
  const future = diffMs > 0;
  const minutes = Math.round(abs / 60000);
  let label: string;
  if (minutes < 1) label = "moments";
  else if (minutes < 60) label = `${minutes}m`;
  else if (minutes < 60 * 24) label = `${Math.round(minutes / 60)}h`;
  else label = `${Math.round(minutes / (60 * 24))}d`;
  return future ? `in ${label}` : `${label} ago`;
}

export function titleCase(value: string): string {
  return value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
