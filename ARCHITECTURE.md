# Architecture — Last Resort Auctions

How the live-auction system fits together, why it's shaped the way it is, and the invariants
that keep bids trustworthy. See `HANDOVER.md` for project history and `database/firestore-collections.md`
for the full data model.

## 1. System diagram, in words

Three front doors, one authoritative backend, one database:

```
                       +----------------------------+
   Customer's browser  |                            |
   web/customer-site -->                            |
                       |                            |
   Staff's browser     |     Node backend           |        +-------------------+
   web/admin-console -->   (server/lib/*.mjs,        |------->|  Firestore         |
                       |    mirrored apphosting/lib) |        |  lastresort-2b8b1  |
   Meta WhatsApp        |                            |        +-------------------+
   Cloud API webhook -->|                            |
                       +----------------------------+
                              ^
                              |  outbound sends (Graph API)
                              v
                        Meta WhatsApp Cloud API
```

- **`web/customer-site`** — public live-auction website. Reads `auctionsPublic` directly from
  Firestore for real-time display (cheap, no backend round-trip for every countdown tick), but
  every state change (bid, watch/unwatch) goes through the backend's REST API. It never writes
  Firestore directly.
- **`web/admin-console`** — staff console. Reads a handful of staff-only collections directly
  (`staffUsers` for role lookup, `payments`/`collections` for listings the backend doesn't expose
  a GET for yet) because `app/firestore.rules` allows staff reads and denies all client writes on
  those collections — so a direct read is safe, and every mutation still only happens through
  `/api/admin/**`.
