import { db, FieldValue } from "./firebaseAdmin.mjs";
import { resolveOrCreateCustomerByPhone } from "./customers.mjs";
import { placeBid, minimumValidBid } from "./auctionEngine.mjs";
import { sendWhatsAppMessage, setOptOut } from "./whatsapp.mjs";

// ---------------------------------------------------------------------------------------------
// Amy — deterministic WhatsApp conversation handling for auctions.
//
// Hard separation, per spec:
//   1. Interpretation  — parseIntent() below. Pure text-in, structured-intent-out. No side
//      effects, no Firestore access, nothing that could be described as "acting".
//   2. Business-rule validation + state mutation — auctionEngine.placeBid() only. Amy never
//      writes currentBid/closeAt/status herself, and never decides a customer has won.
//   3. Notification delivery — sendWhatsAppMessage(), called only after step 2 has returned a
//      result, never speculatively.
//
// parseIntent() is deliberately regex/keyword based rather than LLM-based: it means "the AI"
// cannot misfire and place a bid nobody typed. If a future revision adds an LLM layer for softer
// phrasing, it must only ever produce the same structured intent object below, which still has
// to pass through placeBid()'s validation before anything changes.
// ---------------------------------------------------------------------------------------------

const HELP_TEXT =
  "I can help with auctions:\n" +
  "• BID <amount> — place a bid on the auction we're discussing\n" +
  "• BID <amount> ON <auction number> — bid on a specific lot\n" +
  "• STATUS — current bid and closing time\n" +
  "• CLOSING TODAY — lots closing today\n" +
  "• MY BIDS — auctions you're bidding on\n" +
  "• AM I WINNING — your position on the lot we're discussing\n" +
  "• STOP — opt out of auction messages\n" +
  "Reply HELP any time to see this again.";

function normalizeText(text) {
  return (text || "").trim().replace(/\s+/g, " ");
}

