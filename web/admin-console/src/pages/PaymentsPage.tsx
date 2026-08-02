import { useEffect, useState } from "react";
import { collection, doc, getDoc, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { db } from "../lib/firebase";
import { api, ApiError } from "../lib/api";
import type { CollectionRecord, PaymentMethod, PaymentRecord } from "../lib/types";
import { formatDateTime, formatPula, titleCase } from "../lib/format";
import { collectionStatusTone, paymentStatusTone } from "../lib/tones";
import { Badge } from "../components/Badge";
import { canManage, canWrite, useAuth } from "../context/AuthContext";

const PAYMENT_METHODS: PaymentMethod[] = ["bank_transfer", "cash", "orange_money", "other"];

function useAuctionNumbers(ids: string[]): Record<string, string> {
  const [map, setMap] = useState<Record<string, string>>({});

  useEffect(() => {
    const missing = Array.from(new Set(ids)).filter((id) => id && !(id in map));
    if (missing.length === 0) return;
    let cancelled = false;
    (async () => {
      const entries = await Promise.all(
        missing.map(async (id) => {
          try {
            const snap = await getDoc(doc(db, "auctions", id));
            const data = snap.data();
            return [id, data ? `${data.auctionNumber} — ${data.title}` : id] as const;
          } catch {
            return [id, id] as const;
          }
        })
      );
      if (!cancelled) {
        setMap((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join(",")]);

  return map;
}

function PaymentsPanel({ writeAllowed }: { writeAllowed: boolean }) {
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [method, setMethod] = useState<PaymentMethod>("bank_transfer");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const auctionNumbers = useAuctionNumbers(payments.map((p) => p.auctionId));

  useEffect(() => {
    const q = query(collection(db, "payments"), orderBy("createdAt", "desc"), limit(100));
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        setPayments(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PaymentRecord));
        setLoading(false);
        setError(null);
      },
      (err) => {
        setError(err.message || "Failed to load payments.");
        setLoading(false);
      }
    );
    return unsubscribe;
  }, []);

  async function confirmPayment(paymentId: string) {
    setBusyId(paymentId);
    setActionError(null);
    try {
      await api.post(`/admin/payments/${paymentId}/confirm`, { method });
      setConfirmingId(null);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Failed to confirm payment.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="card">
      <h3 className="section-title">Payments</h3>
      {actionError && <div className="alert alert-urgent">{actionError}</div>}
      {error && <div className="alert alert-urgent">{error}</div>}
      {loading ? (
        <div className="empty-state">Loading payments…</div>
      ) : payments.length === 0 ? (
        <div className="empty-state">No payment records yet.</div>
      ) : (
        <div className="scroll-x">
          <table className="data-table">
            <thead>
              <tr>
                <th>Auction</th>
                <th>Customer</th>
                <th>Amount</th>
                <th>Method</th>
                <th>Status</th>
                <th>Reference</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>{auctionNumbers[p.auctionId] || p.auctionId}</td>
                  <td className="mono dim-text">{p.customerId}</td>
                  <td className="mono">{formatPula(p.amount)}</td>
                  <td>{titleCase(p.method)}</td>
                  <td>
                    <Badge tone={paymentStatusTone(p.status)}>{p.status}</Badge>
                  </td>
                  <td className="mono dim-text">{p.reference || "—"}</td>
                  <td>
                    {writeAllowed && p.status !== "confirmed" && (
                      <>
                        {confirmingId === p.id ? (
                          <span className="inline-confirm">
                            <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                              {PAYMENT_METHODS.map((m) => (
                                <option key={m} value={m}>
                                  {titleCase(m)}
                                </option>
                              ))}
                            </select>
                            <button
                              className="btn btn-primary btn-sm"
                              disabled={busyId === p.id}
                              onClick={() => void confirmPayment(p.id)}
                            >
                              Confirm
                            </button>
                          </span>
                        ) : (
                          <button className="btn btn-ghost btn-sm" onClick={() => setConfirmingId(p.id)}>
                            Confirm payment
                          </button>
                        )}
                      </>
                    )}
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

function CollectionsPanel({ writeAllowed }: { writeAllowed: boolean }) {
  const [items, setItems] = useState<CollectionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const auctionNumbers = useAuctionNumbers(items.map((i) => i.auctionId));

  useEffect(() => {
    const q = query(collection(db, "collections"), limit(200));
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        setItems(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as CollectionRecord));
        setLoading(false);
        setError(null);
      },
      (err) => {
        setError(err.message || "Failed to load collections.");
        setLoading(false);
      }
    );
    return unsubscribe;
  }, []);

  async function transition(collectionId: string, action: "ready" | "collected") {
    setBusyId(collectionId);
    setActionError(null);
    try {
      await api.post(`/admin/collections/${collectionId}/${action}`);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Failed to update collection.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="card">
      <h3 className="section-title">Collections</h3>
      {actionError && <div className="alert alert-urgent">{actionError}</div>}
      {error && <div className="alert alert-urgent">{error}</div>}
      {loading ? (
        <div className="empty-state">Loading collections…</div>
      ) : items.length === 0 ? (
        <div className="empty-state">No collection records yet.</div>
      ) : (
        <div className="scroll-x">
          <table className="data-table">
            <thead>
              <tr>
                <th>Auction</th>
                <th>Customer</th>
                <th>Branch</th>
                <th>Status</th>
                <th>Scheduled</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id}>
                  <td>{auctionNumbers[c.auctionId] || c.auctionId}</td>
                  <td className="mono dim-text">{c.customerId}</td>
                  <td>{c.branch}</td>
                  <td>
                    <Badge tone={collectionStatusTone(c.status)}>{c.status}</Badge>
                  </td>
                  <td>{formatDateTime(c.scheduledAt)}</td>
                  <td>
                    {writeAllowed && (c.status === "pending" || c.status === "overdue") && (
                      <button
                        className="btn btn-ghost btn-sm"
                        disabled={busyId === c.id}
                        onClick={() => void transition(c.id, "ready")}
                      >
                        Mark ready
                      </button>
                    )}
                    {writeAllowed && c.status === "ready" && (
                      <button
                        className="btn btn-primary btn-sm"
                        disabled={busyId === c.id}
                        onClick={() => void transition(c.id, "collected")}
                      >
                        Mark collected
                      </button>
                    )}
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

export function PaymentsPage() {
  const { staff } = useAuth();

  return (
    <div>
      <div className="page-header">
        <h1>Payments & Collections</h1>
      </div>
      <div className="stacked-cards">
        <PaymentsPanel writeAllowed={canManage(staff?.role)} />
        <CollectionsPanel writeAllowed={canWrite(staff?.role)} />
      </div>
    </div>
  );
}
