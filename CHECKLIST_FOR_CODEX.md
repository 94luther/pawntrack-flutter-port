# Checklist for Codex — Last Resort Auctions

Read `HANDOVER.md` first for full context. This is the short actionable version.

## Setup (do this first)
- [ ] `npm install` in `server/`, `web/customer-site/`, `web/admin-console/`
- [ ] Install a JDK if `java -version` fails (needed for Firebase emulators)
- [ ] From `app/`: `firebase emulators:start --only firestore` (add `,auth` if it works reliably — it was flaky combined this session, firestore-only was not)
- [ ] `cd server && FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_PROJECT_ID=demo-lastresort npm test` — confirm ~93-94/94 tests pass (1 known intermittent failure under heavy load, see TESTING.md)
- [ ] `node demo/seed.mjs` (same env vars) to load 8 demo auctions
- [ ] Start backend: `PORT=8810 WHATSAPP_PROVIDER_MODE=mock` + same emulator env vars, `node googleSheetsFirestoreBridge.mjs`
- [ ] Try `node demo/simulate-whatsapp-cli.mjs` to bid via simulated WhatsApp

## What's done (don't redo)
- [x] Auction data model (`database/firestore-collections.md`)
- [x] Firestore/Storage security rules, rewritten from wide-open to role-gated
- [x] Authoritative bid engine (`server/lib/auctionEngine.mjs`) — transactions, idempotency, anti-sniping, rate limiting
- [x] WhatsApp Cloud API integration + Amy conversation handler (mock mode works, real Meta creds not yet configured)
- [x] Backend auth middleware on every route
- [x] Customer website (`web/customer-site/`) — browse, bid, watch, Phone Auth
- [x] Admin console (`web/admin-console/`) — create/publish auctions, broadcasts, payments, activity feed
- [x] 94 automated tests (unit + Firestore-emulator integration + stress + auth)
- [x] Full docs: ARCHITECTURE, WHATSAPP_SETUP, META_TEMPLATE_SETUP, DEPLOYMENT, SECURITY, TESTING, OPERATIONS_RUNBOOK

## What's actually left
- [ ] Real Meta WhatsApp Business Platform credentials — exact list in `WHATSAPP_SETUP.md`. Flip `WHATSAPP_PROVIDER_MODE=cloud_api` once obtained.
- [ ] Decide: keep `server/` (Cloud Run) or `apphosting/` (Firebase App Hosting) as the one deploy target — currently both kept in sync, should be consolidated
- [ ] Create Firebase Hosting sites for `web/customer-site` and `web/admin-console` (not yet deployed anywhere)
- [ ] Auth-emulator-backed tests for real role-based rejection (current auth tests only cover missing/garbage tokens, not "valid token, wrong role") — combined Firestore+Auth emulator was flaky this session, worth revisiting
- [ ] Legal/compliance copy review — flagged in `SECURITY.md`: terms of sale, reserve-price wording, data retention period, binding-bid language
- [ ] Migrate the pre-existing KYC photo upload flow (`customer-photo`/`id-photo`/`item-photo`) off permanent Storage download tokens to signed URLs — flagged as a known limitation in `SECURITY.md`, out of scope this session
- [ ] Manual test scenarios not yet automated — see the table in `TESTING.md` §3 (non-payment flow, opted-out campaign exclusion, non-admin action with a *valid but wrong-role* token, WhatsApp provider outage, duplicate campaign send)

## Rules to keep following
- Never let a client (browser or WhatsApp) decide a bid wins — everything goes through `placeBid()`
- Keep `server/lib/` and `apphosting/lib/` byte-identical for every file you touch
- No deploy to `lastresort-2b8b1` or merge to `main` without Luther's explicit go-ahead
- Pula formatting `P1,500`, no em dashes in customer copy, no comments unless genuinely non-obvious

## Extended backlog — use this to fill a full session, in rough priority order

If you finish the "what's actually left" section above and still have budget, work through these.
Each is independently scoped so you can pick based on remaining time/credits.

1. **Auth-emulator test coverage.** Get `firebase emulators:start --only firestore,auth` running
   reliably (it was flaky combined this session — investigate why, e.g. port/hub contention, and
   fix properly rather than working around it). Then extend `server/test/auth.test.mjs` with real
   minted tokens: a valid non-staff customer token hitting an admin route (expect 403), a valid
   `viewer`-role token hitting a write route gated to `staff`+ (expect 403), a valid `owner` token
   succeeding everywhere.
2. **Missing manual scenarios → automated.** Per `TESTING.md` §3's "Not yet covered" rows:
   non-payment/deadline-passed flow, opted-out customer excluded from a campaign send, WhatsApp
   provider failure handling (mock `graphSend` throwing), duplicate campaign submission guard.
