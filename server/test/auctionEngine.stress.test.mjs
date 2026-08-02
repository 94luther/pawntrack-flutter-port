import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { db, FieldValue, Timestamp } from "../lib/firebaseAdmin.mjs";
import { createAuction, publishAuction } from "../lib/auctionAdmin.mjs";
import { placeBid, closeAuction, sweepExpiredAuctions, minimumValidBid } from "../lib/auctionEngine.mjs";
import { clearAuctionData } from "./helpers/firestore.mjs";

const ACTOR = { source: "customer_website" };

async function makeAuction(overrides = {}) {
  const now = Date.now();
  const auction = await createAuction(
    {
      title: "Stress Test Item",
      branch: "Gaborone Main",
      startingPrice: 1000,
      minIncrement: 100,
      openAt: new Date(now - 60_000).toISOString(),
      closeAt: new Date(now + 3600_000).toISOString(),
      antiSniping: { enabled: false },
      ...overrides
    },
    { source: "administrator", uid: "stress-test" }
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

beforeEach(clearAuctionData);

// ---------------------------------------------------------------------------------------------
// Stress
// ---------------------------------------------------------------------------------------------

test("stress: 25 concurrent bidders on one lot, strictly increasing amounts, never a corrupted state", async () => {
  const auctionId = await makeAuction();
  const customers = await Promise.all(Array.from({ length: 25 }, () => makeCustomer()));

  const results = await Promise.all(
    customers.map((customerId, i) =>
      placeBid({
        auctionId,
        customerId,
        amount: 1000 + (i + 1) * 100, // 1100, 1200, ..., 3600 — every one individually clears startingPrice
        source: "website",
        idempotencyKey: `stress25-${i}`,
        actor: ACTOR
      })
    )
  );

  const accepted = results.filter((r) => r.ok);
  const rejected = results.filter((r) => !r.ok);
  // Every bid individually clears the *original* minimum, but as the price climbs under
  // contention some retries will land below the *then-current* minimum and correctly get
  // rejected — same principle as the two-bidder race test, just at higher concurrency. What
  // must never happen: a corrupted count, or a final currentBid that doesn't match a real
  // accepted bid.
  assert.ok(accepted.length >= 1, "at least one concurrent bid must win");
  assert.equal(accepted.length + rejected.length, 25);

  const snap = await db.collection("auctions").doc(auctionId).get();
  const auction = snap.data();
  assert.equal(auction.bidCount, accepted.length);

  const acceptedBidsSnap = await db.collection("auctionBids").where("auctionId", "==", auctionId).where("status", "==", "accepted").get();
  assert.equal(acceptedBidsSnap.size, accepted.length);
  const maxAcceptedAmount = Math.max(...acceptedBidsSnap.docs.map((d) => d.data().amount));
  assert.equal(auction.currentBid, maxAcceptedAmount, "currentBid must equal the highest genuinely-accepted bid");

  const uniqueCustomersWhoWon = new Set(acceptedBidsSnap.docs.map((d) => d.data().customerId));
  assert.equal(uniqueCustomersWhoWon.size, accepted.length, "no duplicate winners — each accepted bid is a distinct customer here");
});

test("stress: the same idempotency key fired 10x concurrently creates exactly one bid", async () => {
  const auctionId = await makeAuction();
  const customerId = await makeCustomer();
  const key = "storm-key";

  const results = await Promise.all(
    Array.from({ length: 10 }, () => placeBid({ auctionId, customerId, amount: 1500, source: "whatsapp", idempotencyKey: key, actor: ACTOR }))
  );

  assert.ok(results.every((r) => r.ok === true), "every replay of an accepted idempotency key must report success");
  const bidIds = new Set(results.map((r) => r.bid.id));
  assert.equal(bidIds.size, 1, "all 10 concurrent calls with the same key must resolve to the exact same bid");

  const bidsSnap = await db.collection("auctionBids").where("auctionId", "==", auctionId).get();
  assert.equal(bidsSnap.size, 1, "only one bid document should ever exist for this key, however many times it's replayed");
});

test("stress: rate limiting kicks in under a burst from one customer", async () => {
  const auctionId = await makeAuction({ minIncrement: 1 }); // allow every bid to individually clear the rising minimum
  const customerId = await makeCustomer();

  const results = [];
  for (let i = 0; i < 25; i++) {
    // Sequential (not Promise.all) so amounts are guaranteed increasing relative to whatever
    // committed before — isolates the rate limiter as the thing under test, not bid ordering.
    results.push(await placeBid({ auctionId, customerId, amount: 1000 + i * 50, source: "website", idempotencyKey: `burst-${i}`, actor: ACTOR }));
  }

  const rateLimited = results.filter((r) => !r.ok && r.reason === "rate_limited");
  assert.ok(rateLimited.length > 0, "a 25-bid burst from one customer must trip the rate limiter (cap is 20/min)");
});

// ---------------------------------------------------------------------------------------------
// Edge cases
// ---------------------------------------------------------------------------------------------

test("edge: a bid exactly equal to the minimum valid bid is accepted, not rejected", async () => {
  const auctionId = await makeAuction({ startingPrice: 1000, minIncrement: 100 });
  const customerId = await makeCustomer();

  const first = await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "edge-min-1", actor: ACTOR });
  assert.equal(first.ok, true, "a first bid exactly at startingPrice must be accepted");

  const second = await placeBid({ auctionId, customerId: await makeCustomer(), amount: 1100, source: "website", idempotencyKey: "edge-min-2", actor: ACTOR });
  assert.equal(second.ok, true, "a bid exactly at currentBid + minIncrement must be accepted");
});

