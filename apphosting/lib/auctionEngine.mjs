import { db, FieldValue, Timestamp } from "./firebaseAdmin.mjs";
import { maskPhone } from "./customers.mjs";

// ---------------------------------------------------------------------------------------------
// THE authoritative bid engine. This is the only code path in the whole system allowed to
// change `auctions.currentBid`, `auctions.closeAt`, or create an `auctionBids` record. The
// website calls it through /api/auctions/:id/bid, WhatsApp (Amy) calls it through the same
// function after deterministic validation, and nothing else — not the browser, not the WhatsApp
// bot's language model, not n8n (which isn't in this stack at all) — is ever trusted to decide
// whether a bid wins.
//
// Every accepted or rejected bid is recorded (see requirement: "bid attempts", not just wins).
// Every write in this file happens inside a single Firestore transaction per auction, which is
// what makes concurrent bids on the same lot resolve deterministically instead of racing.
// ---------------------------------------------------------------------------------------------

const OPEN_STATUSES = ["live", "extended"];
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_ATTEMPTS = 20;

export const REJECT_REASONS = {
  NOT_FOUND: "auction_not_found",
  NOT_OPEN: "auction_not_open",
  CLOSED: "auction_closed",
  NOT_STARTED: "auction_not_started",
  BELOW_MINIMUM: "below_minimum",
  INVALID_AMOUNT: "invalid_amount",
  CUSTOMER_SUSPENDED: "customer_suspended",
  CUSTOMER_INELIGIBLE: "customer_ineligible",
  VERIFICATION_REQUIRED: "verification_required",
  DEPOSIT_REQUIRED: "deposit_required",
  RATE_LIMITED: "rate_limited",
  DUPLICATE: "duplicate_request"
};

function toTimestamp(value) {
  if (value instanceof Timestamp) return value;
  if (value && typeof value.toDate === "function") return Timestamp.fromDate(value.toDate());
  return null;
}

function minimumValidBid(auction) {
  return auction.bidCount > 0 ? auction.currentBid + auction.minIncrement : auction.startingPrice;
}

/**
 * Computes the new close time given a valid bid landing inside the anti-sniping window.
 * Per spec: extends by `extensionSeconds` FROM THE BID'S OWN TIMESTAMP (not from the old
 * close time), capped at the auction's configured maximum cumulative extension.
 */
function computeExtension(auction, nowMs) {
  const antiSniping = auction.antiSniping || {};
  if (!antiSniping.enabled) return null;

  const closeAtMs = auction.closeAt.toMillis();
  const triggerWindowMs = (antiSniping.triggerWindowSeconds || 0) * 1000;
  if (closeAtMs - nowMs > triggerWindowMs) return null;

  const extensionMs = (antiSniping.extensionSeconds || 0) * 1000;
  let newCloseAtMs = nowMs + extensionMs;

  if (antiSniping.maxCumulativeExtensionSeconds != null) {
    const originalCloseAtMs = (auction.originalCloseAt || auction.closeAt).toMillis();
    const cap = originalCloseAtMs + antiSniping.maxCumulativeExtensionSeconds * 1000;
    if (newCloseAtMs > cap) {
      if (closeAtMs >= cap) return null; // already at/over the cap, no further extension possible
      newCloseAtMs = cap;
    }
  }

  if (newCloseAtMs <= closeAtMs) return null;
  return { newCloseAtMs, extensionAppliedSeconds: Math.round((newCloseAtMs - closeAtMs) / 1000) };
}

async function writeAuditLog(txn, { entityType, entityId, action, before, after, actor }) {
  const ref = db.collection("auditLog").doc();
  txn.set(ref, {
    entityType,
    entityId,
    action,
    before: before ?? null,
    after: after ?? null,
    actor,
    createdAt: FieldValue.serverTimestamp()
  });
}

