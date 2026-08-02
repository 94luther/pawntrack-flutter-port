import { createHmac, timingSafeEqual } from "node:crypto";

import { db, FieldValue, Timestamp } from "./firebaseAdmin.mjs";
import { normalizePhone } from "./customers.mjs";

// ---------------------------------------------------------------------------------------------
// Official WhatsApp Business Platform (Cloud API) integration.
//
// PROVIDER_MODE=mock (default, no Meta credentials needed) writes every "send" to Firestore as
// if it had gone out, and inbound messages are injected via /api/whatsapp/simulate-inbound from
// the local demo UI instead of a real webhook. Nothing here uses WhatsApp Web, browser
// automation, or any unofficial client — switching PROVIDER_MODE=cloud_api and supplying the
// credentials in docs/WHATSAPP_SETUP.md is the only change needed to go live.
// ---------------------------------------------------------------------------------------------

const PROVIDER_MODE = process.env.WHATSAPP_PROVIDER_MODE || "mock"; // "mock" | "cloud_api"
const GRAPH_API_VERSION = process.env.WHATSAPP_GRAPH_API_VERSION || "v21.0";
const PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID || "";
const ACCESS_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN || "";
const APP_SECRET = process.env.WHATSAPP_APP_SECRET || "";
const VERIFY_TOKEN = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || "";
const MAX_MARKETING_PER_CONTACT_PER_DAY = Number(process.env.WHATSAPP_MAX_MARKETING_PER_DAY || 2);

export const isLive = PROVIDER_MODE === "cloud_api";

// -------------------------------- Webhook signature / verification -----------------------------

/** GET /webhook handler body — Meta's subscription verification handshake. */
export function verifyWebhookSubscription(query) {
  const mode = query["hub.mode"];
  const token = query["hub.verify_token"];
  const challenge = query["hub.challenge"];
  if (mode === "subscribe" && token && VERIFY_TOKEN && token === VERIFY_TOKEN) {
    return { ok: true, challenge };
  }
  return { ok: false };
}

/** Validates X-Hub-Signature-256 against the raw request body using the Meta app secret. */
export function verifySignature(rawBody, signatureHeader) {
  if (!APP_SECRET) return PROVIDER_MODE === "mock"; // demo mode has no app secret configured
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", APP_SECRET).update(rawBody).digest("hex");
  const provided = signatureHeader.slice("sha256=".length);
  try {
    return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(provided, "hex"));
  } catch {
    return false;
  }
}

// -------------------------------------- Outbound sending ----------------------------------------

