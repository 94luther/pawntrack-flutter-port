import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import type { Auction, AuctionStatus } from "../lib/types";
import { formatDateTime, formatPula, formatRelative } from "../lib/format";
import { auctionStatusTone } from "../lib/tones";
import { Badge } from "../components/Badge";
import { canWrite, useAuth } from "../context/AuthContext";

const STATUS_OPTIONS: { value: AuctionStatus | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "draft", label: "Draft" },
  { value: "scheduled", label: "Scheduled" },
  { value: "live", label: "Live" },
  { value: "extended", label: "Extended" },
  { value: "paused", label: "Paused" },
  { value: "closed", label: "Closed" },
  { value: "sold", label: "Sold" },
  { value: "reserve_not_met", label: "Reserve not met" },
  { value: "cancelled", label: "Cancelled" }
];

export function AuctionsListPage() {
  const { staff } = useAuth();
  const navigate = useNavigate();
  const [status, setStatus] = useState<AuctionStatus | "">("");
  const [auctions, setAuctions] = useState<Auction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const query = status ? `?status=${status}` : "";
    api
      .get<{ ok: boolean; auctions: Auction[] }>(`/admin/auctions${query}`)
      .then((res) => {
        if (!cancelled) setAuctions(res.auctions);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : "Failed to load auctions.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [status]);

  return (
    <div>
      <div className="page-header">
        <h1>Auctions</h1>
        {canWrite(staff?.role) && (
          <Link className="btn btn-primary" to="/auctions/new">
            New auction
          </Link>
        )}
      </div>

      <div className="tabs">
        {STATUS_OPTIONS.map((opt) => (
          <button
            key={opt.value || "all"}
            type="button"
            className={`tab ${status === opt.value ? "active" : ""}`}
            onClick={() => setStatus(opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {error && <div className="alert alert-urgent">{error}</div>}
      {loading ? (
        <div className="empty-state">Loading auctions…</div>
      ) : auctions.length === 0 ? (
        <div className="empty-state">No auctions in this filter.</div>
      ) : (
        <div className="card scroll-x">
          <table className="data-table">
            <thead>
              <tr>
                <th>Lot</th>
                <th>Title</th>
                <th>Branch</th>
                <th>Status</th>
                <th>Current bid</th>
                <th>Bids</th>
                <th>Closes</th>
              </tr>
            </thead>
            <tbody>
              {auctions.map((a) => (
                <tr key={a.id} className="row-clickable" onClick={() => navigate(`/auctions/${a.id}`)}>
                  <td className="mono">
                    {a.auctionNumber}
                    {a.demo && <span className="badge badge-dim badge-tiny">demo</span>}
                  </td>
                  <td>{a.title}</td>
                  <td>{a.branch}</td>
                  <td>
                    <Badge tone={auctionStatusTone(a.status)}>{a.status}</Badge>
                  </td>
                  <td className="mono">{formatPula(a.currentBid || a.startingPrice)}</td>
                  <td className="mono">{a.bidCount}</td>
                  <td>
                    <div>{formatDateTime(a.closeAt)}</div>
                    <div className="dim-text">{formatRelative(a.closeAt)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
