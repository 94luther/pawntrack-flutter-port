import { collection, doc, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { CountdownBadge } from "../components/CountdownBadge";
import { PhoneAuthPanel } from "../components/PhoneAuthPanel";
import { useAuth } from "../context/AuthContext";
import { ApiError, fetchAuction, placeBid, unwatchAuction, watchAuction } from "../lib/api";
import { db } from "../lib/firebase";
import { formatClockTime, formatPula, toMillis } from "../lib/format";
import type { BidResponse, PublicAuction, PublicBid } from "../types";

const RETRY_DELAY_MS = 4000;
const CLOSED_STATUSES = ["closed", "cancelled", "sold", "reserve_not_met"];

export function AuctionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();

  const [auction, setAuction] = useState<PublicAuction | null>(null);
  const [recentBids, setRecentBids] = useState<PublicBid[]>([]);
  const [notFound, setNotFound] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [activeImage, setActiveImage] = useState(0);

  const [bidAmount, setBidAmount] = useState("");
  const [bidding, setBidding] = useState(false);
  const [bidResult, setBidResult] = useState<BidResponse | { ok: false; reason: "network"; message: string } | null>(null);
  const [myBidderDisplayId, setMyBidderDisplayId] = useState<string | null>(null);

  const [showPhoneAuth, setShowPhoneAuth] = useState(false);
  const [pendingAction, setPendingAction] = useState<"bid" | "watch" | null>(null);
  const [watching, setWatching] = useState(false);
  const [watchBusy, setWatchBusy] = useState(false);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    fetchAuction(id)
      .then((res) => {
        if (cancelled) return;
        setAuction((prev) => prev ?? res.auction);
        setRecentBids((prev) => (prev.length ? prev : res.recentBids));
      })
      .catch((err) => {
        if (!cancelled && err instanceof ApiError && err.status === 404) setNotFound(true);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    if (!id) return;
    const unsubscribe = onSnapshot(
      doc(db, "auctionsPublic", id),
      (snap) => {
        setReconnecting(false);
        if (!snap.exists()) {
          setNotFound(true);
          return;
        }
        setAuction({ id: snap.id, ...snap.data() } as PublicAuction);
      },
      () => {
        setReconnecting(true);
        window.setTimeout(() => setAttempt((n) => n + 1), RETRY_DELAY_MS);
      }
    );
    return () => unsubscribe();
  }, [id, attempt]);

  useEffect(() => {
    if (!id) return;
    const q = query(collection(db, "auctionsPublic", id, "publicBids"), orderBy("serverTimestamp", "desc"), limit(20));
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        setRecentBids(snap.docs.map((d) => d.data() as PublicBid));
      },
      () => {
        setReconnecting(true);
        window.setTimeout(() => setAttempt((n) => n + 1), RETRY_DELAY_MS);
      }
    );
    return () => unsubscribe();
  }, [id, attempt]);

  const isClosed = auction ? CLOSED_STATUSES.includes(auction.status) : false;
  const topBidderDisplayId = recentBids[0]?.bidderDisplayId ?? null;
  const isWinning = !!myBidderDisplayId && myBidderDisplayId === topBidderDisplayId;
  const isOutbid = !!myBidderDisplayId && topBidderDisplayId !== null && myBidderDisplayId !== topBidderDisplayId;

  const shareUrl = useMemo(() => (typeof window !== "undefined" ? window.location.href : ""), [id]);
  const shareText = auction
    ? `${auction.title} — current bid ${formatPula(auction.currentBid || auction.startingPrice)} on Last Resort Auctions. ${shareUrl}`
    : shareUrl;

  async function toggleWatch() {
    if (!id) return;
    if (!user) {
      setPendingAction("watch");
      setShowPhoneAuth(true);
      return;
    }
    setWatchBusy(true);
    try {
      if (watching) {
        await unwatchAuction(id);
        setWatching(false);
      } else {
        await watchAuction(id);
        setWatching(true);
      }
    } catch {
      // Leave watch state unchanged; the button itself communicates current state, and the
      // user can simply try again.
    } finally {
      setWatchBusy(false);
    }
  }

  async function submitBid(e?: FormEvent) {
    e?.preventDefault();
    if (!id || !auction) return;
    if (!user) {
      setPendingAction("bid");
      setShowPhoneAuth(true);
      return;
    }
    const amount = Number(bidAmount);
    if (!Number.isFinite(amount) || amount <= 0) return;

    setBidding(true);
    try {
      const result = await placeBid(id, amount, crypto.randomUUID());
      setBidResult(result);
      if (result.ok) {
        setMyBidderDisplayId(result.bid.bidderDisplayId);
        setBidAmount(String(result.minimumNextBid));
      }
    } catch (err) {
      setBidResult({ ok: false, reason: "network", message: err instanceof ApiError ? err.message : "Something went wrong." });
    } finally {
      setBidding(false);
    }
  }

  function handlePhoneVerified() {
    setShowPhoneAuth(false);
    const action = pendingAction;
    setPendingAction(null);
    if (action === "bid") submitBid();
    if (action === "watch") toggleWatch();
  }

  if (notFound) {
    return (
      <div className="container" style={{ padding: "60px 20px", textAlign: "center" }}>
        <p style={{ marginBottom: 12 }}>This auction could not be found.</p>
        <Link to="/" className="btn btn--ghost">
          Back to live auctions
        </Link>
      </div>
    );
  }

  if (!auction) {
    return (
      <div className="container" style={{ padding: "32px 20px 60px" }}>
        <div className="skeleton" style={{ aspectRatio: "16 / 10", marginBottom: 20 }} />
        <div className="skeleton" style={{ height: 32, width: "60%", marginBottom: 12 }} />
        <div className="skeleton" style={{ height: 20, width: "40%" }} />
      </div>
    );
  }

  const images = auction.images?.length ? auction.images : [{ url: "" }];

  return (
    <div className="container" style={{ padding: "24px 20px 60px" }}>
      {reconnecting && (
        <div className="banner banner--warning" style={{ borderRadius: 8, marginBottom: 20 }}>
          Reconnecting to live updates. Prices shown may be a moment behind.
        </div>
      )}

      <Link to="/" className="dim mono" style={{ fontSize: 12, textDecoration: "none" }}>
        &larr; Live auctions
      </Link>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1.3fr) minmax(280px, 1fr)",
          gap: 32,
          marginTop: 16
        }}
        className="detail-grid"
      >
        <div>
          <div className="card" style={{ aspectRatio: "4 / 3", overflow: "hidden", background: "var(--char-700)", marginBottom: 10 }}>
            {images[activeImage]?.url ? (
              <img
                src={images[activeImage].url}
                alt={auction.title}
                style={{ width: "100%", height: "100%", objectFit: "cover" }}
              />
            ) : (
              <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <span className="dim mono">No image available</span>
              </div>
            )}
          </div>
          {images.length > 1 && (
            <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4 }}>
              {images.map((img, i) => (
                <button
                  key={i}
                  onClick={() => setActiveImage(i)}
                  style={{
                    width: 64,
                    height: 64,
                    flexShrink: 0,
                    padding: 0,
                    border: i === activeImage ? "2px solid var(--brass)" : "1px solid var(--char-600)",
                    borderRadius: 6,
                    overflow: "hidden",
                    cursor: "pointer",
                    background: "var(--char-700)"
                  }}
                >
                  {img.url && <img src={img.url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
                </button>
              ))}
            </div>
          )}

          {auction.videoUrl && (
            <div style={{ marginTop: 16 }}>
              <video src={auction.videoUrl} controls style={{ width: "100%", borderRadius: 12 }} />
            </div>
          )}

          <div style={{ marginTop: 24 }}>
            <h2 style={{ fontSize: 16, marginBottom: 8 }}>Description</h2>
            <p className="dim" style={{ whiteSpace: "pre-wrap", lineHeight: 1.6 }}>
              {auction.description}
            </p>
          </div>

          <div style={{ marginTop: 20 }}>
            <h2 style={{ fontSize: 16, marginBottom: 8 }}>Condition</h2>
            <p className="dim" style={{ whiteSpace: "pre-wrap", lineHeight: 1.6 }}>
              {auction.conditionSummary}
            </p>
          </div>

          <div style={{ marginTop: 28 }}>
            <h2 style={{ fontSize: 16, marginBottom: 10 }}>Bid history</h2>
            {recentBids.length === 0 ? (
              <p className="dim" style={{ fontSize: 14 }}>No bids yet. Be the first.</p>
            ) : (
              <div className="card" style={{ overflow: "hidden" }}>
                {recentBids.map((b, i) => (
                  <div
                    key={i}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      padding: "10px 16px",
                      borderBottom: i === recentBids.length - 1 ? "none" : "1px solid var(--char-600)"
                    }}
                  >
                    <span className="mono" style={{ fontSize: 13 }}>
                      {b.bidderDisplayId}
                    </span>
                    <span className="mono" style={{ fontSize: 13, color: "var(--brass)" }}>
                      {formatPula(b.amount)}
                    </span>
                    <span className="dim mono" style={{ fontSize: 12 }}>
                      {formatClockTime(toMillis(b.serverTimestamp))}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div>
          <div className="card" style={{ padding: 20, position: "sticky", top: 84 }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
              {auction.demo && <span className="pill pill--brass">Demo</span>}
              <span className="pill">{auction.branch}</span>
              <span className="pill">{auction.category}</span>
            </div>

            <div className="mono dim" style={{ fontSize: 12, marginBottom: 4 }}>
              {auction.auctionNumber}
            </div>
            <h1 style={{ fontSize: 24, marginBottom: 16 }}>{auction.title}</h1>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <CountdownBadge closeAt={auction.closeAt} />
              {auction.status === "extended" && <span className="pill pill--warning">Extended</span>}
            </div>

            <div style={{ marginBottom: 4 }}>
              <div className="dim" style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: "0.04em" }}>
                {isClosed ? "Final bid" : "Current bid"}
              </div>
              <div className="mono" style={{ fontSize: 30, fontWeight: 700, color: "var(--brass)" }}>
                {formatPula(auction.currentBid || auction.startingPrice)}
              </div>
            </div>
            <div className="dim mono" style={{ fontSize: 13, marginBottom: 4 }}>
              {auction.bidCount} bid{auction.bidCount === 1 ? "" : "s"} &middot; {auction.uniqueBidderCount} bidder
              {auction.uniqueBidderCount === 1 ? "" : "s"}
            </div>

            {auction.reserveEnabled && (
              <div style={{ marginBottom: 4 }}>
                {auction.reserveMet ? (
                  <span className="pill pill--success">Reserve met</span>
                ) : (
                  <span className="pill pill--warning">Reserve not yet met</span>
                )}
              </div>
            )}

            {isWinning && !isClosed && (
              <div className="banner" style={{ background: "rgba(94,194,106,0.14)", color: "var(--success)", borderRadius: 8, marginTop: 12 }}>
                You are currently winning
              </div>
            )}
            {isOutbid && !isClosed && (
              <div className="banner banner--warning" style={{ borderRadius: 8, marginTop: 12 }}>
                You have been outbid
              </div>
            )}
            {isClosed && (
              <div className="banner" style={{ background: "var(--char-700)", borderRadius: 8, marginTop: 12 }}>
                {auction.status === "sold" && isWinning
                  ? "You won this auction. The branch will contact you about payment and collection."
                  : auction.status === "sold"
                    ? "This auction has closed and sold."
                    : auction.status === "reserve_not_met"
                      ? "This auction closed without meeting the reserve price."
                      : "This auction is no longer accepting bids."}
              </div>
            )}

            {!isClosed && (
              <form onSubmit={submitBid} style={{ marginTop: 18, display: "flex", flexDirection: "column", gap: 10 }}>
                <label className="mono dim" style={{ fontSize: 12 }} htmlFor="bid-amount">
                  Your bid (minimum {formatPula(auction.minimumNextBid)})
                </label>
                <input
                  id="bid-amount"
                  type="number"
                  inputMode="numeric"
                  min={auction.minimumNextBid}
                  step={auction.minIncrement}
                  placeholder={String(auction.minimumNextBid)}
                  value={bidAmount}
                  onChange={(e) => setBidAmount(e.target.value)}
                  disabled={bidding}
                />
                <button type="submit" className="btn" disabled={bidding || !bidAmount.trim()}>
                  {bidding ? "Placing bid..." : "Place bid"}
                </button>
              </form>
            )}

            {bidResult && (
              <div
                className="banner"
                style={{
                  marginTop: 12,
                  borderRadius: 8,
                  background: bidResult.ok ? "rgba(94,194,106,0.14)" : "rgba(220,38,38,0.14)",
                  color: bidResult.ok ? "var(--success)" : "#f4a3a3",
                  textAlign: "left"
                }}
              >
                {bidResult.ok ? (
                  <>
                    Bid accepted at {formatPula(bidResult.bid.amount)}.
                    {bidResult.extended && " The auction was extended because your bid landed in the final minutes."}
                  </>
                ) : (
                  <>
                    {bidResult.message}
                    {"minimumValidBid" in bidResult && bidResult.minimumValidBid != null && (
                      <> Minimum valid bid: {formatPula(bidResult.minimumValidBid)}.</>
                    )}
                  </>
                )}
              </div>
            )}

            {showPhoneAuth && (
              <div style={{ marginTop: 16 }}>
                <PhoneAuthPanel
                  onVerified={handlePhoneVerified}
                  onCancel={() => {
                    setShowPhoneAuth(false);
                    setPendingAction(null);
                  }}
                />
              </div>
            )}

            <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
              <button className="btn btn--ghost btn--small" onClick={toggleWatch} disabled={watchBusy} type="button">
                {watching ? "Watching" : "Watch this lot"}
              </button>
              <a
                className="btn btn--ghost btn--small"
                href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
                target="_blank"
                rel="noreferrer"
              >
                Share on WhatsApp
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
