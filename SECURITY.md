# Security

## What was insecure before this session

- **Firestore rules allowed any signed-in user to read and write every collection.** There was no
  role check at all — a Firebase Auth account of any kind (not necessarily a staff account) had
  full read/write access to `customers`, `loans`, `items`, financial data, everything. Because the
  auction system didn't exist yet, this predates auctions entirely; it was a pre-existing hole in
  the PawnTrack ledger's rules.
- **Storage rules had the same shape**: any signed-in user could read/write customer photos, ID
  photos, item photos.
- **The Node backend (`server/googleSheetsFirestoreBridge.mjs`) had zero authentication on any
  route.** `/api/sheet-batch-update`, `/api/inventory-sale`, `/api/whatsapp-reminder`,
  `/api/upload/*`, `/api/sheet-data`, `/api/import/sheets-to-firestore` — every one of these
  accepted requests from any client with no credential check whatsoever. Anyone who found the API
  base URL could mutate loan/inventory data.
- There was no live-auction system, so by definition no bid engine, no idempotency, no webhook
  signature verification, no rate limiting existed to be insecure or secure — those are all new
  surface area introduced in this build, described below.

## What changed

### Firestore and Storage rules — role-gated, deny-by-default

`app/firestore.rules` and `app/storage.rules` were rewritten from "any signed-in user" to a real
role check: every rule resolves the caller's role via `get()`/`firestore.get()` on
`staffUsers/{uid}.role`, and only `owner`/`manager`/`staff`/`viewer` pass `isStaff()` (with
narrower `isReadWriteStaff()`/`isManagerOrOwner()`/`isOwner()` checks for write-sensitive
collections). Every collection that holds a bid, a balance, a payment state, or a customer's
identity is `allow write: if false` for **every** client, staff included — only the backend's
Firebase Admin SDK credential (which bypasses security rules by design) can write it, so a bid,
payment confirmation, or winner record can never be forged from a compromised or malicious
browser. The final rule in both files is an explicit catch-all denying read and write on anything
not listed above it — adding a new collection now requires a deliberate rule, not an oversight
that silently inherits open access.

The one deliberate public exception is the `auctionsPublic` projection (`allow read: if true`) —
see `ARCHITECTURE.md` §5 for why that's safe: it contains no reserve price and no customer
identity by construction, not by rule-level filtering.

### Backend auth middleware (`server/lib/auth.mjs`)

- `requireStaff(req, minRoles)` — verifies a Firebase ID token, loads `staffUsers/{uid}.role`,
  rejects (`401`) if there's no valid token and (`403`) if the account has no staff role or the
  role isn't in `minRoles`. `requireWriteStaff`/`requireManager`/`requireOwner` are the same check
  with progressively narrower role sets.
- `requireCustomerPhone(req)` — verifies a Firebase ID token and requires a verified
  `phone_number` claim (Phone Auth). Deliberately a separate function from `requireStaff` so a
  customer token — which has no staff role — can never be mistaken for admin access, and vice
  versa.
- `requireInternalSecret(req)` — a shared-secret check (`x-internal-secret` header against
  `INTERNAL_SWEEP_SECRET`) for the one server-to-server route (`/api/internal/sweep-auctions`)
  that isn't called by a browser at all, meant for Cloud Scheduler. Never accept this header from
  a browser-originated request.
- Every new auction/WhatsApp/admin route in `auctionRoutes.mjs` calls one of these before touching
  data. The pre-existing bridge routes (loan/inventory sync) now also require
  `requireStaff`/`requireWriteStaff` — closing the zero-auth hole described above, even though
  that's not "auction" functionality per se; it was in scope because it was a real, exploitable
  gap found during this work.

### Server-authoritative bids

Every rule in `ARCHITECTURE.md` §3 is a security property, not just a correctness one: because the
client can never write `auctions.currentBid`/`closeAt`/`status` directly, there is no client-side
input that can forge a winning bid, extend an auction's close time, or fake a win — the only way
to affect any of that is to have `placeBid()` accept a bid, which independently re-validates
amount, timing, and eligibility server-side regardless of what the client believed was true.

### WhatsApp webhook signature verification