async function graphSend(payload) {
  if (!PHONE_NUMBER_ID || !ACCESS_TOKEN) {
    throw new Error("WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_ACCESS_TOKEN not configured for cloud_api mode.");
  }
  const response = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${ACCESS_TOKEN}` },
    body: JSON.stringify({ messaging_product: "whatsapp", ...payload })
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`WhatsApp send failed (${response.status}): ${JSON.stringify(body)}`);
  }
  return body.messages?.[0]?.id || null;
}

async function withinMarketingRateLimit(whatsappContactId) {
  const since = Timestamp.fromMillis(Date.now() - 24 * 60 * 60 * 1000);
  const snap = await db
    .collection("outboundMessages")
    .where("whatsappContactId", "==", whatsappContactId)
    .where("category", "==", "marketing")
    .where("createdAt", ">=", since)
    .get();
  return snap.size < MAX_MARKETING_PER_CONTACT_PER_DAY;
}

/**
 * @param {object} opts
 * @param {string} opts.to normalized E.164 phone number
 * @param {"transactional"|"marketing"} opts.category transactional bypasses opt-out/rate limits
 *   (it's a direct response to the customer's own action); marketing respects both.
 * @param {"text"|"template"|"interactive"} opts.kind
 * @param {string} [opts.body] plain text for kind="text"
 * @param {object} [opts.template] { name, language, components } for kind="template"
 * @param {object} [opts.interactive] Meta interactive payload for kind="interactive"
 * @param {string} [opts.campaignId]
 */
export async function sendWhatsAppMessage({ to, category, kind, body, template, interactive, campaignId, renderedText }) {
  const phone = normalizePhone(to);
  if (!phone) throw new Error(`Cannot send WhatsApp message: invalid phone "${to}"`);

  const contactRef = db.collection("whatsappContacts").doc(phone);
  const contactSnap = await contactRef.get();
  const contact = contactSnap.exists ? contactSnap.data() : null;

  if (category === "marketing") {
    if (contact?.optInStatus === "opted_out") {
      return { skipped: true, reason: "opted_out" };
    }
    if (!(await withinMarketingRateLimit(phone))) {
      return { skipped: true, reason: "rate_limited" };
    }
  }

  const outboundRef = db.collection("outboundMessages").doc();
  await outboundRef.set({
    whatsappContactId: phone,
    campaignId: campaignId || null,
    kind,
    category,
    templateName: template?.name || null,
    body: renderedText || body || null,
    providerMessageId: null,
    status: "queued",
    error: null,
    createdAt: FieldValue.serverTimestamp(),
    sentAt: null
  });

  try {
    let providerMessageId = null;
    if (isLive) {
      const payload = { to: phone.replace("+", ""), type: kind };
      if (kind === "text") payload.text = { body };
      if (kind === "template") payload.template = template;
      if (kind === "interactive") payload.interactive = interactive;
      providerMessageId = await graphSend(payload);
    } else {
      providerMessageId = `mock-${outboundRef.id}`;
      await db.collection("demoSimulatorOutbox").add({
        to: phone,
        text: renderedText || body || `[template:${template?.name}]` || "[interactive message]",
        interactive: interactive || null,
        createdAt: FieldValue.serverTimestamp()
      });
    }
    await outboundRef.update({ status: "sent", providerMessageId, sentAt: FieldValue.serverTimestamp() });
    await contactRef.set(
      { lastOutboundAt: FieldValue.serverTimestamp(), ...(contactSnap.exists ? {} : { optInStatus: "unknown" }) },
      { merge: true }
    );
    return { skipped: false, outboundMessageId: outboundRef.id, providerMessageId };
  } catch (error) {
    await outboundRef.update({ status: "failed", error: error.message });
    throw error;
  }
}

// --------------------------------------- Inbound handling ---------------------------------------

/** Parses Meta's webhook POST body into a flat list of inbound message events. */
export function extractInboundMessages(webhookBody) {
  const events = [];
  for (const entry of webhookBody.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      for (const message of value.messages || []) {
        events.push({
          messageId: message.id,
          from: message.from,
          timestamp: message.timestamp,
          type: message.type,
          text: message.text?.body || null,
          buttonReply: message.interactive?.button_reply?.id || message.button?.text || null,
          listReply: message.interactive?.list_reply?.id || null,
          raw: message,
          contactName: value.contacts?.[0]?.profile?.name || null
        });
      }
      for (const status of value.statuses || []) {
        events.push({ statusUpdate: true, messageId: status.id, status: status.status, timestamp: status.timestamp });
      }
    }
  }
  return events;
}

/** Records a webhook delivery-status update (sent/delivered/read/failed) against the outbound message. */
export async function recordDeliveryStatus({ messageId, status }) {
  const snap = await db.collection("outboundMessages").where("providerMessageId", "==", messageId).limit(1).get();
  if (snap.empty) return;
  await snap.docs[0].ref.update({ status, [`${status}At`]: FieldValue.serverTimestamp() });
}

/**
 * Idempotently records an inbound message. Returns { isNew: boolean, contactPhone }.
 * Doc ID = provider message ID, so a redelivered webhook is a guaranteed no-op here — this is
 * the first of two idempotency layers (the second is inside auctionEngine's placeBid).
 */
export async function recordInboundMessage(event) {
  const phone = normalizePhone(event.from);
  const ref = db.collection("inboundMessages").doc(event.messageId);
  const contactRef = db.collection("whatsappContacts").doc(phone);
  const created = await db.runTransaction(async (txn) => {
    const [existing, contactSnap] = await Promise.all([txn.get(ref), txn.get(contactRef)]);
    if (existing.exists) return false;
    txn.set(ref, {
      whatsappContactId: phone,
      from: event.from,
      body: event.text,
      buttonReply: event.buttonReply || null,
      listReply: event.listReply || null,
      type: event.type,
      rawPayload: event.raw,
      receivedAt: FieldValue.serverTimestamp(),
      processed: false,
      processingResult: null
    });
    // optInStatus must always be a concrete value ("unknown" default, never absent) — a missing
    // field is silently excluded by Firestore's `!=` operator, which would make a brand-new
    // contact invisible to the "everyone except opted-out" campaign query in auctionRoutes.mjs.
    txn.set(
      contactRef,
      { lastInboundAt: FieldValue.serverTimestamp(), ...(contactSnap.exists ? {} : { optInStatus: "unknown" }) },
      { merge: true }
    );
    return true;
  });
  return { isNew: created, contactPhone: phone, messageDocId: ref.id };
}

export async function markInboundProcessed(messageDocId, processingResult) {
  await db.collection("inboundMessages").doc(messageDocId).update({ processed: true, processingResult });
}

export async function setOptOut(phone, { optedOut, source }) {
  const normalized = normalizePhone(phone);
  await db.collection("whatsappContacts").doc(normalized).set(
    {
      optInStatus: optedOut ? "opted_out" : "opted_in",
      ...(optedOut ? { optOutTimestamp: FieldValue.serverTimestamp() } : { optInTimestamp: FieldValue.serverTimestamp(), optInSource: source })
    },
    { merge: true }
  );
  const customerSnap = await db.collection("customers").where("whatsappNumber", "==", normalized).limit(1).get();
  if (!customerSnap.empty) {
    await customerSnap.docs[0].ref.update({
      optOutStatus: optedOut,
      "marketingOptIn.status": optedOut ? "opted_out" : "opted_in",
      "marketingOptIn.timestamp": FieldValue.serverTimestamp(),
      "marketingOptIn.source": source
    });
  }
}