function publicAuctionProjection(auction) {
  return {
    auctionNumber: auction.auctionNumber,
    title: auction.title,
    description: auction.description,
    conditionSummary: auction.conditionSummary,
    category: auction.category,
    branch: auction.branch,
    images: auction.images || [],
    videoUrl: auction.videoUrl || null,
    startingPrice: auction.startingPrice,
    currentBid: auction.currentBid,
    minIncrement: auction.minIncrement,
    minimumNextBid: minimumValidBid(auction),
    bidCount: auction.bidCount,
    uniqueBidderCount: auction.uniqueBidderCount,
    openAt: auction.openAt,
    closeAt: auction.closeAt,
    originalCloseAt: auction.originalCloseAt,
    status: auction.status,
    reserveEnabled: !!auction.reserveEnabled,
    reserveMet: auction.reserveEnabled ? auction.currentBid >= (auction.reservePrice || Infinity) : true,
    antiSnipingEnabled: !!(auction.antiSniping && auction.antiSniping.enabled),
    demo: !!auction.demo,
    updatedAt: FieldValue.serverTimestamp()
  };
}

/**
 * Places a bid. Idempotent on `idempotencyKey` — replaying the same key (WhatsApp webhook
 * redelivery, a website retry after a dropped connection) always returns the original outcome
 * and never creates a second bid.
 *
 * @returns {{ok:boolean, reason?:string, message?:string, minimumValidBid?:number, bid?:object, auction?:object, previousBidderCustomerId?:string|null}}
 */