Every inbound webhook POST is checked against `X-Hub-Signature-256` (HMAC-SHA256 over the raw
request body, keyed with `WHATSAPP_APP_SECRET`, timing-safe compare via `crypto.timingSafeEqual`)
before it's treated as real. A failed check is logged to `webhookEvents` with
`signatureValid: false` and the request is rejected (`401`) without being processed — an attacker
who doesn't know the app secret cannot inject fake inbound WhatsApp messages (and therefore cannot
inject fake bids through that channel) even if they know the webhook URL.

### Idempotency (two independent layers)

1. **`inboundMessages`** — doc ID is the WhatsApp/Meta message ID, written inside a transaction
   that also reads it first. A redelivered webhook (Meta retries on timeout) is a guaranteed
   no-op at this layer.
2. **`idempotencyKeys`** inside `placeBid()`'s own transaction — doc ID is the caller-supplied
   idempotency key (`web:<uuid>` from the website, `wa:<meta-message-id>` from WhatsApp). A retry
   at the HTTP layer (a website request retried after a dropped connection) replays the original
   outcome instead of creating a second bid.

Together these mean neither a flaky client connection nor a duplicate webhook delivery can ever
result in a double-accepted bid.

### Rate limiting

`placeBid()` tracks attempts per customer in a 60-second rolling window
(`rateLimitCounters/bid_{customerId}`) and rejects (`rate_limited`) past 20 attempts in that
window — this bounds both accidental retry storms and a deliberate attempt to hammer the bid
endpoint. Separately, `whatsapp.mjs` enforces a per-contact daily cap
(`WHATSAPP_MAX_MARKETING_PER_DAY`, default 2) on `category: "marketing"` sends, independent of
whatever limits Meta itself applies, so a bug or bad campaign segment can't spam a customer.

## Known limitation, flagged (not silently left undocumented)

**Storage download-token URLs bypass security rules by design.** This is called out directly in
`app/storage.rules`'s own comment:

> Firebase's `getDownloadURL()` token mechanism grants access to anyone holding the token URL
> regardless of these rules (the token itself is the authorization). That is a pre-existing
> property of the customer/ID/item photo upload flow this project already had — not something
> introduced here.

In practice: once a `customer-photo`/`id-photo`/`item-photo` file has a download token generated
(which the existing, pre-existing KYC upload flow does), anyone who obtains that token URL — by
having it leaked, logged, or shared — can view the file, irrespective of what the Storage rules
say, because the token itself is the auth check, not a rule evaluation. Storage rules still matter
as defense-in-depth against someone guessing/enumerating a bucket path directly without a token,
which is why they were tightened from "any signed-in user" to a real staff role anyway.

This is why the auction system's own new sensitive uploads (`payment-proof`, `dispute-evidence`,
`verification-documents`) were deliberately **not** built on the download-token pattern —
`app/storage.rules` denies all client read/write on those paths outright (`allow read, write: if
false`), and access is meant to go through short-lived signed URLs the backend generates on
request instead. The pre-existing KYC photo flow (`customer-photo`, `id-photo`, `item-photo`)
still uses the token pattern and was out of scope to redesign in this session — it's flagged here
explicitly as a follow-up: migrating those paths to the same signed-URL pattern would close this
gap for KYC documents too, at the cost of reworking however the Flutter app currently displays
those images (it currently expects a permanent `getDownloadURL()` string, not a short-lived
signed URL it would need to refresh).

## Suggested next hardening steps (not yet done)

- Migrate `customer-photo`/`id-photo`/`item-photo` off permanent download tokens (see above).
- Add automated tests specifically for `requireStaff`/`requireCustomerPhone`/`requireInternalSecret`
  rejection paths (a non-admin calling an admin route, a missing/expired token, a wrong internal
  secret) — see `TESTING.md`, currently marked not yet covered.
- Consider Firebase App Check on both new web apps once traffic is real, as defense-in-depth
  against non-browser clients hitting the public `/api/auctions` routes directly at volume.
- Revisit whether `staffUsers` role lookups (a Firestore `get()` on every rule evaluation and every
  `requireStaff` call) should move to custom claims if a Cloud Functions deployment is ever added
  to this stack, for lower read cost — noted as a possible future change in the rules file itself.
