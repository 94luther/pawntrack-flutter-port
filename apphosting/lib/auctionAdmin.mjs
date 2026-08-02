import { db, FieldValue, Timestamp } from "./firebaseAdmin.mjs";

// Non-bidding auction management: create/update/publish/pause/cancel. These are staff-only,
// low-concurrency operations (one admin edits one lot at a time), so unlike auctionEngine.mjs
// they don't need transactional bid-race protection — but every write still goes to auditLog
// with the staff actor, and immutable bid history is never touched from here.

const DEFAULT_ANTI_SNIPING = {
  enabled: true,
  triggerWindowSeconds: 120,
  extensionSeconds: 120,
  maxCumulativeExtensionSeconds: 1800,
  notifyOnExtension: true,
  cumulativeExtensionSeconds: 0
};

const DEFAULT_VERIFICATION = {
  requiredTier: "none",
  depositRequired: false,
  depositType: "none",
  depositAmount: null,
  depositPercentage: null
};

async function nextAuctionNumber() {
  const counterRef = db.collection("systemConfig").doc("counters");
  return db.runTransaction(async (txn) => {
    const snap = await txn.get(counterRef);
    const next = (snap.exists ? snap.data().auctionSequence || 0 : 0) + 1;
    txn.set(counterRef, { auctionSequence: next, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return `LR-A-${String(next).padStart(4, "0")}`;
  });
}

function validateCreateInput(input) {
  if (!input.title || !String(input.title).trim()) throw new Error("A title is required.");
  if (!input.branch) throw new Error("A branch is required.");
  const startingPrice = Number(input.startingPrice);
  if (!Number.isFinite(startingPrice) || startingPrice <= 0) throw new Error("startingPrice must be a positive number.");
  if (input.reserveEnabled) {
    const reservePrice = Number(input.reservePrice);
    if (!Number.isFinite(reservePrice) || reservePrice <= 0) throw new Error("reservePrice must be a positive number when reserveEnabled is true.");
  }
  const openAtDate = input.openAt ? new Date(input.openAt) : new Date();
  if (Number.isNaN(openAtDate.getTime())) throw new Error("openAt is not a valid date.");
  const closeAtDate = new Date(input.closeAt);
  if (Number.isNaN(closeAtDate.getTime())) throw new Error("closeAt is required and must be a valid date.");
  if (closeAtDate.getTime() <= openAtDate.getTime()) throw new Error("closeAt must be after openAt.");
  return { openAtDate, closeAtDate };
}

export async function createAuction(input, actor) {
  const { openAtDate, closeAtDate } = validateCreateInput(input);
  const auctionNumber = await nextAuctionNumber();
  const now = Timestamp.now();
  const openAt = Timestamp.fromDate(openAtDate);
  const closeAt = Timestamp.fromDate(closeAtDate);

  const ref = db.collection("auctions").doc();
  const record = {
    auctionNumber,
    title: input.title,
    description: input.description || "",
    conditionSummary: input.conditionSummary || "",
    category: input.category || "general",
    branch: input.branch,
    images: input.images || [],
    videoUrl: input.videoUrl || null,
    linkedLoanId: input.linkedLoanId || null,
    linkedItemId: input.linkedItemId || null,
    startingPrice: Math.round(Number(input.startingPrice)),
    reserveEnabled: !!input.reserveEnabled,
    reservePrice: input.reserveEnabled ? Math.round(Number(input.reservePrice)) : null,
    minIncrement: Math.round(Number(input.minIncrement)) || 50,
    currentBid: 0,
    currentBidderId: null,
    lastAcceptedBidId: null,
    bidCount: 0,
    uniqueBidderCount: 0,
    openAt,
    closeAt,
    originalCloseAt: closeAt,
    closedAt: null,
    status: "draft",
    antiSniping: { ...DEFAULT_ANTI_SNIPING, ...(input.antiSniping || {}) },
    verification: { ...DEFAULT_VERIFICATION, ...(input.verification || {}) },
    winnerCustomerId: null,
    winningBidId: null,
    paymentDeadline: null,
    createdBy: actor,
    publishedAt: null,
    cancelledReason: null,
    demo: !!input.demo,
    createdAt: now,
    updatedAt: now
  };
  await ref.set(record);
  await db.collection("auditLog").add({
    entityType: "auction",
    entityId: ref.id,
    action: "auction_created",
    before: null,
    after: { auctionNumber, title: record.title, status: "draft" },
    actor,
    createdAt: FieldValue.serverTimestamp()
  });
  return { id: ref.id, ...record };
}

const EDITABLE_FIELDS = [
  "title", "description", "conditionSummary", "category", "branch", "images", "videoUrl",
  "startingPrice", "reserveEnabled", "reservePrice", "minIncrement", "antiSniping", "verification"
];

export async function updateAuctionDraft(auctionId, patch, actor) {
  const ref = db.collection("auctions").doc(auctionId);
  const snap = await ref.get();
  if (!snap.exists) throw new Error("Auction not found.");
  const auction = snap.data();
  if (auction.status !== "draft") {
    throw new Error("Only draft auctions can be freely edited. Use the dedicated actions (pause/extend/cancel) for live auctions.");
  }
  const update = {};
  for (const key of EDITABLE_FIELDS) {
    if (key in patch) update[key] = patch[key];
  }
  update.updatedAt = FieldValue.serverTimestamp();
  await ref.update(update);
  await db.collection("auditLog").add({
    entityType: "auction",
    entityId: auctionId,
    action: "auction_updated",
    before: auction,
    after: { ...auction, ...update },
    actor,
    createdAt: FieldValue.serverTimestamp()
  });
  return { id: auctionId, ...auction, ...update };
}

export async function publishAuction(auctionId, actor) {
  const ref = db.collection("auctions").doc(auctionId);
  const snap = await ref.get();
  if (!snap.exists) throw new Error("Auction not found.");
  const auction = snap.data();
  if (auction.status !== "draft" && auction.status !== "scheduled") {
    throw new Error(`Cannot publish an auction in status "${auction.status}".`);
  }
  const now = Timestamp.now();
  const status = auction.openAt.toMillis() > now.toMillis() ? "scheduled" : "live";
  await ref.update({ status, publishedAt: now, updatedAt: now });
  await db.collection("auctionsPublic").doc(auctionId).set(
    {
      auctionNumber: auction.auctionNumber,
      title: auction.title,
      description: auction.description,
      conditionSummary: auction.conditionSummary,
      category: auction.category,
      branch: auction.branch,
      images: auction.images,
      videoUrl: auction.videoUrl,
      startingPrice: auction.startingPrice,
      currentBid: auction.currentBid,
      minIncrement: auction.minIncrement,
      minimumNextBid: auction.startingPrice,
      bidCount: 0,
      uniqueBidderCount: 0,
      openAt: auction.openAt,
      closeAt: auction.closeAt,
      originalCloseAt: auction.originalCloseAt,
      status,
      reserveEnabled: auction.reserveEnabled,
      reserveMet: !auction.reserveEnabled,
      antiSnipingEnabled: !!auction.antiSniping?.enabled,
      demo: !!auction.demo,
      updatedAt: now
    },
    { merge: true }
  );
  await db.collection("auditLog").add({
    entityType: "auction",
    entityId: auctionId,
    action: "auction_published",
    before: { status: auction.status },
    after: { status },
    actor,
    createdAt: FieldValue.serverTimestamp()
  });
  return { id: auctionId, status };
}

export async function pauseAuction(auctionId, actor, { reason } = {}) {
  const ref = db.collection("auctions").doc(auctionId);
  const snap = await ref.get();
  if (!snap.exists) throw new Error("Auction not found.");
  const auction = snap.data();
  if (!["live", "extended"].includes(auction.status)) {
    throw new Error(`Cannot pause an auction in status "${auction.status}".`);
  }
  await ref.update({ status: "paused", pausedReason: reason || null, updatedAt: FieldValue.serverTimestamp() });
  await db.collection("auctionsPublic").doc(auctionId).set({ status: "paused" }, { merge: true });
  await db.collection("auditLog").add({
    entityType: "auction",
    entityId: auctionId,
    action: "auction_paused",
    before: { status: auction.status },
    after: { status: "paused", reason },
    actor,
    createdAt: FieldValue.serverTimestamp()
  });
  return { id: auctionId, status: "paused" };
}

export async function resumeAuction(auctionId, actor) {
  const ref = db.collection("auctions").doc(auctionId);
  const snap = await ref.get();
  if (!snap.exists) throw new Error("Auction not found.");
  const auction = snap.data();
  if (auction.status !== "paused") throw new Error("Only a paused auction can be resumed.");
  const status = auction.bidCount > 0 ? "extended" : "live";
  await ref.update({ status, updatedAt: FieldValue.serverTimestamp() });
  await db.collection("auctionsPublic").doc(auctionId).set({ status }, { merge: true });
  await db.collection("auditLog").add({
    entityType: "auction",
    entityId: auctionId,
    action: "auction_resumed",
    before: { status: "paused" },
    after: { status },
    actor,
    createdAt: FieldValue.serverTimestamp()
  });
  return { id: auctionId, status };
}

export async function cancelAuction(auctionId, actor, { reason }) {
  if (!reason) throw new Error("A cancellation reason is required.");
  const ref = db.collection("auctions").doc(auctionId);
  const snap = await ref.get();
  if (!snap.exists) throw new Error("Auction not found.");
  const auction = snap.data();
  if (["closed", "sold", "cancelled"].includes(auction.status)) {
    throw new Error(`Cannot cancel an auction in status "${auction.status}".`);
  }
  await ref.update({ status: "cancelled", cancelledReason: reason, updatedAt: FieldValue.serverTimestamp() });
  await db.collection("auctionsPublic").doc(auctionId).set({ status: "cancelled" }, { merge: true });
  await db.collection("auditLog").add({
    entityType: "auction",
    entityId: auctionId,
    action: "auction_cancelled",
    before: { status: auction.status },
    after: { status: "cancelled", reason },
    actor,
    createdAt: FieldValue.serverTimestamp()
  });
  return { id: auctionId, status: "cancelled" };
}

/** Manual extension by an admin (distinct from automatic anti-sniping extension). */
export async function extendAuctionManually(auctionId, additionalSeconds, actor) {
  const ref = db.collection("auctions").doc(auctionId);
  const snap = await ref.get();
  if (!snap.exists) throw new Error("Auction not found.");
  const auction = snap.data();
  if (!["live", "extended"].includes(auction.status)) {
    throw new Error(`Cannot extend an auction in status "${auction.status}".`);
  }
  const now = Timestamp.now();
  const newCloseAt = Timestamp.fromMillis(auction.closeAt.toMillis() + additionalSeconds * 1000);
  await ref.update({ closeAt: newCloseAt, status: "extended", updatedAt: now });
  await db.collection("auctionsPublic").doc(auctionId).set({ closeAt: newCloseAt, status: "extended" }, { merge: true });
  await db.collection("auctionExtensions").add({
    auctionId,
    previousCloseAt: auction.closeAt,
    newCloseAt,
    triggeringBidId: null,
    extensionSeconds: additionalSeconds,
    manual: true,
    createdAt: now
  });
  await db.collection("auditLog").add({
    entityType: "auction",
    entityId: auctionId,
    action: "auction_extended_manually",
    before: { closeAt: auction.closeAt },
    after: { closeAt: newCloseAt },
    actor,
    createdAt: FieldValue.serverTimestamp()
  });
  return { id: auctionId, closeAt: newCloseAt };
}
