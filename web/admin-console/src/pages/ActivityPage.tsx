import { Fragment, useEffect, useState } from "react";
import { api, ApiError } from "../lib/api";
import type { ActivityEntry, ActorSource } from "../lib/types";
import { formatDateTime, titleCase } from "../lib/format";
import { ACTOR_SOURCE_TONE } from "../lib/tones";
import { Badge } from "../components/Badge";

const SOURCE_LABELS: Record<ActorSource, string> = {
  customer_website: "Customer (website)",
  customer_whatsapp: "Customer (WhatsApp)",
  administrator: "Administrator",
  automated_process: "Automated process",
  amy: "Amy",
  backend_system: "Backend system",
  n8n: "n8n (legacy)"
};

export function ActivityPage() {
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<ActorSource | "">("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  useEffect(() => {
    api
      .get<{ ok: boolean; activity: ActivityEntry[] }>("/admin/activity")
      .then((res) => setActivity(res.activity))
      .catch((err: unknown) => setError(err instanceof ApiError ? err.message : "Failed to load activity."))
      .finally(() => setLoading(false));
  }, []);

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const sources = Array.from(new Set(activity.map((a) => a.actor?.source))).filter(Boolean) as ActorSource[];
  const filtered = sourceFilter ? activity.filter((a) => a.actor?.source === sourceFilter) : activity;

  return (
    <div>
      <div className="page-header">
        <h1>Activity</h1>
      </div>

      <div className="tabs">
        <button type="button" className={`tab ${sourceFilter === "" ? "active" : ""}`} onClick={() => setSourceFilter("")}>
          All
        </button>
        {sources.map((s) => (
          <button key={s} type="button" className={`tab ${sourceFilter === s ? "active" : ""}`} onClick={() => setSourceFilter(s)}>
            {SOURCE_LABELS[s] || titleCase(s)}
          </button>
        ))}
      </div>

      {error && <div className="alert alert-urgent">{error}</div>}
      {loading ? (
        <div className="empty-state">Loading activity…</div>
      ) : filtered.length === 0 ? (
        <div className="empty-state">No activity recorded yet.</div>
      ) : (
        <div className="card scroll-x">
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Who</th>
                <th>Entity</th>
                <th>Action</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((entry) => (
                <Fragment key={entry.id}>
                  <tr>
                    <td className="mono">{formatDateTime(entry.createdAt)}</td>
                    <td>
                      <Badge tone={ACTOR_SOURCE_TONE[entry.actor?.source] || "dim"}>{entry.actor?.source || "unknown"}</Badge>
                    </td>
                    <td className="mono">
                      {entry.entityType}/{entry.entityId}
                    </td>
                    <td>{titleCase(entry.action)}</td>
                    <td>
                      <button className="btn btn-ghost btn-sm" onClick={() => toggle(entry.id)}>
                        {expanded.has(entry.id) ? "Hide" : "Details"}
                      </button>
                    </td>
                  </tr>
                  {expanded.has(entry.id) && (
                    <tr>
                      <td colSpan={5}>
                        <div className="diff-grid">
                          <div>
                            <div className="preview-label">Before</div>
                            <pre className="json-block">{JSON.stringify(entry.before, null, 2)}</pre>
                          </div>
                          <div>
                            <div className="preview-label">After</div>
                            <pre className="json-block">{JSON.stringify(entry.after, null, 2)}</pre>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