function parseMoneyAmount(text) {
  const match = /P?\s*([\d][\d,\s]*(?:\.\d+)?)/i.exec(text);
  if (!match) return null;
  const digits = match[1].replace(/[,\s]/g, "");
  const value = Number(digits);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

function parseAuctionReference(text) {
  const match = /\b(?:LR-?A?-?|A-?)(\d{2,6})\b/i.exec(text);
  if (!match) return null;
  return `LR-A-${match[1].padStart(4, "0")}`;
}

/**
 * Pure function: WhatsApp free text (or an interactive button/list payload id) -> structured
 * intent. No Firestore, no network, no side effects — safe to unit test exhaustively.
 */
export function parseIntent(rawText, { buttonReply, listReply } = {}) {
  if (buttonReply) {
    const [action, param] = buttonReply.split(":");
    if (action === "BID_MIN") return { type: "place_bid", auctionId: param, useMinimum: true };
    if (action === "BID_MIN_PLUS") {
      const [auctionId, plus] = param.split("|");
      return { type: "place_bid", auctionId, useMinimum: true, plusAmount: Number(plus) };
    }
    if (action === "VIEW_AUCTION") return { type: "view_auction", auctionId: param };
    if (action === "VIEW_MY_BIDS") return { type: "my_bids" };
    if (action === "MORE_INFO") return { type: "more_info", auctionId: param };
  }
  if (listReply) {
    const [action, param] = listReply.split(":");
    if (action === "DISAMBIGUATE") return { type: "disambiguation_choice", auctionId: param };
  }

  const text = normalizeText(rawText);
  const lower = text.toLowerCase();

  if (/^(stop|unsubscribe|opt out|optout)\b/i.test(lower)) return { type: "opt_out" };
  if (/^help\b/i.test(lower) || lower === "?") return { type: "help" };
  if (/^(am i (still )?winning|am i winning\??)/i.test(lower)) {
    return { type: "am_i_winning", auctionNumber: parseAuctionReference(text) };
  }
  if (/^(my bids|show my (active )?bids|my active bids)/i.test(lower)) return { type: "my_bids" };
  if (/closing today|closing soon|what.?s closing/i.test(lower)) return { type: "closing_today" };
  if (/^(status|current bid|what is the current bid|whats the current bid)/i.test(lower)) {
    return { type: "status_query", auctionNumber: parseAuctionReference(text) };
  }

  const increaseMatch = /increase (?:my )?bid by\s*P?\s*([\d,]+)/i.exec(text);
  if (increaseMatch) {
    return {
      type: "place_bid",
      auctionNumber: parseAuctionReference(text),
      relativeIncreaseAmount: Number(increaseMatch[1].replace(/,/g, ""))
    };
  }

  // "BID 1500", "Bid P1,500", "I bid 1500 on auction LR-1042", "bid on LR-1042 1500"
  if (/\bbid\b/i.test(lower)) {
    const amount = parseMoneyAmount(text.replace(/\bLR-?A?-?\d+\b/i, ""));
    return {
      type: "place_bid",
      auctionNumber: parseAuctionReference(text),
      amount
    };
  }

  // A bare number while a single auction is already in context is handled by the caller
  // (which knows the conversation context); here it's just an amount with no auction hint.
  if (/^P?\s*[\d][\d,\s]*$/i.test(text)) {
    return { type: "bare_amount", amount: parseMoneyAmount(text) };
  }

  return { type: "unknown", rawText: text };
}

function money(amount) {
  return `P${Number(amount).toLocaleString()}`;
}

async function findAuctionByNumber(auctionNumber) {
  if (!auctionNumber) return null;
  const snap = await db.collection("auctions").where("auctionNumber", "==", auctionNumber).limit(1).get();
  return snap.empty ? null : { id: snap.docs[0].id, ...snap.docs[0].data() };
}

async function candidateAuctionsForContact(contactPhone) {
  const customerSnap = await db.collection("customers").where("whatsappNumber", "==", contactPhone).limit(1).get();
  if (customerSnap.empty) return [];
  const customerId = customerSnap.docs[0].id;
  const [bidSnap, watchSnap] = await Promise.all([
    db.collection("auctionBids").where("customerId", "==", customerId).where("status", "==", "accepted").get(),
    db.collection("auctionWatchers").where("customerId", "==", customerId).get()
  ]);
  const ids = new Set([...bidSnap.docs.map(d => d.data().auctionId), ...watchSnap.docs.map(d => d.data().auctionId)]);
  const auctions = [];
  for (const id of ids) {
    const snap = await db.collection("auctions").doc(id).get();
    if (snap.exists && ["live", "extended"].includes(snap.data().status)) auctions.push({ id: snap.id, ...snap.data() });
  }
  return auctions;
}

async function resolveAuctionContext(contactPhone, intent, conversationState) {
  if (intent.auctionId) {
    const snap = await db.collection("auctions").doc(intent.auctionId).get();
    return snap.exists ? { id: snap.id, ...snap.data() } : null;
  }
  if (intent.auctionNumber) {
    return findAuctionByNumber(intent.auctionNumber);
  }
  if (conversationState?.lastAuctionId) {
    const snap = await db.collection("auctions").doc(conversationState.lastAuctionId).get();
    if (snap.exists && ["live", "extended"].includes(snap.data().status)) return { id: snap.id, ...snap.data() };
  }
  const candidates = await candidateAuctionsForContact(contactPhone);
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) return { ambiguous: true, candidates };
  return null;
}

async function setConversationState(contactPhone, patch) {
  await db.collection("whatsappContacts").doc(contactPhone).set(
    { conversationState: { ...patch, updatedAt: FieldValue.serverTimestamp() } },
    { merge: true }
  );
}

function disambiguationMessage(candidates) {
  const lines = candidates.map((a, i) => `${i + 1}. ${a.title} (${a.auctionNumber}) — current bid ${money(a.currentBid || a.startingPrice)}`);
  return `You have more than one active auction. Which one?\n${lines.join("\n")}\n\nReply with the number.`;
}

/**
 * Handles one inbound WhatsApp message end to end: parse -> resolve context -> validate/mutate
 * via auctionEngine -> reply. This is the only function that ties interpretation to action;
 * everything it calls into is either pure (parseIntent) or independently auditable
 * (placeBid, sendWhatsAppMessage).
 */
