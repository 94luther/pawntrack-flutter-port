import "./env.mjs";
import { db, Timestamp, FieldValue } from "../../lib/firebaseAdmin.mjs";

const TOP_LEVEL_COLLECTIONS = [
  "auctions",
  "auctionsPublic",
  "auctionBids",
  "idempotencyKeys",
  "customers",
  "rateLimitCounters",
  "winners",
  "payments",
  "collections",
  "auctionExtensions",
  "auditLog",
  "deposits"
];

// auctions/{id}/bidderIndex and auctionsPublic/{id}/publicBids are the only subcollections the
// engine writes to; deleting a parent doc in Firestore does not delete its subcollections, so
// they have to be walked explicitly or later tests would see stale bidderIndex docs and assign
// wrong bidderDisplayId numbers.
const KNOWN_SUBCOLLECTIONS = ["bidderIndex", "publicBids"];

async function deleteCollectionDeep(collectionRef) {
  const snap = await collectionRef.get();
  if (snap.empty) return;
  const batch = db.batch();
  for (const doc of snap.docs) {
    for (const sub of KNOWN_SUBCOLLECTIONS) {
      await deleteCollectionDeep(doc.ref.collection(sub));
    }
    batch.delete(doc.ref);
  }
  await batch.commit();
}

/**
 * Wipes every collection the auction engine/admin modules touch. Call before each test so no
 * test can see state left behind by an earlier one. Also drops systemConfig/counters so the
 * LR-A-#### sequence restarts, keeping auction-number assertions independent of run order.
 */
export async function clearAuctionData() {
  for (const name of TOP_LEVEL_COLLECTIONS) {
    await deleteCollectionDeep(db.collection(name));
  }
  await db.collection("systemConfig").doc("counters").delete().catch(() => {});
}

export async function isEmulatorReachable() {
  try {
    const res = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/`, {
      signal: AbortSignal.timeout(2000)
    });
    return res.ok;
  } catch {
    return false;
  }
}

export { db, Timestamp, FieldValue };
