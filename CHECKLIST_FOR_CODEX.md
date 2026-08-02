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