export async function handleInboundAuctionMessage({ messageId, from, text, buttonReply, listReply }) {
  const customer = await resolveOrCreateCustomerByPhone(from, { source: "whatsapp" });
  const contactRef = db.collection("whatsappContacts").doc(customer.whatsappNumber);
  const contactSnap = await contactRef.get();
  const conversationState = contactSnap.exists ? contactSnap.data().conversationState : null;

  const pending = conversationState?.pendingDisambiguation;
  let intent = parseIntent(text, { buttonReply, listReply });

  // A bare number while a disambiguation list is pending picks from that list. What happens
  // next depends on WHY we asked — pendingAction.type carries that forward so a numbered reply
  // to "which auction is closing today?" can never be misread as resuming an unrelated earlier
  // bid amount (a real bug this fixes: amount used to be cached separately from the reason it
  // was cached for, so a stale amount from an earlier bid attempt could leak into an unrelated
  // later disambiguation and place a bid the customer never asked for).
  if (pending?.length && /^\d+$/.test((text || "").trim())) {
    const choice = pending[Number(text.trim()) - 1];
    const pendingAction = conversationState?.pendingAction || { type: "view" };
    if (choice) {
      intent = pendingAction.type === "place_bid"
        ? { type: "place_bid", auctionId: choice.auctionId, amount: pendingAction.amount }
        : { type: "view_auction", auctionId: choice.auctionId };
    }
  }

  const reply = async (body) => sendWhatsAppMessage({ to: customer.whatsappNumber, category: "transactional", kind: "text", body });

  switch (intent.type) {
    case "help":
      return reply(HELP_TEXT);

    case "opt_out":
      await setOptOut(customer.whatsappNumber, { optedOut: true, source: "whatsapp_stop_keyword" });
      return reply("You've been unsubscribed from auction messages. Reply START to opt back in at any time.");

    case "closing_today": {
      const now = new Date();
      const endOfDay = new Date(now);
      endOfDay.setHours(23, 59, 59, 999);
      const snap = await db
        .collection("auctions")
        .where("status", "in", ["live", "extended"])
        .where("closeAt", "<=", endOfDay)
        .get();
      if (snap.empty) return reply("No auctions are closing today.");
      const lines = snap.docs.map(d => {
        const a = d.data();
        return `${a.auctionNumber} — ${a.title} — current bid ${money(a.currentBid || a.startingPrice)}, closes ${a.closeAt.toDate().toLocaleTimeString("en-BW", { hour: "2-digit", minute: "2-digit" })}`;
      });
      return reply(`Closing today:\n${lines.join("\n")}`);
    }

    case "my_bids": {
      const candidates = await candidateAuctionsForContact(customer.whatsappNumber);
      if (!candidates.length) return reply("You don't have any active bids right now.");
      const lines = candidates.map(a => `${a.auctionNumber} — ${a.title} — current bid ${money(a.currentBid)}${a.currentBidderId === customer.id ? " (you're winning)" : " (outbid)"}`);
      return reply(`Your active auctions:\n${lines.join("\n")}`);
    }

    case "am_i_winning":
    case "status_query":
    case "view_auction":
    case "more_info": {
      const auction = await resolveAuctionContext(customer.whatsappNumber, intent, conversationState);
      if (!auction) return reply("I couldn't find that auction. Reply with the auction number, e.g. LR-A-0042.");
      if (auction.ambiguous) {
        await setConversationState(customer.whatsappNumber, {
          pendingDisambiguation: auction.candidates.map(a => ({ auctionId: a.id })),
          pendingAction: { type: "view" }
        });
        return reply(disambiguationMessage(auction.candidates));
      }
      await setConversationState(customer.whatsappNumber, { lastAuctionId: auction.id, pendingDisambiguation: null, pendingAction: null });
      if (intent.type === "am_i_winning") {
        const winning = auction.currentBidderId === customer.id;
        return reply(
          winning
            ? `Yes — you're the highest bidder on ${auction.auctionNumber} at ${money(auction.currentBid)}. Closes ${auction.closeAt.toDate().toLocaleString("en-BW")}.`
            : `No — current bid on ${auction.auctionNumber} is ${money(auction.currentBid || auction.startingPrice)}. Minimum next bid is ${money(minimumValidBid(auction))}.`
        );
      }
      return reply(
        `${auction.title} (${auction.auctionNumber})\nCurrent bid: ${money(auction.currentBid || auction.startingPrice)}\nMinimum next bid: ${money(minimumValidBid(auction))}\nCloses: ${auction.closeAt.toDate().toLocaleString("en-BW")}`
      );
    }

    case "disambiguation_choice": {
      const auction = await db.collection("auctions").doc(intent.auctionId).get();
      if (!auction.exists) return reply("Sorry, that auction is no longer available.");
      await setConversationState(customer.whatsappNumber, { lastAuctionId: intent.auctionId, pendingDisambiguation: null, pendingAction: null });
      const data = auction.data();
      return reply(`${data.title} (${data.auctionNumber}) — current bid ${money(data.currentBid || data.startingPrice)}. What would you like to do?`);
    }

    case "bare_amount": {
      const auction = await resolveAuctionContext(customer.whatsappNumber, {}, conversationState);
      if (!auction || auction.ambiguous) {
        return reply("Which auction is that bid for? Reply with the auction number, e.g. BID 1500 ON LR-A-0042.");
      }
      return placeBidAndReply({ customer, auction, amount: intent.amount, reply });
    }

    case "place_bid": {
      const auction = await resolveAuctionContext(customer.whatsappNumber, intent, conversationState);
      if (!auction) return reply("I couldn't find that auction. Reply with the auction number, e.g. BID 1500 ON LR-A-0042.");
      let amount = intent.amount;
      if (intent.useMinimum && !auction.ambiguous) amount = minimumValidBid(auction) + (intent.plusAmount || 0);
      if (intent.relativeIncreaseAmount && !auction.ambiguous) amount = (auction.currentBid || auction.startingPrice) + intent.relativeIncreaseAmount;
      if (auction.ambiguous) {
        await setConversationState(customer.whatsappNumber, {
          pendingDisambiguation: auction.candidates.map(a => ({ auctionId: a.id })),
          pendingAction: { type: "place_bid", amount: amount || null }
        });
        return reply(disambiguationMessage(auction.candidates));
      }
      if (!amount) return reply(`How much would you like to bid on ${auction.auctionNumber}? Current bid is ${money(auction.currentBid || auction.startingPrice)}, minimum next bid is ${money(minimumValidBid(auction))}.`);
      await setConversationState(customer.whatsappNumber, { lastAuctionId: auction.id, pendingDisambiguation: null, pendingAction: null });
      return placeBidAndReply({ customer, auction, amount, reply });
    }

    default:
      return reply("Sorry, I didn't understand that. Reply HELP to see what I can do.");
  }
}