export async function placeBid({ auctionId, customerId, amount, source, idempotencyKey, actor }) {
  if (!auctionId || !customerId || !idempotencyKey) {
    throw new Error("placeBid requires auctionId, customerId and idempotencyKey.");
  }
  if (!["website", "whatsapp", "admin_manual"].includes(source)) {
    throw new Error(`Unknown bid source: ${source}`);
  }

  const numericAmount = Math.round(Number(amount));
  const auctionRef = db.collection("auctions").doc(auctionId);
  const idemRef = db.collection("idempotencyKeys").doc(idempotencyKey);
  const rateLimitRef = db.collection("rateLimitCounters").doc(`bid_${customerId}`);
  const customerRef = db.collection("customers").doc(customerId);
  const bidderIndexRef = auctionRef.collection("bidderIndex").doc(customerId);

  const result = await db.runTransaction(async (txn) => {
    // Firestore transactions require every read to happen before any write in the same
    // transaction — reading bidderIndex here unconditionally (even though it's only used on
    // the accept path) is what keeps that true; the alternative of reading it further down,
    // after the rate-limit counter write below, throws at runtime on every single bid.
    const [idemSnap, auctionSnap, customerSnap, rateLimitSnap, bidderIndexSnap] = await Promise.all([
      txn.get(idemRef),
      txn.get(auctionRef),
      txn.get(customerRef),
      txn.get(rateLimitRef),
      txn.get(bidderIndexRef)
    ]);

    if (idemSnap.exists) {
      return { ok: idemSnap.data().outcome === "accepted", replayed: true, ...idemSnap.data().response };
    }

    const now = Timestamp.now();
    const nowMs = now.toMillis();

    // Also a read, also has to happen before any write — deposit requirement is only known
    // once the auction doc is in hand, so this is the last read, still ahead of every write.
    let depositSnap = null;
    if (auctionSnap.exists && auctionSnap.data().verification?.depositRequired) {
      depositSnap = await txn.get(
        db.collection("deposits").where("auctionId", "==", auctionId).where("customerId", "==", customerId).where("status", "==", "paid").limit(1)
      );
    }

    const reject = (reason, message, extra = {}) => {
      const response = { ok: false, reason, message, ...extra };
      txn.set(idemRef, {
        key: idempotencyKey,
        auctionId,
        bidId: null,
        outcome: "rejected",
        response,
        createdAt: FieldValue.serverTimestamp()
      });
      if (auctionSnap.exists) {
        const rejectedBidRef = db.collection("auctionBids").doc();
        txn.set(rejectedBidRef, {
          auctionId,
          auctionNumber: auctionSnap.data().auctionNumber,
          customerId,
          bidderDisplayId: null,
          amount: Number.isFinite(numericAmount) ? numericAmount : null,
          status: "rejected",
          rejectReason: reason,
          source,
          idempotencyKey,
          serverTimestamp: now,
          clientSubmittedAt: null,
          resultingCurrentBid: auctionSnap.exists ? auctionSnap.data().currentBid : null,
          triggeredExtension: false
        });
      }
      return response;
    };

    // --- Rate limiting -------------------------------------------------------------------
    const rl = rateLimitSnap.exists ? rateLimitSnap.data() : null;
    const windowStillOpen = rl && nowMs - rl.windowStart.toMillis() < RATE_LIMIT_WINDOW_MS;
    const nextCount = windowStillOpen ? rl.count + 1 : 1;
    txn.set(rateLimitRef, {
      windowStart: windowStillOpen ? rl.windowStart : now,
      count: nextCount,
      updatedAt: now
    });
    if (nextCount > RATE_LIMIT_MAX_ATTEMPTS) {
      return reject(REJECT_REASONS.RATE_LIMITED, "Too many bid attempts in a short time. Please wait a minute and try again.");
    }

    // --- Auction existence / timing -------------------------------------------------------
    if (!auctionSnap.exists) {
      return reject(REJECT_REASONS.NOT_FOUND, "That auction could not be found.");
    }
    const auction = auctionSnap.data();

    if (toTimestamp(auction.openAt) && nowMs < auction.openAt.toMillis()) {
      return reject(REJECT_REASONS.NOT_STARTED, "This auction has not opened yet.");
    }
    if (!OPEN_STATUSES.includes(auction.status)) {
      return reject(REJECT_REASONS.NOT_OPEN, "This auction is not currently accepting bids.");
    }
    if (nowMs >= auction.closeAt.toMillis()) {
      return reject(REJECT_REASONS.CLOSED, "This auction has closed.");
    }

    // --- Customer eligibility --------------------------------------------------------------
    if (!customerSnap.exists) {
      return reject(REJECT_REASONS.CUSTOMER_INELIGIBLE, "Customer record not found.");
    }
    const customer = customerSnap.data();
    if (customer.accountStatus !== "active") {
      return reject(REJECT_REASONS.CUSTOMER_SUSPENDED, "This account is not currently able to bid. Contact the branch for help.");
    }
    if (customer.auctionEligibility !== "eligible") {
      return reject(REJECT_REASONS.CUSTOMER_INELIGIBLE, "This account is not eligible to bid on auctions yet.");
    }

    const verification = auction.verification || { requiredTier: "none", depositRequired: false };
    const tierRank = { unverified: 0, basic: 1, enhanced: 2 };
    const requiredRank = tierRank[verification.requiredTier] ?? 0;
    if ((tierRank[customer.verificationStatus] ?? 0) < requiredRank) {
      return reject(
        REJECT_REASONS.VERIFICATION_REQUIRED,
        `This auction requires ${verification.requiredTier} verification before bidding. Visit a branch to verify.`
      );
    }
    if (verification.depositRequired && (!depositSnap || depositSnap.empty)) {
      return reject(REJECT_REASONS.DEPOSIT_REQUIRED, "A deposit is required before bidding on this auction.");
    }

    // --- Amount validation -------------------------------------------------------------------
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      return reject(REJECT_REASONS.INVALID_AMOUNT, "Enter a valid bid amount.");
    }
    const minValid = minimumValidBid(auction);
    if (numericAmount < minValid) {
      return reject(
        REJECT_REASONS.BELOW_MINIMUM,
        `Your bid was not accepted because the current highest bid is P${auction.currentBid.toLocaleString()}. The minimum next bid is P${minValid.toLocaleString()}.`,
        { minimumValidBid: minValid, currentBid: auction.currentBid }
      );
    }

    // --- Accept the bid ------------------------------------------------------------------
    const isNewBidder = !bidderIndexSnap.exists;

    const extension = computeExtension(auction, nowMs);
    const newCloseAt = extension ? Timestamp.fromMillis(extension.newCloseAtMs) : auction.closeAt;
    const newStatus = extension ? "extended" : auction.status;

    const bidRef = db.collection("auctionBids").doc();
    // Stable per bidder, per auction: a returning bidder reuses the number assigned on their
    // first bid (read from bidderIndex above), not "however many unique bidders exist right now"
    // — otherwise the same person's masked identity would appear to change between bids.
    const bidderDisplayId = isNewBidder
      ? `Bidder #${(auction.uniqueBidderCount || 0) + 1}`
      : bidderIndexSnap.data().bidderDisplayId;

    const bidRecord = {
      auctionId,
      auctionNumber: auction.auctionNumber,
      customerId,
      bidderDisplayId,
      amount: numericAmount,
      status: "accepted",
      rejectReason: null,
      source,
      idempotencyKey,
      serverTimestamp: now,
      clientSubmittedAt: null,
      resultingCurrentBid: numericAmount,
      triggeredExtension: !!extension
    };
    txn.set(bidRef, bidRecord);

    if (isNewBidder) {
      txn.set(bidderIndexRef, { customerId, bidderDisplayId, firstBidAt: now });
    }

    const updatedAuctionFields = {
      currentBid: numericAmount,
      currentBidderId: customerId,
      lastAcceptedBidId: bidRef.id,
      bidCount: FieldValue.increment(1),
      uniqueBidderCount: FieldValue.increment(isNewBidder ? 1 : 0),
      closeAt: newCloseAt,
      status: newStatus,
      updatedAt: now
    };
    if (extension) {
      updatedAuctionFields["antiSniping.cumulativeExtensionSeconds"] = FieldValue.increment(extension.extensionAppliedSeconds);
    }
    txn.update(auctionRef, updatedAuctionFields);

    const updatedAuctionForProjection = {
      ...auction,
      ...updatedAuctionFields,
      bidCount: (auction.bidCount || 0) + 1,
      uniqueBidderCount: (auction.uniqueBidderCount || 0) + (isNewBidder ? 1 : 0),
      closeAt: newCloseAt,
      status: newStatus
    };
    txn.set(db.collection("auctionsPublic").doc(auctionId), publicAuctionProjection(updatedAuctionForProjection), { merge: true });
    txn.set(db.collection("auctionsPublic").doc(auctionId).collection("publicBids").doc(bidRef.id), {
      bidderDisplayId,
      amount: numericAmount,
      serverTimestamp: now
    });

    if (extension) {
      txn.set(db.collection("auctionExtensions").doc(), {
        auctionId,
        previousCloseAt: auction.closeAt,
        newCloseAt,
        triggeringBidId: bidRef.id,
        extensionSeconds: extension.extensionAppliedSeconds,
        createdAt: now
      });
    }

    const response = {
      ok: true,
      bid: { id: bidRef.id, ...bidRecord },
      minimumNextBid: numericAmount + auction.minIncrement,
      closeAt: newCloseAt,
      extended: !!extension,
      previousBidderCustomerId: auction.currentBidderId && auction.currentBidderId !== customerId ? auction.currentBidderId : null
    };
    txn.set(idemRef, {
      key: idempotencyKey,
      auctionId,
      bidId: bidRef.id,
      outcome: "accepted",
      response,
      createdAt: now
    });

    await writeAuditLog(txn, {
      entityType: "auction",
      entityId: auctionId,
      action: "bid_accepted",
      before: { currentBid: auction.currentBid, closeAt: auction.closeAt },
      after: { currentBid: numericAmount, closeAt: newCloseAt },
      actor
    });

    return response;
  });

  return result;
}

