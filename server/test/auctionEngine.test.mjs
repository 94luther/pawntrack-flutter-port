import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { db, FieldValue, Timestamp } from "../lib/firebaseAdmin.mjs";
import { createAuction } from "../lib/auctionAdmin.mjs";
import { placeBid, closeAuction, sweepExpiredAuctions } from "../lib/auctionEngine.mjs";

const ACTOR = { source: "administrator", uid: "test-admin" };

async function clearAll() {
  const collections = [
    "auctions", "auctionBids", "idempotencyKeys", "customers", "rateLimitCounters",
    "auctionsPublic", "winners", "payments", "collections", "auctionExtensions", "auditLog", "deposits"
  ];
  for (const name of collections) {
    const snap = await db.collection(name).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
}

async function makeAuction(overrides = {}) {
  const now = Date.now();
  const auction = await createAuction(
    {
      title: "Test Item",
      branch: "Gaborone Main",
      startingPrice: 1000,
      minIncrement: 100,
      openAt: new Date(now - 60_000).toISOString(),
      closeAt: new Date(now + 3600_000).toISOString(),
      antiSniping: { enabled: true, triggerWindowSeconds: 120, extensionSeconds: 120, maxCumulativeExtensionSeconds: 1800, notifyOnExtension: true },
      ...overrides
    },
    ACTOR
  );
  await db.collection("auctions").doc(auction.id).update({ status: "live", publishedAt: Timestamp.now() });
  return auction.id;
}

async function makeCustomer(overrides = {}) {
  const ref = db.collection("customers").doc();
  await ref.set({
    whatsappNumber: `+2677${Math.floor(1000000 + Math.random() * 8999999)}`,
    accountStatus: "active",
    auctionEligibility: "eligible",
    verificationStatus: "unverified",
    winHistoryCount: 0,
    createdAt: FieldValue.serverTimestamp(),
    ...overrides
  });
  return ref.id;
}

beforeEach(clearAll);

test("a valid bid is accepted and updates currentBid/bidCount", async () => {
  const auctionId = await makeAuction();
  const customerId = await makeCustomer();

  const result = await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "k1", actor: { source: "customer_website" } });
  assert.equal(result.ok, true);
  assert.equal(result.bid.amount, 1000);

  const snap = await db.collection("auctions").doc(auctionId).get();
  assert.equal(snap.data().currentBid, 1000);
  assert.equal(snap.data().bidCount, 1);
  assert.equal(snap.data().currentBidderId, customerId);
});

test("two simultaneous bids on the same lot resolve deterministically", async () => {
  // Deliberately equal amounts: whichever transaction commits first raises currentBid to 1200,
  // which makes the OTHER transaction's retry see a minimum of 1300 — its identical 1200 bid
  // then correctly fails as below-minimum. That is correct auction behaviour, not a bug: two
  // people racing to claim the same increment can't both win it. What must hold regardless of
  // which one wins the race is that the final state is internally consistent — never a
  // corrupted mix (e.g. bidCount=2 with only one real accepted bid, or currentBid not matching
  // any actual accepted bid record).
  const auctionId = await makeAuction();
  const c1 = await makeCustomer();
  const c2 = await makeCustomer();

  const [r1, r2] = await Promise.all([
    placeBid({ auctionId, customerId: c1, amount: 1200, source: "website", idempotencyKey: "sim1", actor: { source: "customer_website" } }),
    placeBid({ auctionId, customerId: c2, amount: 1200, source: "website", idempotencyKey: "sim2", actor: { source: "customer_website" } })
  ]);

  const acceptedCount = [r1, r2].filter((r) => r.ok).length;
  assert.equal(acceptedCount, 1, "exactly one of two identical concurrent bids should win the race");

  const winner = r1.ok ? r1 : r2;
  const snap = await db.collection("auctions").doc(auctionId).get();
  const auction = snap.data();
  assert.equal(auction.currentBid, 1200);
  assert.equal(auction.currentBid, winner.bid.amount);
  assert.equal(auction.currentBidderId, winner.bid.customerId);

  const acceptedBids = await db.collection("auctionBids").where("auctionId", "==", auctionId).where("status", "==", "accepted").get();
  const rejectedBids = await db.collection("auctionBids").where("auctionId", "==", auctionId).where("status", "==", "rejected").get();
  assert.equal(acceptedBids.size, 1);
  assert.equal(rejectedBids.size, 1);
  assert.equal(auction.bidCount, 1, "bidCount must count accepted bids only");
});

test("duplicate idempotencyKey returns the cached outcome and does not create a second bid", async () => {
  const auctionId = await makeAuction();
  const customerId = await makeCustomer();
  const key = "dup-key-1";

  const r1 = await placeBid({ auctionId, customerId, amount: 1000, source: "whatsapp", idempotencyKey: key, actor: { source: "customer_whatsapp" } });
  const r2 = await placeBid({ auctionId, customerId, amount: 1000, source: "whatsapp", idempotencyKey: key, actor: { source: "customer_whatsapp" } });

  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r1.bid.id, r2.bid.id);

  const bidsSnap = await db.collection("auctionBids").where("auctionId", "==", auctionId).get();
  assert.equal(bidsSnap.size, 1);
});

