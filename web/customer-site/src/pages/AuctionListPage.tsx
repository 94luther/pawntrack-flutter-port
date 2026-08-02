import { collection, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { useEffect, useState } from "react";
import { AuctionCard } from "../components/AuctionCard";
import { db } from "../lib/firebase";
import { fetchLiveAuctions } from "../lib/api";
import type { PublicAuction } from "../types";

const RETRY_DELAY_MS = 4000;

export function AuctionListPage() {
  const [auctions, setAuctions] = useState<PublicAuction[] | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [fatalError, setFatalError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchLiveAuctions("live")
      .then((res) => {
        if (!cancelled) setAuctions((prev) => prev ?? res.auctions);
      })
      .catch(() => {
        // The Firestore listener below is the fallback source for first paint too.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const q = query(collection(db, "auctionsPublic"), where("status", "in", ["live", "extended"]), orderBy("closeAt", "asc"));

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        setReconnecting(false);
        setFatalError(false);
        setAuctions(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PublicAuction));
      },
      () => {
        setAuctions((prev) => {
          if (prev === null) setFatalError(true);
          else setReconnecting(true);
          return prev;
        });
        window.setTimeout(() => setAttempt((n) => n + 1), RETRY_DELAY_MS);
      }
    );

    return () => unsubscribe();
  }, [attempt]);

  return (
    <div className="container" style={{ padding: "32px 20px 60px" }}>
      {reconnecting && (
        <div className="banner banner--warning" style={{ borderRadius: 8, marginBottom: 20 }}>
          Reconnecting to live updates. Showing the last known prices.
        </div>
      )}

      <div style={{ marginBottom: 28 }}>
        <h1 style={{ fontSize: 32, marginBottom: 8 }}>Live Auctions</h1>
        <p className="dim">Bid in real time from the web or WhatsApp. Every bid is final once accepted.</p>
      </div>

      {auctions === null && !fatalError && <ListSkeleton />}

      {auctions === null && fatalError && (
        <div className="card" style={{ padding: 24, textAlign: "center" }}>
          <p style={{ marginBottom: 4 }}>Could not load auctions.</p>
          <p className="dim" style={{ fontSize: 13 }}>Check your connection. Retrying automatically...</p>
        </div>
      )}

      {auctions !== null && auctions.length === 0 && (
        <div className="card" style={{ padding: 40, textAlign: "center" }}>
          <p className="dim">No live auctions right now. Check back soon.</p>
        </div>
      )}

      {auctions !== null && auctions.length > 0 && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
            gap: 20
          }}
        >
          {auctions.map((a) => (
            <AuctionCard key={a.id} auction={a} />
          ))}
        </div>
      )}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
        gap: 20
      }}
    >
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="skeleton" style={{ aspectRatio: "4 / 5" }} />
      ))}
    </div>
  );
}
