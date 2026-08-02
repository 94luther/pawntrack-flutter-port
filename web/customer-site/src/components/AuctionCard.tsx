import { Link } from "react-router-dom";
import { CountdownBadge } from "./CountdownBadge";
import { formatPula } from "../lib/format";
import type { PublicAuction } from "../types";

export function AuctionCard({ auction }: { auction: PublicAuction }) {
  const image = auction.images?.[0]?.url;
  const showReserveNotice = auction.reserveEnabled && !auction.reserveMet;

  return (
    <Link
      to={`/auctions/${auction.id}`}
      className="card"
      style={{ display: "flex", flexDirection: "column", overflow: "hidden", textDecoration: "none", color: "inherit" }}
    >
      <div style={{ position: "relative", aspectRatio: "4 / 3", background: "var(--char-700)" }}>
        {image ? (
          <img src={image} alt={auction.title} style={{ width: "100%", height: "100%", objectFit: "cover" }} loading="lazy" />
        ) : (
          <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <span className="dim mono" style={{ fontSize: 12 }}>
              No image
            </span>
          </div>
        )}
        <div style={{ position: "absolute", top: 10, left: 10, display: "flex", gap: 6 }}>
          {auction.demo && <span className="pill pill--brass">Demo</span>}
        </div>
        <div style={{ position: "absolute", top: 10, right: 10 }}>
          <CountdownBadge closeAt={auction.closeAt} />
        </div>
      </div>

      <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10, flex: 1 }}>
        <div>
          <div className="mono dim" style={{ fontSize: 11, marginBottom: 2 }}>
            {auction.auctionNumber} &middot; {auction.branch}
          </div>
          <h3 style={{ fontSize: 18, lineHeight: 1.25 }}>{auction.title}</h3>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginTop: "auto" }}>
          <div>
            <div className="dim" style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.04em" }}>
              Current bid
            </div>
            <div className="mono" style={{ fontSize: 20, fontWeight: 700, color: "var(--brass)" }}>
              {formatPula(auction.currentBid || auction.startingPrice)}
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div className="dim" style={{ fontSize: 11 }}>
              {auction.bidCount} bid{auction.bidCount === 1 ? "" : "s"}
            </div>
            <div className="mono dim" style={{ fontSize: 12 }}>
              Min next {formatPula(auction.minimumNextBid)}
            </div>
          </div>
        </div>

        {showReserveNotice && <span className="pill pill--warning" style={{ alignSelf: "flex-start" }}>Reserve not yet met</span>}
      </div>
    </Link>
  );
}
