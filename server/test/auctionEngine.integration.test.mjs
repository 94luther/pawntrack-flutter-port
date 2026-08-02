import "./helpers/env.mjs";
import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { db, Timestamp, clearAuctionData, isEmulatorReachable } from "./helpers/firestore.mjs";
import { placeBid, closeAuction, sweepExpiredAuctions } from "../lib/auctionEngine.mjs";
import { createAuction, publishAuction } from "../lib/auctionAdmin.mjs";

const ACTOR = { source: "administrator", uid: "test-admin" };
const CUSTOMER_ACTOR = { source: "customer_website", uid: null };

async function makeCustomer(overrides = {}) {
  const ref = db.collection("customers").doc();
  const record = {
    whatsappNumber: `+267${Math.floor(70000000 + Math.random() * 9999999)}`,
    accountStatus: "active",
    auctionEligibility: "eligible",
    verificationStatus: "unverified",
    winHistoryCount: 0,
    createdAt: Timestamp.now(),
    ...overrides
  };
  await ref.set(record);
  return { id: ref.id, ...record };
}

// Defaults keep the auction open and unaffected by anti-sniping for a full day so tests that
// don't care about timing/extension behavior can't accidentally trip either — closeAt and
// antiSniping are the two fields the "closing soon" and "anti-sniping" tests override explicitly.
async function makeLiveAuction(overrides = {}) {
  const nowMs = Date.now();
  const input = {
    title: "Vintage Gold Bracelet",
    description: "18k gold, tested and certified.",
    conditionSummary: "Excellent",
    branch: "Gaborone Main",
    category: "jewelry",
    startingPrice: 1000,
    minIncrement: 100,
    reserveEnabled: false,
    openAt: new Date(nowMs - 60_000).toISOString(),
    closeAt: new Date(nowMs + 24 * 60 * 60 * 1000).toISOString(),
    antiSniping: { enabled: false },
    demo: true,
    ...overrides
  };
  const created = await createAuction(input, ACTOR);
  await publishAuction(created.id, ACTOR);
  const snap = await db.collection("auctions").doc(created.id).get();
  return { id: snap.id, ...snap.data() };
}

function bidParams({ auctionId, customerId, amount, keyPrefix = "web" }) {
  return {
    auctionId,
    customerId,
    amount,
    source: "website",
    idempotencyKey: `${keyPrefix}:${randomUUID()}`,
    actor: CUSTOMER_ACTOR
  };
}

const emulatorUp = await isEmulatorReachable();

