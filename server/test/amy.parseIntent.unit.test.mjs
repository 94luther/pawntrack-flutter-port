// amy.mjs imports auctionEngine.mjs/customers.mjs/whatsapp.mjs, which eagerly import
// firebaseAdmin.mjs — that throws at import time without a service account or emulator env vars,
// even though parseIntent() below is pure and never touches Firestore. Setting the emulator env
// vars here just avoids that credential branch; the emulator does not need to actually be
// running for these pure-function tests to pass.
import "./helpers/env.mjs";
import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { parseIntent } from "../lib/amy.mjs";

describe("parseIntent — bid phrasing", () => {
  test("BID 1500", () => {
    assert.deepEqual(parseIntent("BID 1500"), {
      type: "place_bid",
      auctionNumber: null,
      amount: 1500
    });
  });

  test("Bid P1,500", () => {
    assert.deepEqual(parseIntent("Bid P1,500"), {
      type: "place_bid",
      auctionNumber: null,
      amount: 1500
    });
  });

  test("bid  1,500  on LR-1042 (collapses whitespace, extracts auction number)", () => {
    assert.deepEqual(parseIntent("bid  1,500  on LR-1042"), {
      type: "place_bid",
      auctionNumber: "LR-A-1042",
      amount: 1500
    });
  });

  test("I bid 1500 on auction LR-1042", () => {
    assert.deepEqual(parseIntent("I bid 1500 on auction LR-1042"), {
      type: "place_bid",
      auctionNumber: "LR-A-1042",
      amount: 1500
    });
  });

  test("Increase my bid by P100", () => {
    const result = parseIntent("Increase my bid by P100");
    assert.equal(result.type, "place_bid");
    assert.equal(result.relativeIncreaseAmount, 100);
    assert.equal(result.auctionNumber, null);
  });
});

describe("parseIntent — status / info queries", () => {
  test("What is the current bid?", () => {
    assert.deepEqual(parseIntent("What is the current bid?"), {
      type: "status_query",
      auctionNumber: null
    });
  });

  test("Show me auctions closing today", () => {
    assert.deepEqual(parseIntent("Show me auctions closing today"), { type: "closing_today" });
  });

  test("Show my active bids", () => {
    assert.deepEqual(parseIntent("Show my active bids"), { type: "my_bids" });
  });

  test("Am I still winning?", () => {
    assert.deepEqual(parseIntent("Am I still winning?"), {
      type: "am_i_winning",
      auctionNumber: null
    });
  });
});

describe("parseIntent — control keywords", () => {
  test("stop (lowercase)", () => {
    assert.deepEqual(parseIntent("stop"), { type: "opt_out" });
  });

  test("STOP (uppercase)", () => {
    assert.deepEqual(parseIntent("STOP"), { type: "opt_out" });
  });

  test("help", () => {
    assert.deepEqual(parseIntent("help"), { type: "help" });
  });

  test("? alone", () => {
    assert.deepEqual(parseIntent("?"), { type: "help" });
  });
});

describe("parseIntent — unknown / garbage input", () => {
  test("ambiguous free text with no recognizable keyword", () => {
    assert.deepEqual(parseIntent("hello there, how are you"), {
      type: "unknown",
      rawText: "hello there, how are you"
    });
  });

  test("random garbage characters", () => {
    assert.deepEqual(parseIntent("asdkfj qwoeiru"), {
      type: "unknown",
      rawText: "asdkfj qwoeiru"
    });
  });
});

describe("parseIntent — interactive button/list replies", () => {
  test("BID_MIN:abc123", () => {
    assert.deepEqual(parseIntent(null, { buttonReply: "BID_MIN:abc123" }), {
      type: "place_bid",
      auctionId: "abc123",
      useMinimum: true
    });
  });

  test("BID_MIN_PLUS:abc123|100", () => {
    assert.deepEqual(parseIntent(null, { buttonReply: "BID_MIN_PLUS:abc123|100" }), {
      type: "place_bid",
      auctionId: "abc123",
      useMinimum: true,
      plusAmount: 100
    });
  });

  test("VIEW_AUCTION:abc123", () => {
    assert.deepEqual(parseIntent(null, { buttonReply: "VIEW_AUCTION:abc123" }), {
      type: "view_auction",
      auctionId: "abc123"
    });
  });

  test("VIEW_MY_BIDS button has no param", () => {
    assert.deepEqual(parseIntent(null, { buttonReply: "VIEW_MY_BIDS:" }), { type: "my_bids" });
  });

  test("DISAMBIGUATE list reply", () => {
    assert.deepEqual(parseIntent(null, { listReply: "DISAMBIGUATE:xyz789" }), {
      type: "disambiguation_choice",
      auctionId: "xyz789"
    });
  });
});

describe("parseIntent — auction-number extraction variants", () => {
  test("LR-A-0042 (already canonical form)", () => {
    const result = parseIntent("status LR-A-0042");
    assert.equal(result.type, "status_query");
    assert.equal(result.auctionNumber, "LR-A-0042");
  });

  test("LR-1042 (no A segment)", () => {
    const result = parseIntent("status LR-1042");
    assert.equal(result.auctionNumber, "LR-A-1042");
  });

  test("lr1042 loose lowercase, no hyphens", () => {
    const result = parseIntent("status lr1042");
    assert.equal(result.auctionNumber, "LR-A-1042");
  });

  test("short lot number is zero-padded to 4 digits", () => {
    const result = parseIntent("status LR-A-42");
    assert.equal(result.auctionNumber, "LR-A-0042");
  });
});

describe("parseIntent — bare amount", () => {
  test("a bare number with no bid keyword and no auction context", () => {
    assert.deepEqual(parseIntent("1500"), { type: "bare_amount", amount: 1500 });
  });

  test("a bare Pula-prefixed number", () => {
    assert.deepEqual(parseIntent("P2,000"), { type: "bare_amount", amount: 2000 });
  });
});
