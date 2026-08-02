# Operations Runbook

Day-to-day operation of the live-auction system once it's deployed. Written for whoever is
running the admin console day to day (Luther or staff with a `manager`/`owner`/`staff` role).

## 1. Creating an auction

Via the admin console (`web/admin-console`, Auctions screen) or directly against the API:

```
POST /api/admin/auctions
Authorization: Bearer <staff ID token>
```

Body matches `createAuction()`'s input: `title`, `description`, `conditionSummary`, `category`,
`branch` (`"Gaborone Main"` or `"Tlokweng"`), `images`, `videoUrl`, `startingPrice`,
`reserveEnabled` + `reservePrice`, `minIncrement`, `openAt`, `closeAt`, `antiSniping{enabled,
triggerWindowSeconds, extensionSeconds, maxCumulativeExtensionSeconds, notifyOnExtension}`,
`verification{requiredTier, depositRequired, depositType, depositAmount, depositPercentage}`.

This creates the auction in `status: "draft"` — it is not visible to customers yet (nothing is
written to `auctionsPublic` until publish). While still a draft, every field is freely editable via
`PATCH /api/admin/auctions/:id`; once published, only the dedicated actions
(pause/resume/cancel/extend) can change it — pricing, schedule, and anti-sniping config are locked
in at publish time.

**To publish**: `POST /api/admin/auctions/:id/publish`. This is the moment `auctionsPublic/{id}` is
first created — status becomes `"live"` immediately if `openAt` has already passed, or
`"scheduled"` if it's in the future (there's no separate "go live" step for a future `openAt`; the
bid engine itself refuses bids before `openAt` regardless of the displayed status).

**If something's wrong after publishing**: `pause` (with a `reason`) takes it off active bidding
temporarily without cancelling it — customers see `status: "paused"`, existing bids are untouched,
and `resume` puts it back to `"live"` or `"extended"` (whichever it would be based on whether it
already has bids). `cancel` (also requires a `reason`) is the permanent version — it cannot be
undone via the API, and per the data model any deposit taken should be refunded once cancelled
(there's no automated refund flow yet; that's a manual follow-up when cancelling a deposit-required
lot). `extend` (`additionalSeconds`) manually pushes the close time out, separate from and in
addition to whatever automatic anti-sniping extension already did.

## 2. Sending a WhatsApp broadcast

1. **Create or reuse a template**: `GET/POST /api/admin/templates` (manager/owner only for POST).
   See `META_TEMPLATE_SETUP.md` for drafted copy — a template only needs Meta approval
   (`metaStatus: "approved"`) if it's going to reach customers outside their 24-hour session
   window, which broadcasts always do.
2. **Create a campaign**: `POST /api/admin/campaigns` with `name`, `auctionIds` (informational —
   which lots this campaign is about), `segment` (currently only `{type: "all"}` is implemented —
   every non-opted-out `whatsappContacts` record), `templateId`, optional `scheduledAt`.
3. **Preview** the rendered message in the admin console before sending — there is no undo once a
   send starts.
4. **Send**: `POST /api/admin/campaigns/:id/send` (manager/owner only). This is guarded against
   accidental double-submission — calling it again on a campaign already `"sent"` or `"sending"`
   throws rather than sending twice. Stats (`targeted`, `sent`, `delivered`, `read`, `failed`,
   `bidsGenerated`) populate as sends complete; `delivered`/`read` update later via webhook
   delivery-status events, not at send time.
5. Opted-out contacts (`whatsappContacts.optInStatus == "opted_out"`) and the per-contact daily
   marketing cap (`WHATSAPP_MAX_MARKETING_PER_DAY`, default 2) are both enforced automatically —
   nothing to check manually before sending.

## 3. Confirming a payment