/**
 * Closes one auction if it is past its close time and still open. Safe to call repeatedly
 * (e.g. from a periodic sweep) — it is a no-op once the auction is already closed.
 */
export async function closeAuction(auctionId, { actor = { source: "automated_process", uid: null } } = {}) {
  const auctionRef = db.collection("auctions").doc(auctionId);

  return db.runTransaction(async (txn) => {
    const snap = await txn.get(auctionRef);
    if (!snap.exists) return { ok: false, reason: "not_found" };
    const auction = snap.data();

    if (!OPEN_STATUSES.includes(auction.status)) return { ok: false, reason: "already_closed", status: auction.status };
    const now = Timestamp.now();
    if (now.toMillis() < auction.closeAt.toMillis()) return { ok: false, reason: "not_yet_due" };

    const reserveMet = !auction.reserveEnabled || (auction.currentBid || 0) >= (auction.reservePrice || 0);
    let status;
    let outcome;
    let winnerRef = null;

    if (!auction.bidCount) {
      status = "closed";
      outcome = "no_bids";
    } else if (!reserveMet) {
      status = "reserve_not_met";
      outcome = "reserve_not_met";
    } else {
      status = "sold";
      outcome = "sold";
      winnerRef = db.collection("winners").doc();
      const paymentDeadline = Timestamp.fromMillis(now.toMillis() + 3 * 24 * 60 * 60 * 1000);
      txn.set(winnerRef, {
        auctionId,
        customerId: auction.currentBidderId,
        bidId: auction.lastAcceptedBidId,
        winningAmount: auction.currentBid,
        reserveMet: true,
        paymentStatus: "pending",
        collectionStatus: "pending",
        paymentDeadline,
        adminNotes: "",
        createdAt: now
      });
      txn.set(db.collection("payments").doc(), {
        winnerId: winnerRef.id,
        auctionId,
        customerId: auction.currentBidderId,
        amount: auction.currentBid,
        method: null,
        status: "pending",
        proofUrl: null,
        reference: auction.auctionNumber,
        confirmedByUid: null,
        confirmedAt: null,
        createdAt: now
      });
      txn.set(db.collection("collections").doc(), {
        winnerId: winnerRef.id,
        auctionId,
        customerId: auction.currentBidderId,
        branch: auction.branch,
        status: "pending",
        scheduledAt: null,
        collectedAt: null,
        collectedByUid: null,
        notes: "",
        createdAt: now
      });
      txn.update(db.collection("customers").doc(auction.currentBidderId), {
        winHistoryCount: FieldValue.increment(1),
        updatedAt: now
      });
    }

    txn.update(auctionRef, {
      status,
      winnerCustomerId: outcome === "sold" ? auction.currentBidderId : null,
      winningBidId: outcome === "sold" ? auction.lastAcceptedBidId : null,
      closedAt: now,
      updatedAt: now
    });
    txn.set(
      db.collection("auctionsPublic").doc(auctionId),
      publicAuctionProjection({ ...auction, status, closeAt: auction.closeAt }),
      { merge: true }
    );

    await writeAuditLog(txn, {
      entityType: "auction",
      entityId: auctionId,
      action: "auction_closed",
      before: { status: auction.status },
      after: { status, outcome },
      actor
    });

    return {
      ok: true,
      outcome,
      auctionId,
      auctionNumber: auction.auctionNumber,
      winnerCustomerId: outcome === "sold" ? auction.currentBidderId : null,
      winnerId: winnerRef ? winnerRef.id : null,
      winningAmount: outcome === "sold" ? auction.currentBid : null
    };
  });
}

/**
 * Scans for auctions that are past closeAt and still open, closing each one. Intended to be
 * called by a Cloud Scheduler job every 30-60s in production (see docs/OPERATIONS_RUNBOOK.md)
 * or a setInterval in demo mode. `placeBid` also independently refuses bids past closeAt, so a
 * delayed sweep never allows a late bid to win — it only delays winner/payment record creation
 * and notifications.
 */
export async function sweepExpiredAuctions() {
  const now = Timestamp.now();
  const candidates = await db
    .collection("auctions")
    .where("status", "in", OPEN_STATUSES)
    .where("closeAt", "<=", now)
    .get();

  const results = [];
  for (const doc of candidates.docs) {
    results.push(await closeAuction(doc.id));
  }
  return results;
}

export { minimumValidBid, maskPhone };