- **WhatsApp (Meta Cloud API)** — inbound messages arrive as a webhook POST to
  `/api/whatsapp/webhook`; outbound messages (Amy's replies, broadcasts) go out through the Graph
  API. See `WHATSAPP_SETUP.md`.
- **The Node backend** (`server/lib/*.mjs`) is the only thing in the system with a Firebase Admin
  SDK credential, which is what makes it the only writer of every authoritative collection —
  Admin SDK access bypasses Firestore/Storage security rules entirely, and those rules deny
  client writes on every collection that matters (see `SECURITY.md`). Nothing else — not the
  customer's browser, not the admin console, not WhatsApp itself, not Amy's own text parser — is
  ever trusted to decide whether a bid wins, what the current price is, or when an auction closes.

## 2. Two deploy targets, kept identical

`server/` (Cloud Run) and `apphosting/` (Firebase App Hosting) both contain a full, working copy
of the backend — same `lib/*.mjs`, same `googleSheetsFirestoreBridge.mjs` logic. There is no
shared code path between them: Cloud Run's Docker build context (`server/Dockerfile`) only sees
`server/`, and Firebase App Hosting's `rootDir: apphosting` in the root `firebase.json` only sees
`apphosting/`. Whenever `server/lib/*.mjs` changes, the same files are copied byte-for-byte into
`apphosting/lib/`.

This exists because both deploy paths were already present in the repo before this system was
built (per `HANDOVER.md` §4), and picking one to retire wasn't confirmed with Luther mid-session.
Git history suggests classic Hosting + Cloud Run (`server/`, wired through `app/firebase.json`'s
`/api/**` rewrite to a Cloud Run service named `pawntrack-api`) is the one meant to stay primary —
see `DEPLOYMENT.md` for the concrete recommendation and deploy steps for both. Running both in
production at once is not a target state; it's a transitional state that should end with one
retired.

## 3. The bid engine's transaction guarantees

`server/lib/auctionEngine.mjs`'s `placeBid()` is the single code path allowed to change
`auctions.currentBid`, `auctions.closeAt`, `auctions.status`, or create an `auctionBids` record.
Every bid — from the website, from WhatsApp (via Amy), or from an admin's manual entry — funnels
through this one function, and every read and write it does happens inside one Firestore
transaction per bid attempt. That transaction is what makes the following true simultaneously:

- **Idempotent.** The transaction's first read is `idempotencyKeys/{idempotencyKey}`. If that doc
  already exists, the original outcome is returned verbatim and nothing else is written — a
  website retry after a dropped connection, or Meta redelivering the same webhook, can never
  create a second bid or double-charge anything.
- **Serialized per auction.** Firestore transactions retry automatically on write conflicts. Two
  bids landing on the same lot at the same instant cannot both read the same `currentBid` and
  both succeed — whichever transaction commits first raises the price, and the other's retry
  re-reads the new price and is evaluated against it. If both bids were for the identical amount,
  the loser is correctly rejected as below the (now higher) minimum — that's correct auction
  behavior, not a race condition.
- **Every attempt is recorded, not just wins.** Both the accept path and every `reject(...)` path
  write an `auctionBids` document with `status: "accepted"` or `"rejected"` plus a `rejectReason`
  — full bid-attempt history, not just a log of successful bids.
- **Rejects, in order, on:** rate limit (20 bid attempts per rolling 60s per customer), auction
  not found / not open / not started / closed, customer suspended / ineligible, verification tier
  too low, deposit required but not paid, invalid amount, amount below the current minimum
  (`currentBid + minIncrement`, or `startingPrice` if no bids yet).
- **Never trusts client time.** Every deadline check compares `Timestamp.now()` (server clock)
  against `auction.closeAt` (server-written). A client-submitted timestamp (`clientSubmittedAt`)
  is stored for information only and never used for ordering or validation.
- **One transaction writes everything an accepted bid touches**: the `auctionBids` record, the
  `auctions` document (`currentBid`, `currentBidderId`, `bidCount`, `uniqueBidderCount`, possibly
  `closeAt`/`status` from an anti-sniping extension), the `auctionsPublic` projection (see §5),
  the `auctionsPublic/{id}/publicBids` subcollection, an `auctionExtensions` record if the bid
  triggered one, the `idempotencyKeys` outcome, and an `auditLog` entry — all atomically, or none
  of it.

`closeAuction()` (reserve check, winner/payment/collection record creation) and
`sweepExpiredAuctions()` (finds auctions past `closeAt` and closes them) are separate, simpler
transactions — see `OPERATIONS_RUNBOOK.md` for how the sweep is meant to be scheduled.
Importantly, `placeBid()` independently refuses any bid where `now >= closeAt`, regardless of
whether the sweep has run yet — a delayed or missed sweep can never let a late bid win; it only
delays winner/payment record creation and notifications.

## 4. Anti-sniping algorithm

Configured per auction (`auctions.antiSniping`): `enabled`, `triggerWindowSeconds`,
`extensionSeconds`, `maxCumulativeExtensionSeconds`, `notifyOnExtension`, and a running
`cumulativeExtensionSeconds` counter.

On every accepted bid, `computeExtension()` runs:

1. If anti-sniping is disabled, or the bid landed more than `triggerWindowSeconds` before the
   current `closeAt`, no extension happens.
2. Otherwise, the new close time is **the bid's own server timestamp plus `extensionSeconds`** —
   deliberately *not* `closeAt + extensionSeconds`. Extending from the bid's own timestamp means a
   bid landing right at the start of the trigger window and a bid landing one second before close
   both push the deadline out by the same fixed amount from when they happened, rather than
   compounding off an already-extended close time.
3. The result is capped at `originalCloseAt + maxCumulativeExtensionSeconds` (the *original*,
   pre-extension close time — so the cap is a fixed ceiling, not a moving target). If the current
   `closeAt` is already at or past that cap, no further extension is applied. If the computed new
   close time would exceed the cap, it's clamped down to exactly the cap.
4. A qualifying extension also flips `auctions.status` to `"extended"`, increments
   `antiSniping.cumulativeExtensionSeconds`, and writes an `auctionExtensions` audit record
   (`previousCloseAt`, `newCloseAt`, `triggeringBidId`, `extensionSeconds`) — kept separate from
   `auctionBids` so the admin console and customer countdown can show "this auction was extended"
   history on its own.

This is the same logic whether the triggering bid came from the website, WhatsApp, or an admin's
manual bid — there's no separate anti-sniping path per channel.

## 5. The public-projection pattern (`auctions` vs `auctionsPublic`)

Two representations of every auction exist:

- **`auctions/{id}`** — the full, authoritative document. Staff-only read (`app/firestore.rules`);
  contains the reserve price, the real `currentBidderId` (a `customers` doc reference), internal
  notes, and every other field in `database/firestore-collections.md`. Client write is `false` for
  everyone, always — only the backend's Admin SDK credential can touch it.
- **`auctionsPublic/{id}`** (plus its `publicBids` subcollection) — a deliberately reduced
  projection written by `publicAuctionProjection()` in `auctionEngine.mjs` on every authoritative
  mutation (bid accepted, auction published/paused/resumed/cancelled/closed/extended). It contains
  everything a bidder needs to see — title, images, current bid, minimum next bid, close time,
  bid/bidder counts, a `reserveMet` boolean — and nothing a bidder shouldn't: no `reservePrice`
  number, no `customers` document reference, only a per-auction masked `bidderDisplayId` ("Bidder
  #4") in place of any real identity.

Why this exists, rather than just relaxing the rules on `auctions` itself:

1. **It lets `read: if true` be safe.** The public collection can be world-readable (needed for a
   fast, real-time customer website with no auth barrier just to *browse* auctions) without ever
   risking exposing a reserve price or a competitor's identity, because those fields simply don't
   exist in that document.
2. **It's still 100% server-authoritative.** The projection is written by the same transaction
   that validates and accepts the bid — there's no separate sync job, no eventual consistency gap,
   no window where the public view could show a stale or spoofed price.
3. **It keeps the customer site cheap and fast on constrained networks.** A Firestore
   `onSnapshot` listener on `auctionsPublic` gives real-time countdown/price updates without a
   polling loop against the backend API, and the payload per document is small (only public
   fields) — relevant given the "fast on Botswana mobile networks" requirement.
4. **`bidderDisplayId` is stable per bidder per auction**, not recomputed from "how many unique
   bidders exist right now" — it's read from a small `bidderIndex` subcollection under `auctions`
   on the bidder's first bid and reused on every later bid, so the same person's masked identity
   never appears to change mid-auction.

## 6. Trust boundaries, summarized

- Browser and WhatsApp are both **untrusted input**. Neither is ever allowed to assert a bid
  amount was accepted, a payment was confirmed, or an auction closed — only a `{ ok: true, ... }`
  response from the backend (for bids) or a corresponding Firestore document written by the
  backend (for everything else) means it happened.
- Amy's WhatsApp message parsing (`amy.mjs`, `parseIntent()`) is a pure, deterministic,
  regex/keyword function — not an LLM — and is architecturally incapable of mutating state itself.
  It only ever produces a structured intent that still has to pass through `placeBid()`'s full
  validation, same as a website bid.
- Server timestamps only. `Timestamp.now()` is read inside the transaction; a client-supplied time
  is never used for ordering or deadlines anywhere in the bid or close paths.
- Bid history is immutable and append-only — corrections happen by writing a new record plus an
  `auditLog` entry, never by mutating a past `auctionBids` document.