Payments are never marked confirmed automatically — this is always a deliberate manager/owner
action, by design (`database/firestore-collections.md`: "A payment is never marked `confirmed`
automatically"):

1. Customer pays (bank transfer, cash, Orange Money) and, ideally, submits proof — the `payments`
   record's `status` moves through `pending` → `proof_submitted`/`under_review` as that happens
   (there's currently no dedicated endpoint for a customer to submit proof; that arrives as a
   manual admin note or an out-of-band channel until a proof-upload flow is built).
2. Verify the payment actually landed (bank statement, cash count, Orange Money confirmation) —
   this system does not integrate with any payment rail directly, so this check is manual.
3. `POST /api/admin/payments/:id/confirm` with `{method}` (manager/owner only). This sets the
   payment to `confirmed`, stamps `confirmedByUid`/`confirmedAt`, and updates the linked
   `winners.paymentStatus` to `confirmed` in the same call.
4. Once payment is confirmed, move the linked `collections` record through `ready` then
   `collected` (`POST /api/admin/collections/:id/ready` and `.../collected`, staff role or above)
   as the item is prepared and handed over.

## 4. Handling a dispute

**Current gap, worth knowing before relying on this**: the `disputes` collection exists in the
data model (`database/firestore-collections.md`) but there is no `/api/admin/disputes` route yet
— nothing in `auctionRoutes.mjs` creates, lists, or resolves a dispute. Until that ships:

1. Handle the conversation with the customer directly (phone, WhatsApp, in person).
2. Record what happened as an `adminNotes` entry on the relevant `customers` document (via direct
   Firestore console access with a staff account, since there's no API for this either yet) or, at
   minimum, in whatever channel Last Resort already uses for incident notes.
3. If the dispute involves a bid that shouldn't count, remember bid history is immutable — the fix
   is a new corrective record plus an `auditLog` entry (e.g. an admin manual bid, or a `cancel`),
   never editing the disputed `auctionBids` document itself.
4. Flag this as a near-term follow-up: a real `disputes` create/list/resolve API and admin-console
   screen, matching the collection that already exists for it.

## 5. If the WhatsApp webhook goes down

Symptoms: no new `webhookEvents`/`inboundMessages` documents appearing despite customers reporting
they've texted; `demoSimulatorOutbox` or real outbound sends still work (outbound doesn't depend on
the webhook) but nothing comes back in.

1. **Check the backend is actually up** first — a webhook "outage" is almost always the backend
   itself being down or unreachable, not a WhatsApp-side problem. Hit `GET /api/auctions` directly.
2. **Check Meta's side**: App Dashboard → WhatsApp → Configuration → Webhook — confirm it still
   shows "Active"/subscribed to `messages`. Meta occasionally auto-unsubscribes a webhook after
   repeated delivery failures (e.g. sustained 5xx responses or timeouts) — resubscribing (re-enter
   the callback URL and verify token, same steps as initial setup in `WHATSAPP_SETUP.md` §4) fixes
   this.
3. **Meta retries failed webhook deliveries for a period of time** before giving up, so a short
   backend outage (minutes) usually self-heals once the backend is back up — no message loss.
   A longer outage risks Meta exhausting its retry window and unsubscribing (see above).
4. **Customers are not fully blocked during an outage** — they can still bid via the website
   (`web/customer-site`), which doesn't depend on the WhatsApp webhook at all. This is worth
   proactively communicating if an outage is expected to last a while.
5. Once restored, check `webhookEvents` for a burst of `signatureValid: false` entries around the
   outage window — that specific pattern points at an app secret mismatch rather than an outage,
   and needs `WHATSAPP_APP_SECRET` corrected on the backend, not a webhook resubscribe.

## 6. Wiring the sweep endpoint to Cloud Scheduler

`sweepExpiredAuctions()` needs to run periodically so auctions past `closeAt` actually transition
to `closed`/`sold`/`reserve_not_met` and get their `winners`/`payments`/`collections` records
created — without it, an expired auction just sits there refusing new bids (that part is
enforced independently by `placeBid`) but never producing a winner record.

1. Set `INTERNAL_SWEEP_SECRET` on the backend to a long random value (treat it like a password —
   see `server/.env.example`).
2. Create a Cloud Scheduler job that calls the internal endpoint with that secret as a header:

```powershell
gcloud scheduler jobs create http sweep-auctions `
  --schedule="* * * * *" `
  --uri="https://<your-backend-host>/api/internal/sweep-auctions" `
  --http-method=POST `
  --headers="x-internal-secret=<the same value as INTERNAL_SWEEP_SECRET>" `
  --project=lastresort-2b8b1 `
  --location=europe-west1
```

`* * * * *` is Cloud Scheduler's minimum granularity (every 1 minute) — that's an acceptable sweep
interval because `placeBid()` independently refuses any bid past `closeAt` regardless of whether
the sweep has run yet (see `ARCHITECTURE.md` §3); a slightly delayed sweep only delays when the
winner/payment/collection records get created and notifications go out, it can never let a late
bid win.

3. There's also a staff-triggerable manual sweep for ad-hoc use (e.g. right after fixing a stuck
   auction): `POST /api/admin/sweep-auctions` (manager/owner, normal staff auth, no internal
   secret needed).

## 7. Escalation path for suspicious activity

Signals worth escalating rather than handling silently: a customer with an unusually fast sequence
of bids across many auctions (check `rateLimitCounters`), repeated `duplicate_request`/rejected-bid
patterns from one number, a `riskFlags` entry, an unexplained `nonPaymentCount` increase, or a
`webhookEvents` burst of `signatureValid: false` (possible spoofing attempt against the webhook,
see §5 step 5).

1. **First**, pull the relevant `auditLog` entries (`GET /api/admin/activity`, filterable by
   `entityId`/`entityType` once retrieved) to establish exactly what happened, in order, with
   `actor.source` attribution — this is the audit trail's whole purpose.
2. **Contain**: set the customer's `customers.accountStatus` to `"suspended"` (via the admin
   console once that control exists there, or direct Firestore console access with a staff
   account today) — `placeBid()` immediately rejects any further bid from a suspended account,
   independent of anything else.
3. **Record**: add a `riskFlags` entry (`type`, `reason`, `severity`) so the pattern is documented
   against the customer even after the immediate issue is handled.
4. **Escalate to Luther directly** for anything involving real money at risk (a suspected attempt
   to win an auction without intent to pay, a payment-confirmation dispute, anything that looks
   like coordinated bid manipulation between multiple phone numbers) — this system deliberately
   requires a human decision for account suspension and payment confirmation rather than
   automating either, so escalation is the intended path, not a gap.
5. If the suspicious activity involves the webhook itself (signature failures, unexpected payload
   shapes), also check whether `WHATSAPP_APP_SECRET` may have leaked and rotate it in the Meta App
   Dashboard if there's any doubt, then update the env var on the backend to match.