test("edge: a bid one Pula below the minimum is rejected", async () => {
  const auctionId = await makeAuction({ startingPrice: 1000, minIncrement: 100 });
  const customerId = await makeCustomer();
  await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "edge-below-1", actor: ACTOR });

  const result = await placeBid({ auctionId, customerId: await makeCustomer(), amount: 1099, source: "website", idempotencyKey: "edge-below-2", actor: ACTOR });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "below_minimum");
  assert.equal(result.minimumValidBid, 1100);
});

test("edge: bidding on a nonexistent auction is rejected cleanly, not thrown", async () => {
  const customerId = await makeCustomer();
  const result = await placeBid({ auctionId: "does-not-exist", customerId, amount: 1000, source: "website", idempotencyKey: "edge-noauction", actor: ACTOR });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "auction_not_found");
});

test("edge: bidding with a nonexistent customerId is rejected cleanly, not thrown", async () => {
  const auctionId = await makeAuction();
  const result = await placeBid({ auctionId, customerId: "ghost-customer", amount: 1000, source: "website", idempotencyKey: "edge-noCust", actor: ACTOR });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "customer_ineligible");
});

test("edge: closeAuction is idempotent — closing an already-closed auction is a clean no-op", async () => {
  const auctionId = await makeAuction({ closeAt: new Date(Date.now() + 500).toISOString() });
  await new Promise((r) => setTimeout(r, 700));
  const first = await closeAuction(auctionId);
  assert.equal(first.ok, true);
  const second = await closeAuction(auctionId);
  assert.equal(second.ok, false);
  assert.equal(second.reason, "already_closed");
});

test("edge: sweepExpiredAuctions with nothing due returns an empty array without error", async () => {
  await makeAuction(); // closes an hour from now, not due
  const results = await sweepExpiredAuctions();
  assert.deepEqual(results, []);
});

test("edge: reserve exactly met at the reserve price counts as met", async () => {
  const auctionId = await makeAuction({ reserveEnabled: true, reservePrice: 1000, closeAt: new Date(Date.now() + 500).toISOString() });
  const customerId = await makeCustomer();
  const bid = await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "edge-reserve-exact", actor: ACTOR });
  assert.equal(bid.ok, true);

  await new Promise((r) => setTimeout(r, 700));
  const result = await closeAuction(auctionId);
  assert.equal(result.outcome, "sold", "a bid exactly at the reserve price must count as meeting it");
});