async function placeBidAndReply({ customer, auction, amount, reply }) {
  const result = await placeBid({
    auctionId: auction.id,
    customerId: customer.id,
    amount,
    source: "whatsapp",
    idempotencyKey: `wa:bid:${customer.whatsappNumber}:${auction.id}:${Date.now()}`,
    actor: { source: "customer_whatsapp", uid: null, whatsappNumber: customer.whatsappNumber }
  });

  if (!result.ok) {
    return reply(result.message || "Your bid could not be accepted.");
  }

  if (result.previousBidderCustomerId) {
    const outbidCustomer = await db.collection("customers").doc(result.previousBidderCustomerId).get();
    if (outbidCustomer.exists && outbidCustomer.data().notificationPreferences?.outbid !== false) {
      await sendWhatsAppMessage({
        to: outbidCustomer.data().whatsappNumber,
        category: "transactional",
        kind: "text",
        body: `You've been outbid on ${auction.auctionNumber} — ${auction.title}. Current bid: ${money(result.bid.amount)}. Minimum next bid: ${money(result.minimumNextBid)}. Closes ${result.closeAt.toDate().toLocaleString("en-BW")}. Reply BID <amount> ON ${auction.auctionNumber} to bid again.`
      });
    }
  }

  const extendedNote = result.extended ? "\n\nThis auction was extended because your bid landed near closing time." : "";
  return reply(
    `Bid accepted ✅\n${auction.title} (${auction.auctionNumber})\nYour bid: ${money(result.bid.amount)}\nYou are currently the highest bidder.\nCloses: ${result.closeAt.toDate().toLocaleString("en-BW")}${extendedNote}\n\nBids are binding under our auction terms.`
  );
}
