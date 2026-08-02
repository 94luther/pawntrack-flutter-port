import { db, FieldValue } from "./firebaseAdmin.mjs";
import { sendJson, readJsonBody, readRawBody, queryParams } from "./http.mjs";
import { AuthError, requireStaff, requireWriteStaff, requireManager, requireCustomerPhone, requireInternalSecret } from "./auth.mjs";
import { placeBid, closeAuction, sweepExpiredAuctions } from "./auctionEngine.mjs";
import {
  createAuction, updateAuctionDraft, publishAuction, pauseAuction, resumeAuction, cancelAuction, extendAuctionManually
} from "./auctionAdmin.mjs";
import { resolveOrCreateCustomerByPhone, normalizePhone } from "./customers.mjs";
import {
  verifyWebhookSubscription, verifySignature, extractInboundMessages, recordInboundMessage,
  markInboundProcessed, recordDeliveryStatus, sendWhatsAppMessage, setOptOut, isLive
} from "./whatsapp.mjs";
import { handleInboundAuctionMessage, parseIntent } from "./amy.mjs";

function randomKey(prefix) {
  return `${prefix}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
}

async function auditActorFromStaff(staff) {
  return { source: "administrator", uid: staff.uid };
}

/**
 * Dispatches every /api/auctions/**, /api/admin/**, /api/whatsapp/** and /api/internal/**
 * route. Returns true if the request was handled (caller should stop), false to fall through
 * to the pre-existing bridge routes.
 */
export async function handleAuctionApi(req, res, url) {
  const path = url.pathname;

  try {
    // ---------------------------------------------------------------- Public auction browsing
    if (path === "/api/auctions" && req.method === "GET") {
      const q = queryParams(url);
      let ref = db.collection("auctionsPublic");
      if (q.status) ref = ref.where("status", "==", q.status);
      const snap = await ref.orderBy("closeAt", "asc").limit(100).get();
      return sendJson(res, 200, { ok: true, auctions: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
    }

    const auctionDetailMatch = /^\/api\/auctions\/([^/]+)$/.exec(path);
    if (auctionDetailMatch && req.method === "GET") {
      const id = auctionDetailMatch[1];
      const snap = await db.collection("auctionsPublic").doc(id).get();
      if (!snap.exists) return sendJson(res, 404, { error: "Auction not found." });
      const bidsSnap = await db.collection("auctionsPublic").doc(id).collection("publicBids").orderBy("serverTimestamp", "desc").limit(20).get();
      return sendJson(res, 200, { ok: true, auction: { id: snap.id, ...snap.data() }, recentBids: bidsSnap.docs.map(d => d.data()) });
    }

    // --------------------------------------------------------------------------- Customer bid
    const bidMatch = /^\/api\/auctions\/([^/]+)\/bid$/.exec(path);
    if (bidMatch && req.method === "POST") {
      const auctionId = bidMatch[1];
      const customerAuth = await requireCustomerPhone(req);
      const body = await readJsonBody(req);
      const customer = await resolveOrCreateCustomerByPhone(customerAuth.phoneNumber, { source: "website" });
      const idempotencyKey = body.idempotencyKey ? `web:${body.idempotencyKey}` : randomKey("web");
      const result = await placeBid({
        auctionId,
        customerId: customer.id,
        amount: body.amount,
        source: "website",
        idempotencyKey,
        actor: { source: "customer_website", uid: customerAuth.uid }
      });
      if (result.ok && result.previousBidderCustomerId) {
        const outbid = await db.collection("customers").doc(result.previousBidderCustomerId).get();
        if (outbid.exists && outbid.data().notificationPreferences?.outbid !== false) {
          const auctionSnap = await db.collection("auctions").doc(auctionId).get();
          const a = auctionSnap.data();
          sendWhatsAppMessage({
            to: outbid.data().whatsappNumber,
            category: "transactional",
            kind: "text",
            body: `You've been outbid on ${a.auctionNumber} — ${a.title}. Current bid: P${result.bid.amount.toLocaleString()}. Minimum next bid: P${result.minimumNextBid.toLocaleString()}. Reply BID <amount> ON ${a.auctionNumber} to bid again.`
          }).catch(() => {});
        }
      }
      return sendJson(res, result.ok ? 200 : 409, result);
    }

    const watchMatch = /^\/api\/auctions\/([^/]+)\/watch$/.exec(path);
    if (watchMatch && (req.method === "POST" || req.method === "DELETE")) {
      const auctionId = watchMatch[1];
      const customerAuth = await requireCustomerPhone(req);
      const customer = await resolveOrCreateCustomerByPhone(customerAuth.phoneNumber, { source: "website" });
      const watchId = `${auctionId}_${customer.id}`;
      if (req.method === "POST") {
        await db.collection("auctionWatchers").doc(watchId).set({
          auctionId, customerId: customer.id, createdAt: FieldValue.serverTimestamp(), notifyOutbid: true, notifyClosing: true
        });
      } else {
        await db.collection("auctionWatchers").doc(watchId).delete();
      }
      return sendJson(res, 200, { ok: true });
    }

    // -------------------------------------------------------------------------- Admin: auctions
    if (path === "/api/admin/auctions" && req.method === "GET") {
      await requireStaff(req);
      const q = queryParams(url);
      let ref = db.collection("auctions");
      if (q.status) ref = ref.where("status", "==", q.status);
      const snap = await ref.orderBy("createdAt", "desc").limit(200).get();
      return sendJson(res, 200, { ok: true, auctions: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
    }
    if (path === "/api/admin/auctions" && req.method === "POST") {
      const staff = await requireWriteStaff(req);
      const body = await readJsonBody(req);
      const auction = await createAuction(body, { source: "administrator", uid: staff.uid });
      return sendJson(res, 201, { ok: true, auction });
    }

    const adminAuctionMatch = /^\/api\/admin\/auctions\/([^/]+)$/.exec(path);
    if (adminAuctionMatch && req.method === "GET") {
      await requireStaff(req);
      const snap = await db.collection("auctions").doc(adminAuctionMatch[1]).get();
      if (!snap.exists) return sendJson(res, 404, { error: "Auction not found." });
      return sendJson(res, 200, { ok: true, auction: { id: snap.id, ...snap.data() } });
    }
    if (adminAuctionMatch && req.method === "PATCH") {
      const staff = await requireWriteStaff(req);
      const body = await readJsonBody(req);
      const auction = await updateAuctionDraft(adminAuctionMatch[1], body, await auditActorFromStaff(staff));
      return sendJson(res, 200, { ok: true, auction });
    }

    const adminAuctionAction = /^\/api\/admin\/auctions\/([^/]+)\/(publish|pause|resume|cancel|extend|bid)$/.exec(path);
    if (adminAuctionAction && req.method === "POST") {
      const staff = await requireWriteStaff(req);
      const [, auctionId, action] = adminAuctionAction;
      const actor = await auditActorFromStaff(staff);
      const body = await readJsonBody(req);

      if (action === "publish") return sendJson(res, 200, { ok: true, result: await publishAuction(auctionId, actor) });
      if (action === "pause") return sendJson(res, 200, { ok: true, result: await pauseAuction(auctionId, actor, body) });
      if (action === "resume") return sendJson(res, 200, { ok: true, result: await resumeAuction(auctionId, actor) });
      if (action === "cancel") return sendJson(res, 200, { ok: true, result: await cancelAuction(auctionId, actor, body) });
      if (action === "extend") return sendJson(res, 200, { ok: true, result: await extendAuctionManually(auctionId, Number(body.additionalSeconds), actor) });
      if (action === "bid") {
        const result = await placeBid({
          auctionId,
          customerId: body.customerId,
          amount: body.amount,
          source: "admin_manual",
          idempotencyKey: randomKey("admin"),
          actor
        });
        return sendJson(res, result.ok ? 200 : 409, result);
      }
    }

    const bidsListMatch = /^\/api\/admin\/auctions\/([^/]+)\/bids$/.exec(path);
    if (bidsListMatch && req.method === "GET") {
      await requireStaff(req);
      const snap = await db.collection("auctionBids").where("auctionId", "==", bidsListMatch[1]).orderBy("serverTimestamp", "desc").limit(200).get();
      return sendJson(res, 200, { ok: true, bids: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
    }

    // ------------------------------------------------------------------- Admin: payments/collections
    const paymentConfirmMatch = /^\/api\/admin\/payments\/([^/]+)\/confirm$/.exec(path);
    if (paymentConfirmMatch && req.method === "POST") {
      const staff = await requireManager(req);
      const body = await readJsonBody(req);
      const ref = db.collection("payments").doc(paymentConfirmMatch[1]);
      const snap = await ref.get();
      if (!snap.exists) return sendJson(res, 404, { error: "Payment not found." });
      await ref.update({ status: "confirmed", method: body.method || snap.data().method, confirmedByUid: staff.uid, confirmedAt: FieldValue.serverTimestamp() });
      const payment = snap.data();
      await db.collection("winners").doc(payment.winnerId).update({ paymentStatus: "confirmed" });
      await db.collection("auditLog").add({
        entityType: "payment", entityId: paymentConfirmMatch[1], action: "payment_confirmed",
        before: { status: payment.status }, after: { status: "confirmed" },
        actor: { source: "administrator", uid: staff.uid }, createdAt: FieldValue.serverTimestamp()
      });
      return sendJson(res, 200, { ok: true });
    }

    const collectionMatch = /^\/api\/admin\/collections\/([^/]+)\/(ready|collected)$/.exec(path);
    if (collectionMatch && req.method === "POST") {
      const staff = await requireWriteStaff(req);
      const [, collectionId, action] = collectionMatch;
      const ref = db.collection("collections").doc(collectionId);
      const update = action === "ready"
        ? { status: "ready" }
        : { status: "collected", collectedAt: FieldValue.serverTimestamp(), collectedByUid: staff.uid };
      await ref.update(update);
      return sendJson(res, 200, { ok: true });
    }

    // --------------------------------------------------------------------------- Admin: sweep
    if (path === "/api/admin/sweep-auctions" && req.method === "POST") {
      await requireManager(req);
      const results = await sweepExpiredAuctions();
      return sendJson(res, 200, { ok: true, results });
    }
    if (path === "/api/internal/sweep-auctions" && req.method === "POST") {
      requireInternalSecret(req);
      const results = await sweepExpiredAuctions();
      return sendJson(res, 200, { ok: true, results });
    }

    // --------------------------------------------------------------- Admin: templates/campaigns
    if (path === "/api/admin/templates" && req.method === "GET") {
      await requireStaff(req);
      const snap = await db.collection("messageTemplates").orderBy("updatedAt", "desc").get();
      return sendJson(res, 200, { ok: true, templates: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
    }
    if (path === "/api/admin/templates" && req.method === "POST") {
      const staff = await requireManager(req);
      const body = await readJsonBody(req);
      const now = FieldValue.serverTimestamp();
      const ref = await db.collection("messageTemplates").add({ ...body, metaStatus: body.metaStatus || "draft", createdByUid: staff.uid, createdAt: now, updatedAt: now });
      return sendJson(res, 201, { ok: true, id: ref.id });
    }

    if (path === "/api/admin/campaigns" && req.method === "GET") {
      await requireStaff(req);
      const snap = await db.collection("campaigns").orderBy("createdAt", "desc").limit(100).get();
      return sendJson(res, 200, { ok: true, campaigns: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
    }
    if (path === "/api/admin/campaigns" && req.method === "POST") {
      const staff = await requireManager(req);
      const body = await readJsonBody(req);
      const ref = db.collection("campaigns").doc();
      const now = FieldValue.serverTimestamp();
      await ref.set({
        name: body.name, auctionIds: body.auctionIds || [], segment: body.segment || { type: "all" },
        templateId: body.templateId, status: "draft", scheduledAt: body.scheduledAt || null, sentAt: null,
        stats: { targeted: 0, sent: 0, delivered: 0, read: 0, failed: 0, bidsGenerated: 0 },
        createdByUid: staff.uid, createdAt: now
      });
      return sendJson(res, 201, { ok: true, id: ref.id });
    }
    const campaignSendMatch = /^\/api\/admin\/campaigns\/([^/]+)\/send$/.exec(path);
    if (campaignSendMatch && req.method === "POST") {
      const staff = await requireManager(req);
      const result = await sendCampaignNow(campaignSendMatch[1], staff);
      return sendJson(res, 200, { ok: true, result });
    }

    // ------------------------------------------------------------------------------ Audit feed
    if (path === "/api/admin/activity" && req.method === "GET") {
      await requireStaff(req);
      const snap = await db.collection("auditLog").orderBy("createdAt", "desc").limit(200).get();
      return sendJson(res, 200, { ok: true, activity: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
    }

    // ------------------------------------------------------------------------------- WhatsApp
    if (path === "/api/whatsapp/webhook" && req.method === "GET") {
      const result = verifyWebhookSubscription(queryParams(url));
      if (!result.ok) return sendJson(res, 403, { error: "Verification failed." });
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(result.challenge);
      return true;
    }
    if (path === "/api/whatsapp/webhook" && req.method === "POST") {
      const raw = await readRawBody(req);
      const signatureValid = verifySignature(raw, req.headers["x-hub-signature-256"]);
      let body;
      try {
        body = JSON.parse(raw.toString("utf8"));
      } catch {
        body = {};
      }
      await db.collection("webhookEvents").add({
        provider: "meta_whatsapp", eventType: body.object || "unknown", signatureValid,
        rawBodyHash: raw.length, receivedAt: FieldValue.serverTimestamp(), processed: false, error: signatureValid ? null : "invalid_signature"
      });
      if (!signatureValid) return sendJson(res, 401, { error: "Invalid signature." });

      const events = extractInboundMessages(body);
      for (const event of events) {
        if (event.statusUpdate) {
          await recordDeliveryStatus({ messageId: event.messageId, status: event.status });
          continue;
        }
        const { isNew, messageDocId } = await recordInboundMessage(event);
        if (!isNew) continue; // duplicate webhook delivery — already processed, do nothing
        try {
          await handleInboundAuctionMessage({ messageId: event.messageId, from: event.from, text: event.text, buttonReply: event.buttonReply, listReply: event.listReply });
          await markInboundProcessed(messageDocId, { ok: true });
        } catch (error) {
          await markInboundProcessed(messageDocId, { ok: false, error: error.message });
        }
      }
      return sendJson(res, 200, { ok: true });
    }

    // Demo-mode only: simulate an inbound WhatsApp message without a real webhook. Disabled
    // whenever the provider is actually live, regardless of caller.
    if (path === "/api/whatsapp/simulate-inbound" && req.method === "POST") {
      if (isLive) return sendJson(res, 404, { error: "Not available in live mode." });
      const body = await readJsonBody(req);
      const messageId = randomKey("sim");
      const { isNew, messageDocId } = await recordInboundMessage({
        messageId, from: body.from, text: body.text, type: "text", raw: body, buttonReply: body.buttonReply, listReply: body.listReply
      });
      if (isNew) {
        await handleInboundAuctionMessage({ messageId, from: body.from, text: body.text, buttonReply: body.buttonReply, listReply: body.listReply });
        await markInboundProcessed(messageDocId, { ok: true });
      }
      return sendJson(res, 200, { ok: true });
    }

    if (path === "/api/whatsapp/opt-out" && req.method === "POST") {
      const body = await readJsonBody(req);
      await setOptOut(body.phone, { optedOut: !!body.optedOut, source: body.source || "manual" });
      return sendJson(res, 200, { ok: true });
    }

    return false;
  } catch (error) {
    if (error instanceof AuthError) return sendJson(res, error.status, { error: error.message });
    if (error.message && /not found|must be after|required|Cannot |Only /.test(error.message)) {
      return sendJson(res, 400, { error: error.message });
    }
    await db.collection("syncJobs").add({
      kind: "auction_api_error", status: "failed",
      payload: { message: error.message, stack: error.stack, path },
      createdAt: FieldValue.serverTimestamp()
    }).catch(() => {});
    return sendJson(res, 500, { error: "Internal error." });
  }
}

async function sendCampaignNow(campaignId, staff) {
  const ref = db.collection("campaigns").doc(campaignId);
  const snap = await ref.get();
  if (!snap.exists) throw new Error("Campaign not found.");
  const campaign = snap.data();
  if (campaign.status === "sent" || campaign.status === "sending") {
    throw new Error("Campaign has already been sent or is currently sending.");
  }
  await ref.update({ status: "sending" });

  const templateSnap = await db.collection("messageTemplates").doc(campaign.templateId).get();
  const template = templateSnap.exists ? templateSnap.data() : null;

  // Filtered in-memory rather than via a Firestore `where("optInStatus", "!=", "opted_out")`
  // query: Firestore's `!=` silently excludes documents missing the field entirely, which would
  // make brand-new contacts (created before ever being sent a marketing message) invisible to
  // every campaign even though they're not actually opted out.
  let recipientDocs = [];
  if (campaign.segment?.type === "all") {
    const allContacts = await db.collection("whatsappContacts").get();
    recipientDocs = allContacts.docs.filter(d => d.data().optInStatus !== "opted_out");
  }

  const stats = { targeted: recipientDocs.length, sent: 0, delivered: 0, read: 0, failed: 0, bidsGenerated: 0 };
  const seen = new Set();
  for (const doc of recipientDocs) {
    const phone = doc.id;
    if (seen.has(phone)) continue; // de-dupe within a single send, protects against double-submission
    seen.add(phone);
    const recipientRef = db.collection("campaignRecipients").doc();
    try {
      const result = await sendWhatsAppMessage({
        to: phone,
        category: "marketing",
        kind: template?.metaTemplateName ? "template" : "text",
        template: template?.metaTemplateName ? { name: template.metaTemplateName, language: { code: template.language || "en" } } : undefined,
        renderedText: template?.bodyText,
        campaignId
      });
      if (result.skipped) {
        await recipientRef.set({ campaignId, whatsappContactId: phone, status: `skipped_${result.reason}`, outboundMessageId: null, error: null });
        continue;
      }
      await recipientRef.set({ campaignId, whatsappContactId: phone, status: "sent", outboundMessageId: result.outboundMessageId, error: null });
      stats.sent += 1;
    } catch (error) {
      await recipientRef.set({ campaignId, whatsappContactId: phone, status: "failed", outboundMessageId: null, error: error.message });
      stats.failed += 1;
    }
  }

  await ref.update({ status: "sent", sentAt: FieldValue.serverTimestamp(), stats });
  await db.collection("auditLog").add({
    entityType: "campaign", entityId: campaignId, action: "campaign_sent",
    before: { status: "draft" }, after: { status: "sent", stats },
    actor: { source: "administrator", uid: staff.uid }, createdAt: FieldValue.serverTimestamp()
  });
  return stats;
}

export { parseIntent };