test("edge: an auction with zero bids closes as 'closed' with no winner, not reserve_not_met", async () => {
  const auctionId = await makeAuction({ reserveEnabled: true, reservePrice: 5000, closeAt: new Date(Date.now() + 500).toISOString() });
  await new Promise((r) => setTimeout(r, 700));
  const result = await closeAuction(auctionId);
  assert.equal(result.outcome, "no_bids");
});

test("edge: enhanced verification tier blocks an unverified customer, then allows once verified", async () => {
  const auctionId = await makeAuction({ verification: { requiredTier: "enhanced", depositRequired: false } });
  const customerId = await makeCustomer({ verificationStatus: "unverified" });

  const blocked = await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "edge-verify-1", actor: ACTOR });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, "verification_required");

  await db.collection("customers").doc(customerId).update({ verificationStatus: "enhanced" });
  const allowed = await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "edge-verify-2", actor: ACTOR });
  assert.equal(allowed.ok, true);
});

test("edge: a required deposit blocks bidding until a paid deposit record exists", async () => {
  const auctionId = await makeAuction({ verification: { requiredTier: "none", depositRequired: true } });
  const customerId = await makeCustomer();

  const blocked = await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "edge-deposit-1", actor: ACTOR });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, "deposit_required");

  await db.collection("deposits").add({ auctionId, customerId, type: "fixed", amount: 200, status: "paid", createdAt: FieldValue.serverTimestamp() });
  const allowed = await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "edge-deposit-2", actor: ACTOR });
  assert.equal(allowed.ok, true);
});

test("edge: anti-sniping extension stops once the cumulative cap is reached", async () => {
  const auctionId = await makeAuction({
    closeAt: new Date(Date.now() + 30_000).toISOString(),
    antiSniping: { enabled: true, triggerWindowSeconds: 3600, extensionSeconds: 60, maxCumulativeExtensionSeconds: 90, notifyOnExtension: true }
  });
  const customerId = await makeCustomer();

  const first = await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "edge-cap-1", actor: ACTOR });
  assert.equal(first.extended, true); // +60s, cumulative 60 <= cap 90

  const second = await placeBid({ auctionId, customerId: await makeCustomer(), amount: 1100, source: "website", idempotencyKey: "edge-cap-2", actor: ACTOR });
  // Second extension would take cumulative to 120s, over the 90s cap — must clip, not exceed it.
  const snap = await db.collection("auctions").doc(auctionId).get();
  const auction = snap.data();
  const originalCloseMs = new Date(Date.now()).getTime(); // not exact, just bounding the assertion below
  assert.ok(second.ok);
  assert.ok(
    auction.closeAt.toMillis() <= originalCloseMs + 30_000 + 90_000 + 5000,
    "cumulative extension must never exceed the configured cap, even across multiple qualifying bids"
  );
});

test("edge: minimumValidBid is startingPrice before any bids and currentBid+minIncrement after", async () => {
  const auction = { bidCount: 0, currentBid: 0, startingPrice: 750, minIncrement: 50 };
  assert.equal(minimumValidBid(auction), 750);
  auction.bidCount = 1;
  auction.currentBid = 750;
  assert.equal(minimumValidBid(auction), 800);
});

test("edge: a cancelled auction cannot be bid on", async () => {
  const auctionId = await makeAuction();
  await db.collection("auctions").doc(auctionId).update({ status: "cancelled" });
  const customerId = await makeCustomer();
  const result = await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "edge-cancelled", actor: ACTOR });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "auction_not_open");
});

test("edge: a bid before openAt is rejected as not started", async () => {
  const auctionId = await makeAuction({ openAt: new Date(Date.now() + 3600_000).toISOString(), closeAt: new Date(Date.now() + 7200_000).toISOString() });
  await db.collection("auctions").doc(auctionId).update({ status: "scheduled" });
  const customerId = await makeCustomer();
  const result = await placeBid({ auctionId, customerId, amount: 1000, source: "website", idempotencyKey: "edge-notstarted", actor: ACTOR });
  assert.equal(result.ok, false);
  // scheduled isn't in OPEN_STATUSES either, so this correctly fails fast on the status check
  // rather than reaching the openAt check — both are valid "can't bid yet" outcomes.
  assert.ok(["auction_not_open", "auction_not_started"].includes(result.reason));
});
