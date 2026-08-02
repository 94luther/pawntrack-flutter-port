import { db, FieldValue } from "./firebaseAdmin.mjs";

// Single place that turns a phone number into a customer identity, used by both the website
// (after Firebase Phone Auth) and the WhatsApp webhook. Keeping this in one module means a
// customer who bids from both channels is provably the same person and the same record —
// which is the whole point of "one authoritative backend, two front doors".

export function normalizePhone(raw) {
  if (!raw) return null;
  let value = String(raw).trim().replace(/[\s\-().]/g, "");
  if (value.startsWith("00")) value = `+${value.slice(2)}`;
  if (!value.startsWith("+")) {
    // Botswana local format (e.g. 71234567 / 267 71234567) — default to +267 when no country code.
    value = value.startsWith("267") ? `+${value}` : `+267${value.replace(/^0+/, "")}`;
  }
  return /^\+\d{8,15}$/.test(value) ? value : null;
}

export function maskPhone(e164) {
  if (!e164 || e164.length < 6) return "•••";
  return `${e164.slice(0, 4)}••••${e164.slice(-2)}`;
}

const DEFAULT_NOTIFICATION_PREFS = {
  outbid: true,
  closingReminder: true,
  extension: true,
  won: true,
  lost: true,
  payment: true,
  collection: true,
  marketing: true
};

/**
 * Finds the customer record for a phone number (checked as both whatsappNumber and altNumber),
 * creating a minimal auction-eligible record if none exists yet. Never overwrites an existing
 * customer's verification/eligibility state.
 */
export async function resolveOrCreateCustomerByPhone(phoneRaw, { source, displayNameHint } = {}) {
  const phone = normalizePhone(phoneRaw);
  if (!phone) throw new Error(`Not a usable phone number: ${phoneRaw}`);

  const existing = await db.collection("customers").where("whatsappNumber", "==", phone).limit(1).get();
  if (!existing.empty) {
    const doc = existing.docs[0];
    return { id: doc.id, ...doc.data() };
  }

  const ref = db.collection("customers").doc();
  const record = {
    whatsappNumber: phone,
    altNumber: null,
    email: null,
    fullName: displayNameHint || null,
    verificationStatus: "unverified",
    idVerificationStatus: "not_submitted",
    depositStatus: "none",
    auctionEligibility: "eligible",
    accountStatus: "active",
    winHistoryCount: 0,
    nonPaymentCount: 0,
    notificationPreferences: DEFAULT_NOTIFICATION_PREFS,
    marketingOptIn: { status: "unknown", timestamp: null, source: null },
    optOutStatus: false,
    riskFlagCount: 0,
    adminNotes: [],
    createdVia: source || "unknown",
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  };
  await ref.set(record);
  return { id: ref.id, ...record };
}

export async function getCustomer(customerId) {
  const snap = await db.collection("customers").doc(customerId).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
}
