import { test } from "node:test";
import assert from "node:assert/strict";

import { parseIntent } from "../lib/amy.mjs";
import { normalizePhone, maskPhone } from "../lib/customers.mjs";

test("BID <amount> variants", () => {
  assert.equal(parseIntent("BID 1500").amount, 1500);
  assert.equal(parseIntent("Bid P1,500").amount, 1500);
  assert.equal(parseIntent("bid   1,500  on LR-1042").amount, 1500);
  assert.equal(parseIntent("bid   1,500  on LR-1042").auctionNumber, "LR-A-1042");
  assert.equal(parseIntent("I bid 1500 on auction LR-1042").amount, 1500);
  assert.equal(parseIntent("I bid 1500 on auction LR-1042").auctionNumber, "LR-A-1042");
});

test("increase by amount", () => {
  const intent = parseIntent("Increase my bid by P100");
  assert.equal(intent.type, "place_bid");
  assert.equal(intent.relativeIncreaseAmount, 100);
});

test("status / listing intents", () => {
  assert.equal(parseIntent("What is the current bid?").type, "status_query");
  assert.equal(parseIntent("Show me auctions closing today").type, "closing_today");
  assert.equal(parseIntent("Show my active bids").type, "my_bids");
  assert.equal(parseIntent("Am I still winning?").type, "am_i_winning");
});

test("stop / help variants", () => {
  assert.equal(parseIntent("stop").type, "opt_out");
  assert.equal(parseIntent("STOP").type, "opt_out");
  assert.equal(parseIntent("unsubscribe").type, "opt_out");
  assert.equal(parseIntent("help").type, "help");
  assert.equal(parseIntent("HELP").type, "help");
  assert.equal(parseIntent("?").type, "help");
});

test("ambiguous / unrecognized text falls through to unknown or bare_amount", () => {
  assert.equal(parseIntent("asdkfj alsdkfj").type, "unknown");
  assert.equal(parseIntent("what colour is the sky").type, "unknown");
  assert.equal(parseIntent("1500").type, "bare_amount");
  assert.equal(parseIntent("1500").amount, 1500);
});

test("auction number extraction is loose about formatting", () => {
  assert.equal(parseIntent("bid 500 on LR-A-0042").auctionNumber, "LR-A-0042");
  assert.equal(parseIntent("bid 500 on lr1042").auctionNumber, "LR-A-1042");
  assert.equal(parseIntent("bid 500 on A-0007").auctionNumber, "LR-A-0007");
});

test("interactive button replies", () => {
  const min = parseIntent("", { buttonReply: "BID_MIN:auc123" });
  assert.deepEqual(min, { type: "place_bid", auctionId: "auc123", useMinimum: true });

  const minPlus = parseIntent("", { buttonReply: "BID_MIN_PLUS:auc123|100" });
  assert.equal(minPlus.type, "place_bid");
  assert.equal(minPlus.auctionId, "auc123");
  assert.equal(minPlus.useMinimum, true);
  assert.equal(minPlus.plusAmount, 100);

  assert.deepEqual(parseIntent("", { buttonReply: "VIEW_AUCTION:auc123" }), { type: "view_auction", auctionId: "auc123" });
  assert.deepEqual(parseIntent("", { buttonReply: "VIEW_MY_BIDS:x" }), { type: "my_bids" });

  const disambig = parseIntent("", { listReply: "DISAMBIGUATE:auc456" });
  assert.deepEqual(disambig, { type: "disambiguation_choice", auctionId: "auc456" });
});

test("normalizePhone handles Botswana local formats", () => {
  assert.equal(normalizePhone("071234567"), "+26771234567");
  assert.equal(normalizePhone("71234567"), "+26771234567");
  assert.equal(normalizePhone("+26771234567"), "+26771234567");
  assert.equal(normalizePhone("267 71 234 567"), "+26771234567");
  assert.equal(normalizePhone(""), null);
  assert.equal(normalizePhone("abc"), null);
  assert.equal(normalizePhone("123"), null);
});

test("maskPhone hides the middle of the number", () => {
  const masked = maskPhone("+26771234567");
  assert.ok(masked.startsWith("+267"));
  assert.ok(masked.includes("••••"));
  assert.equal(maskPhone(""), "•••");
});