describe(
  "auctionEngine + auctionAdmin (Firestore emulator integration)",
  { skip: emulatorUp ? false : `Firestore emulator not reachable at ${process.env.FIRESTORE_EMULATOR_HOST} — run "firebase emulators:start --only firestore" first` },
  () => {
    beforeEach(async () => {
      await clearAuctionData();
    });

    test("a valid bid is accepted and updates currentBid and bidCount", async () => {
      const auction = await makeLiveAuction();
      const customer = await makeCustomer();

      const result = await placeBid(bidParams({ auctionId: auction.id, customerId: customer.id, amount: 1000 }));

      assert.equal(result.ok, true);
      assert.equal(result.bid.amount, 1000);
      assert.equal(result.bid.status, "accepted");

      const snap = await db.collection("auctions").doc(auction.id).get();
      assert.equal(snap.data().currentBid, 1000);
      assert.equal(snap.data().bidCount, 1);
      assert.equal(snap.data().currentBidderId, customer.id);
      assert.equal(snap.data().uniqueBidderCount, 1);
    });

    test("two simultaneous bids on the same auction resolve deterministically", async () => {
      const auction = await makeLiveAuction({ startingPrice: 1000, minIncrement: 100 });
      const customerA = await makeCustomer();
      const customerB = await makeCustomer();

      // Both bid exactly the auction's current minimum valid bid. Firestore transactions
      // serialize writes to the same auction doc: whichever commits first raises currentBid,
      // which makes the other's identical amount fall below the new minimum on its retry — so
      // exactly one bid is accepted no matter which one the emulator happens to commit first.
      const [resultA, resultB] = await Promise.all([
        placeBid(bidParams({ auctionId: auction.id, customerId: customerA.id, amount: 1000, keyPrefix: "web:a" })),
        placeBid(bidParams({ auctionId: auction.id, customerId: customerB.id, amount: 1000, keyPrefix: "web:b" }))
      ]);

      const outcomes = [resultA, resultB];
      const accepted = outcomes.filter(r => r.ok);
      const rejected = outcomes.filter(r => !r.ok);

      assert.equal(accepted.length, 1, "exactly one of the two simultaneous bids must be accepted");
      assert.equal(rejected.length, 1, "exactly one of the two simultaneous bids must be rejected");
      assert.equal(rejected[0].reason, "below_minimum");
      assert.equal(rejected[0].minimumValidBid, 1100);

      const snap = await db.collection("auctions").doc(auction.id).get();
      assert.equal(snap.data().currentBid, 1000);
      assert.equal(snap.data().bidCount, 1, "the auction must never end up with a doubled/corrupted bidCount");
    });

    test("a duplicate call with the same idempotencyKey returns the identical cached outcome and creates only one bid doc", async () => {
      const auction = await makeLiveAuction();
      const customer = await makeCustomer();
      const params = bidParams({ auctionId: auction.id, customerId: customer.id, amount: 1000 });

      const first = await placeBid(params);
      const second = await placeBid(params);

      assert.equal(first.ok, true);
      assert.equal(second.ok, true);
      assert.equal(second.bid.id, first.bid.id);
      assert.equal(second.bid.amount, first.bid.amount);
      assert.equal(second.replayed, true);
      assert.equal(first.replayed, undefined);

      const bidsSnap = await db.collection("auctionBids").where("idempotencyKey", "==", params.idempotencyKey).get();
      assert.equal(bidsSnap.size, 1, "a replayed idempotency key must not create a second bid document");

      const auctionSnap = await db.collection("auctions").doc(auction.id).get();
      assert.equal(auctionSnap.data().bidCount, 1, "the replay must not double-increment bidCount");
    });

    test("a bid below the minimum increment is rejected with reason below_minimum and the exact minimumValidBid", async () => {
      const auction = await makeLiveAuction({ startingPrice: 1000, minIncrement: 100 });
      const customer = await makeCustomer();

      const result = await placeBid(bidParams({ auctionId: auction.id, customerId: customer.id, amount: 500 }));

      assert.equal(result.ok, false);
      assert.equal(result.reason, "below_minimum");
      assert.equal(result.minimumValidBid, 1000);
      assert.equal(result.currentBid, 0);

      const snap = await db.collection("auctions").doc(auction.id).get();
      assert.equal(snap.data().currentBid, 0, "a rejected bid must never change currentBid");
      assert.equal(snap.data().bidCount, 0);
    });

    test("a bid placed after closeAt is rejected with reason auction_closed", async () => {
      const auction = await makeLiveAuction();
      await db.collection("auctions").doc(auction.id).update({ closeAt: Timestamp.fromMillis(Date.now() - 1000) });
      const customer = await makeCustomer();

      const result = await placeBid(bidParams({ auctionId: auction.id, customerId: customer.id, amount: 1000 }));

      assert.equal(result.ok, false);
      assert.equal(result.reason, "auction_closed");
    });

    test("a bid inside the anti-sniping trigger window extends closeAt from the bid's own timestamp, not the old closeAt", async () => {
      const closeInMs = 5000;
      const auction = await makeLiveAuction({
        closeAt: new Date(Date.now() + closeInMs).toISOString(),
        antiSniping: { enabled: true, triggerWindowSeconds: 60, extensionSeconds: 30, maxCumulativeExtensionSeconds: 1800 }
      });
      const originalCloseAtMs = auction.closeAt.toMillis();
      const customer = await makeCustomer();

      const beforeBidMs = Date.now();
      const result = await placeBid(bidParams({ auctionId: auction.id, customerId: customer.id, amount: 1000 }));
      const afterBidMs = Date.now();

      assert.equal(result.ok, true);
      assert.equal(result.extended, true);

      const newCloseMs = result.closeAt.toMillis();
      const extendFromOldClose = originalCloseAtMs + 30_000;

      // If the bug this guards against ever regresses (extending from the OLD closeAt instead
      // of the bid's own server timestamp), newCloseMs would land near extendFromOldClose
      // instead — comfortably far from the bid-timestamp-based window asserted below.
      assert.ok(
        newCloseMs >= beforeBidMs + 30_000 - 1000 && newCloseMs <= afterBidMs + 30_000 + 1000,
        `expected closeAt ~30s after the bid's own timestamp, got ${new Date(newCloseMs).toISOString()}`
      );
      assert.ok(
        newCloseMs < extendFromOldClose - 1500,
        "closeAt must be measured from the bid's own timestamp, not old closeAt + extensionSeconds"
      );

      const snap = await db.collection("auctions").doc(auction.id).get();
      assert.equal(snap.data().status, "extended");
      assert.equal(snap.data().closeAt.toMillis(), newCloseMs);

      const extensionsSnap = await db.collection("auctionExtensions").where("auctionId", "==", auction.id).get();
      assert.equal(extensionsSnap.size, 1);
    });

    test("closeAuction on bids below reserve results in status reserve_not_met and no winner record", async () => {
      const auction = await makeLiveAuction({
        startingPrice: 1000,
        minIncrement: 100,
        reserveEnabled: true,
        reservePrice: 5000,
        closeAt: new Date(Date.now() + 5000).toISOString()
      });
      const customer = await makeCustomer();
      const bidResult = await placeBid(bidParams({ auctionId: auction.id, customerId: customer.id, amount: 1000 }));
      assert.equal(bidResult.ok, true);

      await db.collection("auctions").doc(auction.id).update({ closeAt: Timestamp.fromMillis(Date.now() - 1000) });
      const closeResult = await closeAuction(auction.id, { actor: ACTOR });

      assert.equal(closeResult.ok, true);
      assert.equal(closeResult.outcome, "reserve_not_met");

      const snap = await db.collection("auctions").doc(auction.id).get();
      assert.equal(snap.data().status, "reserve_not_met");
      assert.equal(snap.data().winnerCustomerId, null);

      const winnersSnap = await db.collection("winners").where("auctionId", "==", auction.id).get();
      assert.equal(winnersSnap.size, 0);
    });

    test("closeAuction on bids at/above reserve results in status sold plus winner/payment/collection records", async () => {
      const auction = await makeLiveAuction({
        startingPrice: 1000,
        minIncrement: 100,
        reserveEnabled: true,
        reservePrice: 1000,
        branch: "Tlokweng",
        closeAt: new Date(Date.now() + 5000).toISOString()
      });
      const customer = await makeCustomer();
      const bidResult = await placeBid(bidParams({ auctionId: auction.id, customerId: customer.id, amount: 1000 }));
      assert.equal(bidResult.ok, true);

      await db.collection("auctions").doc(auction.id).update({ closeAt: Timestamp.fromMillis(Date.now() - 1000) });
      const closeResult = await closeAuction(auction.id, { actor: ACTOR });

      assert.equal(closeResult.ok, true);
      assert.equal(closeResult.outcome, "sold");
      assert.equal(closeResult.winnerCustomerId, customer.id);
      assert.equal(closeResult.winningAmount, 1000);

      const snap = await db.collection("auctions").doc(auction.id).get();
      assert.equal(snap.data().status, "sold");
      assert.equal(snap.data().winnerCustomerId, customer.id);

      const winnersSnap = await db.collection("winners").where("auctionId", "==", auction.id).get();
      assert.equal(winnersSnap.size, 1);
      assert.equal(winnersSnap.docs[0].data().winningAmount, 1000);
      assert.equal(winnersSnap.docs[0].data().reserveMet, true);

      const paymentsSnap = await db.collection("payments").where("auctionId", "==", auction.id).get();
      assert.equal(paymentsSnap.size, 1);
      assert.equal(paymentsSnap.docs[0].data().amount, 1000);
      assert.equal(paymentsSnap.docs[0].data().status, "pending");

      const collectionsSnap = await db.collection("collections").where("auctionId", "==", auction.id).get();
      assert.equal(collectionsSnap.size, 1);
      assert.equal(collectionsSnap.docs[0].data().branch, "Tlokweng");
    });

    test("a suspended customer cannot bid", async () => {
      const auction = await makeLiveAuction();
      const customer = await makeCustomer({ accountStatus: "suspended" });

      const result = await placeBid(bidParams({ auctionId: auction.id, customerId: customer.id, amount: 1000 }));

      assert.equal(result.ok, false);
      assert.equal(result.reason, "customer_suspended");

      const snap = await db.collection("auctions").doc(auction.id).get();
      assert.equal(snap.data().bidCount, 0);
    });

    test("sweepExpiredAuctions closes an auction that is past closeAt and still marked live", async () => {
      const auction = await makeLiveAuction({ closeAt: new Date(Date.now() + 5000).toISOString() });
      await db.collection("auctions").doc(auction.id).update({ closeAt: Timestamp.fromMillis(Date.now() - 2000) });

      const results = await sweepExpiredAuctions();
      const ours = results.find(r => r.auctionId === auction.id);

      assert.ok(ours, "sweep should have picked up our expired auction");
      assert.equal(ours.ok, true);
      assert.equal(ours.outcome, "no_bids");

      const snap = await db.collection("auctions").doc(auction.id).get();
      assert.equal(snap.data().status, "closed");
    });

    test("sweepExpiredAuctions also closes an auction left in 'extended' status past its (extended) closeAt", async () => {
      const auction = await makeLiveAuction({ closeAt: new Date(Date.now() + 5000).toISOString() });
      const customer = await makeCustomer();
      const bidResult = await placeBid(bidParams({ auctionId: auction.id, customerId: customer.id, amount: 1000 }));
      assert.equal(bidResult.ok, true);
      // Force status to "extended" the way an anti-sniping extension would, then push closeAt
      // into the past so the sweep has to recognize "extended" (not just "live") as sweepable.
      await db.collection("auctions").doc(auction.id).update({
        status: "extended",
        closeAt: Timestamp.fromMillis(Date.now() - 1000)
      });

      const results = await sweepExpiredAuctions();
      const ours = results.find(r => r.auctionId === auction.id);

      assert.ok(ours);
      assert.equal(ours.ok, true);
      assert.equal(ours.outcome, "sold");

      const snap = await db.collection("auctions").doc(auction.id).get();
      assert.equal(snap.data().status, "sold");
    });
  }
);