test("a bid below the minimum increment is rejected with the exact minimum", async () => {
  const auctionId = await makeAuction();
  const customerId = await makeCustomer();
  await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "a", actor: {} });

  const result = await placeBid({ auctionId, customerId: await makeCustomer(), amount: 1050, source: "website", idempotencyKey: "b", actor: {} });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "below_minimum");
  assert.equal(result.minimumValidBid, 1100);
});

test("a bid placed after closeAt is rejected", async () => {
  const auctionId = await makeAuction({ closeAt: new Date(Date.now() - 1000).toISOString(), openAt: new Date(Date.now() - 60_000).toISOString() });
  const customerId = await makeCustomer();
  const result = await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "c", actor: {} });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "auction_closed");
});

test("a bid inside the anti-sniping window extends closeAt from the bid's own timestamp", async () => {
  const closeAt = new Date(Date.now() + 60_000); // 60s out, inside a 120s trigger window
  const auctionId = await makeAuction({ openAt: new Date(Date.now() - 60_000).toISOString(), closeAt: closeAt.toISOString() });
  const customerId = await makeCustomer();

  const before = Date.now();
  const result = await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "ext1", actor: {} });
  assert.equal(result.ok, true);
  assert.equal(result.extended, true);

  const newCloseMs = result.closeAt.toMillis();
  // Extended ~120s from the bid's own timestamp, not from the original closeAt.
  assert.ok(newCloseMs >= before + 119_000 && newCloseMs <= before + 130_000, `expected ~120s from now, got ${newCloseMs - before}ms`);

  const snap = await db.collection("auctions").doc(auctionId).get();
  assert.equal(snap.data().status, "extended");
});

test("closeAuction on a lot below reserve results in reserve_not_met, no winner", async () => {
  // Anti-sniping disabled here on purpose: with it on, the bid below would push closeAt out by
  // another 120s (it's well within the default trigger window), and this test would never
  // reach a genuinely past-due auction to close.
  const auctionId = await makeAuction({
    reserveEnabled: true,
    reservePrice: 5000,
    closeAt: new Date(Date.now() + 1000).toISOString(),
    antiSniping: { enabled: false, triggerWindowSeconds: 0, extensionSeconds: 0, maxCumulativeExtensionSeconds: 0, notifyOnExtension: false }
  });
  const customerId = await makeCustomer();
  await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "r1", actor: {} });

  await new Promise((r) => setTimeout(r, 1200));
  const result = await closeAuction(auctionId);
  assert.equal(result.ok, true);
  assert.equal(result.outcome, "reserve_not_met");

  const winners = await db.collection("winners").where("auctionId", "==", auctionId).get();
  assert.equal(winners.size, 0);
});

test("closeAuction on a lot at/above reserve results in sold plus winner/payment/collection records", async () => {
  const auctionId = await makeAuction({
    reserveEnabled: true,
    reservePrice: 1000,
    closeAt: new Date(Date.now() + 1000).toISOString(),
    antiSniping: { enabled: false, triggerWindowSeconds: 0, extensionSeconds: 0, maxCumulativeExtensionSeconds: 0, notifyOnExtension: false }
  });
  const customerId = await makeCustomer();
  await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "s1", actor: {} });

  await new Promise((r) => setTimeout(r, 1200));
  const result = await closeAuction(auctionId);
  assert.equal(result.ok, true);
  assert.equal(result.outcome, "sold");
  assert.equal(result.winnerCustomerId, customerId);

  const [winners, payments, collections] = await Promise.all([
    db.collection("winners").where("auctionId", "==", auctionId).get(),
    db.collection("payments").where("auctionId", "==", auctionId).get(),
    db.collection("collections").where("auctionId", "==", auctionId).get()
  ]);
  assert.equal(winners.size, 1);
  assert.equal(payments.size, 1);
  assert.equal(collections.size, 1);
  assert.equal(payments.docs[0].data().status, "pending");
});

test("a suspended customer cannot bid", async () => {
  const auctionId = await makeAuction();
  const customerId = await makeCustomer({ accountStatus: "suspended" });
  const result = await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "susp1", actor: {} });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "customer_suspended");
});

test("sweepExpiredAuctions closes an auction that's past closeAt and still live", async () => {
  const auctionId = await makeAuction({ closeAt: new Date(Date.now() + 800).toISOString() });
  await new Promise((r) => setTimeout(r, 1000));

  const results = await sweepExpiredAuctions();
  const mine = results.find((r) => r.auctionId === auctionId);
  assert.ok(mine, "sweep should have found and closed the test auction");
  assert.equal(mine.ok, true);

  const snap = await db.collection("auctions").doc(auctionId).get();
  assert.notEqual(snap.data().status, "live");
});
