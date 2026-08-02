import { useEffect, useState } from "react";
import { countdownFrom, toMillis } from "../lib/format";
import type { FirestoreMoment } from "../types";

const URGENCY_CLASS: Record<string, string> = {
  closed: "pill",
  urgent: "pill pill--urgent",
  warning: "pill pill--warning",
  comfortable: "pill pill--success"
};

export function CountdownBadge({ closeAt }: { closeAt: FirestoreMoment }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const { label, urgency } = countdownFrom(toMillis(closeAt), now);

  return <span className={`${URGENCY_CLASS[urgency]} mono`}>{label}</span>;
}
