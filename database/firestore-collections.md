# Firestore Data Model

PawnTrack stores operational data in Firestore and mirrors important changes to Google Sheets.
The live-auction system (website + WhatsApp) adds a second layer of collections below. All of it
lives in the same Firestore database (`lastresort-2b8b1`, default database) — there is no second
database and no Google Sheet involved in auctions.

## Primary Collections (existing PawnTrack ledger)

- `customers`: borrower identity, Omang, contact details, address, and photo URLs. Extended (see
  below) with WhatsApp/auction identity fields.
- `loans`: pawn/loan terms, balances, due dates, extension counts, risk score, and source sheet row metadata.
- `items`: pawned item details, serial/IMEI, proof metadata, testing checklist, storage location, and photo URLs.
- `repayments`: repayment events linked to source loan rows.
- `inventory`: available or sold inventory records.
- `sales`: sale events and actual profit.
- `riskScores`: score snapshots and reasons.
- `staffUsers`: staff records. Extended with `role` (see Roles below).
- `auditLog`: transaction edits, corrections, forfeitures, and sync-affecting actions. Extended
  with a mandatory `actor.source` tag (see Audit trail below).
- `whatsappMessages`: legacy one-off reminder records created by the old `wa.me` link flow.
  Superseded for auctions by `outboundMessages` below; left as-is for the existing loan-reminder
  feature.
- `voiceCommands`: command transcripts and parsed actions (dictation, unrelated to auctions).
- `syncJobs`: Firestore-to-Google-Sheets sync attempts and error log.
- `sheetSnapshots`: canonical sheet-shaped payload used for Flutter compatibility.
- `storageUploads`: Cloud Storage file metadata and download URLs.

## Customer record — fields added for auctions

`customers/{customerId}` gains:

```
whatsappNumber: string (E.164, normalized, unique — primary WhatsApp identity)
altNumber: string | null
email: string | null
verificationStatus: "unverified" | "basic" | "enhanced"
idVerificationStatus: "not_submitted" | "pending" | "verified" | "rejected"
depositStatus: "none" | "held" | "refunded"
auctionEligibility: "eligible" | "restricted" | "blocked"
accountStatus: "active" | "suspended" | "blocked"
winHistoryCount: number
nonPaymentCount: number
notificationPreferences: {
  outbid: bool, closingReminder: bool, extension: bool, won: bool, lost: bool,
  payment: bool, collection: bool, marketing: bool
}
marketingOptIn: { status: "opted_in" | "opted_out" | "unknown", timestamp, source }
optOutStatus: bool
riskFlagCount: number          // denormalized count, source of truth is `riskFlags` collection
adminNotes: [{ text, byUid, createdAt }]
```

Public bid displays never expose `customers` documents directly to other bidders — see
`bidderDisplayId` on `auctionBids` below.

## Auction collections (new)

### `auctions`

One document per lot.

```
auctionNumber: "LR-A-0001"           // human-facing, sequential, immutable
title, description, conditionSummary, category, branch: "Gaborone Main" | "Tlokweng"
images: [{ url, storagePath, order }]
videoUrl: string | null
linkedLoanId: string | null          // set when the lot is a lapsed pledge
linkedItemId: string | null
startingPrice: number                // whole Pula, matches existing moneyFormat (0 decimals)
reserveEnabled: bool
reservePrice: number | null          // never exposed to bidders directly — only "reserve met" bool
minIncrement: number
currentBid: number                   // AUTHORITATIVE — written only by the backend bid engine
currentBidderId: string | null
bidCount: number
uniqueBidderCount: number
openAt: Timestamp
closeAt: Timestamp                   // AUTHORITATIVE — mutated only by the anti-sniping extension path
originalCloseAt: Timestamp           // immutable, for "extended from" display
status: "draft" | "scheduled" | "live" | "extended" | "closed" | "cancelled" | "sold" | "reserve_not_met"
antiSniping: {
  enabled: bool, triggerWindowSeconds: number, extensionSeconds: number,
  maxCumulativeExtensionSeconds: number | null, notifyOnExtension: bool,
  cumulativeExtensionSeconds: number
}
verification: {
  requiredTier: "none" | "basic" | "enhanced",
  depositRequired: bool, depositType: "none" | "fixed" | "percentage",
  depositAmount: number | null, depositPercentage: number | null
}
winnerCustomerId: string | null
winningBidId: string | null
paymentDeadline: Timestamp | null
createdBy: { source, uid }
publishedAt: Timestamp | null
cancelledReason: string | null
demo: bool                           // true only for seeded demo-mode lots; never mixed with live data
createdAt, updatedAt
```

Only the backend (Firebase Admin SDK) ever writes `currentBid`, `closeAt`, `status`, `winnerCustomerId`,
`winningBidId`. Admin-editable fields (title, images, description, schedule before publish, etc.) go
through the same backend so every change is audited — the Flutter admin app does not write this
collection directly.

### `auctionBids`

Append-only. A bid document is never edited or deleted once written — corrections happen by adding
a new record and flagging the old one via `auditLog`, never by mutating history.

```
auctionId, auctionNumber
customerId
bidderDisplayId: "Bidder #4"          // stable per-auction masked identifier, safe to show publicly
amount: number
status: "accepted" | "rejected"
rejectReason: string | null           // e.g. "below_minimum", "auction_closed", "duplicate", "ineligible"
source: "website" | "whatsapp" | "admin_manual"
idempotencyKey: string                 // "web:<uuid>" or "wa:<meta-message-id>"
serverTimestamp: Timestamp              // AUTHORITATIVE ordering — server clock only, never client-supplied
clientSubmittedAt: Timestamp | null     // informational only, never trusted for ordering or validation
resultingCurrentBid: number
triggeredExtension: bool
```