3. **Firebase Hosting multi-site deploy config.** Add hosting targets for `web/customer-site` and
   `web/admin-console` to `app/firebase.json` (or wherever makes sense given the two-deploy-target
   situation — read `ARCHITECTURE.md` §on dual deploy targets first), with `firebase target:apply`
   instructions written into `DEPLOYMENT.md`. Don't actually run `firebase deploy` — Luther deploys
   himself per the rules above; just get the config ready and documented.
4. **KYC photo storage migration** (flagged in `SECURITY.md` as a known limitation): move
   `customer-photo`/`id-photo`/`item-photo` off permanent Storage download tokens onto backend-
   generated short-lived signed URLs, matching the pattern already used for `payment-proof` /
   `dispute-evidence`. This touches the existing Flutter app's image display code too — read how
   `app/lib/services/pawntrack_api.dart` currently consumes these URLs before changing the shape.
5. **Admin console gaps**: no `GET /api/admin/payments|collections` list endpoint exists yet — the
   admin console currently reads those collections directly via the Firestore client SDK as a
   workaround (see `web/admin-console/src/pages/PaymentsPage.tsx`). Add proper list endpoints in
   `auctionRoutes.mjs` and switch the frontend to use them, for consistency with every other admin
   list view.
6. **Customer-site watchlist persistence**: watch state is currently optimistic/local-only and
   resets on page refresh because there's no `GET` endpoint to check existing watches on load. Add
   `GET /api/auctions/:id/watch-status` (customer-authed) and wire it into
   `AuctionDetailPage.tsx`'s initial load.
7. **Bundle size**: both web apps warn on a >500KB main chunk (mostly Firebase SDK). Investigate
   code-splitting Firebase Auth/Firestore imports, or lazy-loading Phone Auth on the customer site
   specifically (it's only needed once a visitor tries to bid/watch, not on first paint) — this
   matters more for `web/customer-site` given the "fast on Botswana mobile networks" requirement
   than for the internal admin console.
8. **Message template Meta submission prep**: `META_TEMPLATE_SETUP.md` has drafted template text.
   Cross-check each one against the current Meta template component/variable requirements (this
   changes over time — check Meta's docs directly rather than trusting the draft is still 100%
   current) and flag anything that would fail submission as currently worded.
9. **Load/perf pass**: nothing in this codebase has been profiled under realistic concurrent load
   beyond the 25-bidder Firestore-transaction stress test. If time allows, a rough load test of the
   HTTP layer itself (many concurrent `POST /api/auctions/:id/bid` requests, not just direct
   `placeBid()` calls) would catch anything the route/auth layer adds that the engine-level tests
   don't exercise.

## Adversarial review pass — do this regardless of how much of the backlog above you reach

Luther's usage is time-based, not token-based, so the goal is genuinely full use of one session,
not finishing fast. Before or alongside the backlog above, review this build the way a second
engineer would — assume nothing Claude wrote is correct until you've checked it yourself:

- Re-derive the bid engine's correctness independently: read `server/lib/auctionEngine.mjs` cold,
  write down what you think each rejection path and the accept path should do, then diff that
  against what the code actually does and against `server/test/auctionEngine*.test.mjs`. Claude
  already found and fixed one real bug this way (a Firestore transaction read/write ordering bug
  that made every bid fail) — assume there are more, not zero.
- Check every Firestore query in `server/lib/*.mjs` against `app/firestore.indexes.json` — any
  compound query missing its composite index will work silently against the emulator (which
  doesn't enforce indexes) and then fail at runtime against real Firestore. This class of bug is
  easy to miss and the emulator won't warn you.
- Re-read `app/firestore.rules` and `app/storage.rules` line by line and try to find a path a
  malicious client could still exploit — don't just confirm the intended rules are present, try to
  break them.
- Check `server/lib/whatsapp.mjs`'s signature verification and idempotency logic specifically for
  timing/edge-case issues (what happens on an empty body, a replayed webhook with a slightly
  different payload but the same message ID, a webhook that arrives before its own opt-in record
  exists).
- Use whatever tools or approaches are more natural in your own environment than Claude's — if you
  have stronger static analysis, a different linter, better TypeScript strictness checking, or
  just a different way of reading unfamiliar code fast, use it. The goal is a genuinely
  independent second opinion, not reproducing the same review Claude already did.
- Log every issue found — real or suspected — in `CODEX_HANDOVER.md` (see below) even if you fix
  it, so there's a record of what was wrong and why, not just a diff.

## When you're done (or run low on budget): write a handover back

Before finishing this session, write **`CODEX_HANDOVER.md`** at the repo root — same spirit as
`HANDOVER.md`, but from you back to whoever (Claude or a human) picks this up next. Include: what
you actually completed from this list (not just attempted), exact current test pass/fail counts,
any new bugs found and whether fixed, any decisions you made that deviate from this checklist and
why, and an updated "what's actually left" list. Commit and push it to `feature/live-auctions`
(or a new branch if you prefer — note which in the handover) before stopping, so nothing is lost
even if the session ends abruptly.
