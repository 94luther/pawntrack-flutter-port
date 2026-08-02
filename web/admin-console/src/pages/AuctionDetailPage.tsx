import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import type { Auction, Bid } from "../lib/types";
import { formatDateTime, formatPula, formatRelative, titleCase } from "../lib/format";
import { auctionStatusTone } from "../lib/tones";
import { Badge } from "../components/Badge";
import { canWrite, useAuth } from "../context/AuthContext";

const BID_POLL_MS = 4000;

export function AuctionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { staff } = useAuth();
  const writeAllowed = canWrite(staff?.role);

  const [auction, setAuction] = useState<Auction | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [bids, setBids] = useState<Bid[]>([]);

  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [showPause, setShowPause] = useState(false);
  const [pauseReason, setPauseReason] = useState("");
  const [showCancel, setShowCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [showExtend, setShowExtend] = useState(false);
  const [extendSeconds, setExtendSeconds] = useState(120);

  const loadAuction = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api.get<{ ok: boolean; auction: Auction }>(`/admin/auctions/${id}`);
      setAuction(res.auction);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : "Failed to load auction.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  const loadBids = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api.get<{ ok: boolean; bids: Bid[] }>(`/admin/auctions/${id}/bids`);
      setBids(res.bids);
    } catch {
      // polling failures are silent — the last-known feed stays visible
    }
  }, [id]);

  useEffect(() => {
    void loadAuction();
    void loadBids();
  }, [loadAuction, loadBids]);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    pollRef.current = setInterval(() => void loadBids(), BID_POLL_MS);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [loadBids]);

  async function runAction(fn: () => Promise<unknown>) {
    setActionBusy(true);
    setActionError(null);
    try {
      await fn();
      await loadAuction();
      setShowPause(false);
      setShowCancel(false);
      setShowExtend(false);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Action failed.");
    } finally {
      setActionBusy(false);
    }
  }

  if (loading) return <div className="empty-state">Loading auction…</div>;
  if (loadError || !auction) return <div className="alert alert-urgent">{loadError || "Auction not found."}</div>;

  const canPublish = writeAllowed && ["draft", "scheduled"].includes(auction.status);
  const canPause = writeAllowed && ["live", "extended"].includes(auction.status);
  const canResume = writeAllowed && auction.status === "paused";
  const canCancel = writeAllowed && !["closed", "sold", "cancelled"].includes(auction.status);
  const canExtend = writeAllowed && ["live", "extended"].includes(auction.status);

  return (
    <div>
      <div className="page-header">
        <div>
          <Link to="/auctions" className="back-link">
            ← Auctions
          </Link>
          <h1>
            {auction.title} <span className="mono dim-text">{auction.auctionNumber}</span>
          </h1>
        </div>
        <Badge tone={auctionStatusTone(auction.status)}>{auction.status}</Badge>
      </div>

      {actionError && <div className="alert alert-urgent">{actionError}</div>}

      <div className="detail-grid">
        <div className="card">
          <h3 className="section-title">Lot</h3>
          <dl className="kv">
            <dt>Branch</dt>
            <dd>{auction.branch}</dd>
            <dt>Category</dt>
            <dd>{auction.category}</dd>
            <dt>Condition</dt>
            <dd>{auction.conditionSummary || "—"}</dd>
            <dt>Description</dt>
            <dd>{auction.description || "—"}</dd>
            {auction.demo && (
              <>
                <dt>Demo</dt>
                <dd>
                  <span className="badge badge-dim">demo lot</span>
                </dd>
              </>
            )}
          </dl>
          {auction.images.length > 0 && (
            <div className="image-thumbs">
              {auction.images.map((img) => (
                <a key={img.url} href={img.url} target="_blank" rel="noreferrer">
                  <img src={img.url} alt="" />
                </a>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <h3 className="section-title">Pricing</h3>
          <dl className="kv">
            <dt>Starting price</dt>
            <dd className="mono">{formatPula(auction.startingPrice)}</dd>
            <dt>Current bid</dt>
            <dd className="mono">{formatPula(auction.currentBid)}</dd>
            <dt>Min increment</dt>
            <dd className="mono">{formatPula(auction.minIncrement)}</dd>
            <dt>Reserve</dt>
            <dd className="mono">{auction.reserveEnabled ? formatPula(auction.reservePrice) : "None"}</dd>
            <dt>Bids</dt>
            <dd>
              {auction.bidCount} ({auction.uniqueBidderCount} unique bidders)
            </dd>
            <dt>Opens</dt>
            <dd>{formatDateTime(auction.openAt)}</dd>
            <dt>Closes</dt>
            <dd>
              {formatDateTime(auction.closeAt)} <span className="dim-text">({formatRelative(auction.closeAt)})</span>
            </dd>
            {auction.originalCloseAt !== auction.closeAt && (
              <>
                <dt>Original close</dt>
                <dd className="dim-text">{formatDateTime(auction.originalCloseAt)}</dd>
              </>
            )}
          </dl>
        </div>

        <div className="card">
          <h3 className="section-title">Anti-sniping</h3>
          <dl className="kv">
            <dt>Enabled</dt>
            <dd>{auction.antiSniping.enabled ? "Yes" : "No"}</dd>
            <dt>Trigger window</dt>
            <dd>{auction.antiSniping.triggerWindowSeconds}s</dd>
            <dt>Extension length</dt>
            <dd>{auction.antiSniping.extensionSeconds}s</dd>
            <dt>Max cumulative</dt>
            <dd>{auction.antiSniping.maxCumulativeExtensionSeconds ?? "Unlimited"}</dd>
            <dt>Used so far</dt>
            <dd>{auction.antiSniping.cumulativeExtensionSeconds}s</dd>
          </dl>

          <h3 className="section-title">Verification</h3>
          <dl className="kv">
            <dt>Required tier</dt>
            <dd>{titleCase(auction.verification.requiredTier)}</dd>
            <dt>Deposit</dt>
            <dd>
              {auction.verification.depositRequired
                ? auction.verification.depositType === "fixed"
                  ? formatPula(auction.verification.depositAmount)
                  : `${auction.verification.depositPercentage}%`
                : "Not required"}
            </dd>
          </dl>
        </div>

        <div className="card">
          <h3 className="section-title">Actions</h3>
          <div className="action-row">
            {canPublish && (
              <button className="btn btn-primary btn-sm" disabled={actionBusy} onClick={() => runAction(() => api.post(`/admin/auctions/${id}/publish`))}>
                Publish
              </button>
            )}
            {canResume && (
              <button className="btn btn-primary btn-sm" disabled={actionBusy} onClick={() => runAction(() => api.post(`/admin/auctions/${id}/resume`))}>
                Resume
              </button>
            )}
            {canPause && (
              <button className="btn btn-ghost btn-sm" disabled={actionBusy} onClick={() => setShowPause((v) => !v)}>
                Pause
              </button>
            )}
            {canExtend && (
              <button className="btn btn-ghost btn-sm" disabled={actionBusy} onClick={() => setShowExtend((v) => !v)}>
                Extend
              </button>
            )}
            {canCancel && (
              <button className="btn btn-danger btn-sm" disabled={actionBusy} onClick={() => setShowCancel((v) => !v)}>
                Cancel
              </button>
            )}
            {!canPublish && !canResume && !canPause && !canExtend && !canCancel && (
              <div className="dim-text">No actions available in status "{auction.status}".</div>
            )}
          </div>

          {showPause && (
            <div className="inline-action-form">
              <label htmlFor="pauseReason">Reason for pausing</label>
              <input id="pauseReason" type="text" value={pauseReason} onChange={(e) => setPauseReason(e.target.value)} />
              <button
                className="btn btn-primary btn-sm"
                disabled={actionBusy || !pauseReason.trim()}
                onClick={() => runAction(() => api.post(`/admin/auctions/${id}/pause`, { reason: pauseReason.trim() }))}
              >
                Confirm pause
              </button>
            </div>
          )}

          {showCancel && (
            <div className="inline-action-form">
              <label htmlFor="cancelReason">Reason for cancelling</label>
              <input id="cancelReason" type="text" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
              <button
                className="btn btn-danger btn-sm"
                disabled={actionBusy || !cancelReason.trim()}
                onClick={() => runAction(() => api.post(`/admin/auctions/${id}/cancel`, { reason: cancelReason.trim() }))}
              >
                Confirm cancel
              </button>
            </div>
          )}

          {showExtend && (
            <div className="inline-action-form">
              <label htmlFor="extendSeconds">Additional seconds</label>
              <input
                id="extendSeconds"
                type="number"
                min={1}
                value={extendSeconds}
                onChange={(e) => setExtendSeconds(Number(e.target.value))}
              />
              <button
                className="btn btn-primary btn-sm"
                disabled={actionBusy || extendSeconds <= 0}
                onClick={() => runAction(() => api.post(`/admin/auctions/${id}/extend`, { additionalSeconds: extendSeconds }))}
              >
                Confirm extend
              </button>
            </div>
          )}
        </div>
      </div>

      <h3 className="section-title">Live bid feed</h3>
      <div className="card scroll-x">
        {bids.length === 0 ? (
          <div className="empty-state">No bids yet.</div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Bidder</th>
                <th>Customer ID</th>
                <th>Amount</th>
                <th>Source</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {bids.map((bid) => (
                <tr key={bid.id}>
                  <td className="mono">{formatDateTime(bid.serverTimestamp)}</td>
                  <td>{bid.bidderDisplayId}</td>
                  <td className="mono dim-text">{bid.customerId}</td>
                  <td className="mono">{formatPula(bid.amount)}</td>
                  <td>{titleCase(bid.source)}</td>
                  <td>
                    {bid.status === "accepted" ? (
                      <span className="badge badge-success">Accepted{bid.triggeredExtension ? " · extended" : ""}</span>
                    ) : (
                      <span className="badge badge-urgent">{titleCase(bid.rejectReason || "rejected")}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