### `idempotencyKeys`

Doc ID *is* the idempotency key (`web:<uuid>` from the website's request, `wa:<meta-message-id>` from
WhatsApp). Existence of this doc is checked and written inside the *same* Firestore transaction as
the bid write, which is what makes retries and duplicate webhook deliveries safe.

```
key, auctionId, bidId | null, outcome: "accepted" | "rejected" | "duplicate", createdAt
```

### `auctionWatchers`

```
auctionId, customerId, createdAt, notifyOutbid: bool, notifyClosing: bool
```

### `auctionExtensions`

Audit trail of every anti-sniping extension (separate from `auctionBids` so the extension history is
easy to show on its own in the admin UI and the customer countdown).

```
auctionId, previousCloseAt, newCloseAt, triggeringBidId, extensionSeconds, createdAt
```

### `winners`

```
auctionId, customerId, bidId, winningAmount, reserveMet: bool
paymentStatus: "pending" | "proof_submitted" | "under_review" | "confirmed" | "failed" | "expired" | "refunded"
collectionStatus: "pending" | "ready" | "collected" | "overdue"
paymentDeadline, adminNotes, createdAt
```

### `deposits`

```
customerId, auctionId | null, type: "none" | "fixed" | "percentage", amount
status: "required" | "paid" | "waived" | "refunded"
proofUrl | null, confirmedByUid | null, createdAt
```

### `payments`

```
winnerId, auctionId, customerId, amount
method: "bank_transfer" | "cash" | "orange_money" | "other"
status: "pending" | "proof_submitted" | "under_review" | "confirmed" | "failed" | "expired" | "refunded"
proofUrl | null, reference, confirmedByUid | null, confirmedAt | null, createdAt
```

A payment is never marked `confirmed` automatically — only a signed-in admin action sets that status.
Sending payment instructions never changes this field.

### `collections`

```
winnerId, auctionId, customerId, branch
status: "pending" | "ready" | "collected" | "overdue"
scheduledAt | null, collectedAt | null, collectedByUid | null, notes
```

### `disputes`

```
ticket, customerId, auctionId | null, category, description, photoUrls
status: "open" | "in_review" | "resolved"
assignedToUid | null, resolution | null, createdAt, resolvedAt | null
```

### `riskFlags`

```
customerId, type, reason, severity: "low" | "medium" | "high"
createdByUid | "amy" | "system", createdAt, resolved: bool
```

## WhatsApp collections (new)

### `whatsappContacts`

Doc ID is the normalized E.164 phone number.

```
customerId | null                     // linked once matched to a customer record
displayName | null
optInStatus: "opted_in" | "opted_out" | "unknown"
optInSource, optInTimestamp, optOutTimestamp | null
lastInboundAt, lastOutboundAt
conversationState: { pendingDisambiguation: [...], lastIntent, updatedAt }
```

### `messageTemplates`

```
name, category, metaTemplateName | null
metaStatus: "draft" | "submitted" | "approved" | "rejected"
language, bodyText, variables: [...], buttons: [...]
createdByUid, createdAt, updatedAt
```

### `campaigns`

```
name, auctionIds: [...], segment: { type: "all" | "tag" | "list", value }
templateId, status: "draft" | "scheduled" | "sending" | "sent" | "cancelled"
scheduledAt | null, sentAt | null
stats: { targeted, sent, delivered, read, failed, bidsGenerated }
createdByUid, createdAt
```

### `campaignRecipients`

```
campaignId, whatsappContactId
status: "queued" | "sent" | "delivered" | "read" | "failed" | "skipped_opted_out" | "skipped_duplicate"
outboundMessageId | null, error | null
```

### `outboundMessages`

```
whatsappContactId, campaignId | null
kind: "template" | "session" | "interactive"
templateName | null, body
providerMessageId | null
status: "queued" | "sent" | "delivered" | "read" | "failed"
error | null, createdAt, sentAt | null
```

### `inboundMessages`

Doc ID is the WhatsApp/Meta message ID — this alone gives natural inbound idempotency in addition to
the `idempotencyKeys` check inside the bid transaction.

```
whatsappContactId, from, body, type: "text" | "interactive" | "button" | "image" | "unknown"
rawPayload, receivedAt, processed: bool, processingResult | null
```

### `webhookEvents`

```
provider: "meta_whatsapp", eventType, signatureValid: bool
rawBodyHash, receivedAt, processed: bool, error | null
```

## `systemConfig/global`

Single document holding tunables so anti-sniping windows, deposit defaults, and rate limits are
configurable without a redeploy:

```
auction: { defaultMinIncrementPercent, defaultAntiSnipingWindowSeconds, defaultExtensionSeconds, defaultMaxCumulativeExtensionSeconds }
whatsapp: { maxMessagesPerContactPerDay, businessHoursStart, businessHoursEnd }
legal: { termsUrl, privacyUrl, dataRetentionDays }
```

## Roles (`staffUsers/{uid}.role`)

`owner` | `manager` | `staff` | `viewer`. Firestore security rules read this document directly
(`get()`) rather than relying on custom claims, since there is no Cloud Functions deployment in this
stack to mint claims. See `app/firestore.rules` for the exact permission matrix.

## Audit trail

Every mutation across the collections above writes one `auditLog` entry with:

```
entityType, entityId, action, before, after, createdAt
actor: { source: "customer_website" | "customer_whatsapp" | "administrator" | "automated_process" | "amy" | "n8n" | "backend_system", uid | whatsappNumber | null }
```

`source` is what powers the admin activity feed's "who/what did this" column. `n8n` is listed only
for historical compatibility with the pre-existing loan-reminder flow — the auction system never
routes through it.
