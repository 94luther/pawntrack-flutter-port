# Handover — Last Resort Auctions (live WhatsApp + web bidding)

Written mid-build by Claude so work can continue in Codex (or a fresh Claude session) without
re-deriving context. Read this fully before touching any file. **Updated continuously — check the
"Live status" section first, it's the most current source of truth.**

## 0. Live status (check this first)

**Build is complete and verified as of commit `a304f89` on `feature/live-auctions` (pushed to
origin).** Everything described in the original task brief has been implemented, tested against a
real Firestore emulator, and documented. Clone/pull on any machine:
`git clone https://github.com/94luther/pawntrack-flutter-port.git && git checkout feature/live-auctions`.

- Backend (`server/lib/`, mirrored in `apphosting/lib/`): bid engine, WhatsApp Cloud API
  integration, Amy, auth middleware, all routes. **94 automated tests, 93 pass consistently** (1
  intermittent failure is a documented Firestore-emulator contention ceiling under heavy
  sequential load, not a product bug — see `TESTING.md`). A critical transaction-ordering bug in
  `placeBid` (a write before later reads, which made every bid fail) was found by actually running
  the tests and is fixed.
- `web/customer-site/` and `web/admin-console/`: both built, both verified to `npm run build`
  clean with zero TypeScript errors.
- `server/demo/seed.mjs` and `simulate-whatsapp-cli.mjs`: both verified working against a live
  emulator + running backend — a full WhatsApp bid ("BID 1300 ON LR-A-0002") was manually sent
  through the real HTTP API and correctly round-tripped through Amy → the bid engine → a
  WhatsApp-style confirmation reply.
- Full docs suite written: `ARCHITECTURE.md`, `WHATSAPP_SETUP.md`, `META_TEMPLATE_SETUP.md`,
  `DEPLOYMENT.md`, `SECURITY.md`, `TESTING.md`, `OPERATIONS_RUNBOOK.md`, `.env.example` (root and
  `server/`).
- A JDK is now available: system-installed (Temurin 21 via winget) plus a portable copy at
  `C:\Users\94lut\AppData\Local\Temp\claude\jdk\jdk-21.0.12+8\` if the system one isn't on PATH in
  a future session. Run emulators from `app/`: `firebase emulators:start --only firestore,auth`
  (or `--only firestore` alone if the combined auth+firestore start hangs — this happened
  intermittently this session; firestore-only was reliable, see `TESTING.md`).
- Nothing has been merged to `main`. Nothing has been deployed to the live Firebase project
  (`lastresort-2b8b1`) or to real Meta WhatsApp infrastructure — only the `feature/live-auctions`
  branch has been pushed, at the user's explicit request. Deployment requires separate explicit
  go-ahead per `DEPLOYMENT.md`.
- **What's genuinely left**: real Meta WhatsApp Business Platform credentials (see
  `WHATSAPP_SETUP.md` for the exact list) to flip `WHATSAPP_PROVIDER_MODE` from `mock` to
  `cloud_api`; a decision on which of `server/`(Cloud Run)/`apphosting/`(Firebase App Hosting) to
  keep as the single deploy target; Firebase Hosting site creation for the two new web apps;
  legal/compliance copy review (terms, privacy, reserve-price wording) flagged in `SECURITY.md`
  and the final report; auth-emulator-backed tests for actual role-based (not just
  missing-token) rejection, noted in `TESTING.md`.

## 1. Who this is for and why this exists

Luther — owner/operator of **Last Resort Pawnshop**, Gaborone, Botswana (branches: Gaborone Main,
Tlokweng). Also runs **Prime Plots** (land sales) and has involvement in **Sprint Couriers**.

Working preferences (from his own `CLAUDE.md` on a related project): execute autonomously, don't
ask permission for each step, direct/informal tone, skip preamble, expect voice-to-text
transcription noise in his messages — infer intent rather than asking for a re-type unless
genuinely unreadable.

**The ask**: a production-grade hybrid WhatsApp + web live-auction system. Customers discover
auctions via WhatsApp broadcast, then bid either on a website or directly in WhatsApp. Both
channels hit one authoritative backend/database. A bid on one channel must be immediately
reflected on the other (outbid alerts, live countdown, etc).

## 2. What existed before this session — read this before assuming anything is new

There was **no existing auction system, no live WhatsApp bidding, and no customer-facing auction
website anywhere**. That had to be established first — the original task description implied an
existing auction platform, and it didn't exist. What *did* exist:

- **PawnTrack** (`github.com/94luther/pawntrack-flutter-port`, this repo) — a Flutter web admin
  app + Node.js backend, Firebase project `lastresort-2b8b1`, live at `lastresort-2b8b1.web.app`.
  Screens: Dashboard, Loans, Inventory, Analytics, Forecast, login (Firebase Auth email/password).
  **Confirmed by Luther mid-session: staff do not actually use this app day to day.** Nothing in
  it should be assumed "in production use" just because it deploys.
- **Amy** — a WhatsApp virtual assistant concept for the pawnshop, but the only artifact that
  exists is `amy_showcase.html` (in `~/Downloads`, not in this repo), an **investor-facing mockup
  with fake data**, explicitly documented as not wired to anything real. Its "Auction bidding"
  scenario (#7) is fiction and was used as the UX blueprint for what's being built for real now.
  Only one Amy scenario (loan status/extension via WhatsApp) is actually live, orchestrated via
  **n8n** + a separate Google Sheet (`17aTA3QHa6hS9-...`, tab `Loans`) — **not** part of this repo
  and **not** touched by this work.
- **pawntrackJS** (`github.com/94luther/pawntrackJS`) — a *different*, smaller React/Vite
  financial-forecasting dashboard for the same pawnshop, backed by Google Sheets + optional
  Supabase. Unrelated to auctions. Not touched.
- Zero "auction" code existed anywhere before this session (`grep -ri auction` across everything
  returned nothing).

## 3. Key decisions made this session (don't re-litigate these without a reason)

1. **No n8n.** Luther explicitly said so. Amy's WhatsApp logic and the bidding engine live
   directly in this repo's Node backend, talking straight to Firestore. n8n is not part of the
   auction system at all.
2. **Customer-facing auction website = new, separate lightweight web app**, not Flutter Web.
   Reason: Flutter Web's shipped rendering engine is too heavy for "fast on Botswana mobile
   networks." Not yet built — see §6.
3. **Admin console = new, separate lightweight web app**, also not an extension of the Flutter
   PawnTrack app. Reason: staff don't use the Flutter app today (§2), so building auction admin
   screens into it risked shipping a second unused tool. Decided: build fresh and simple. Not yet
   built — see §6.
4. **Bidding engine = Firestore transactions inside the existing Node backend**
   (`server/lib/auctionEngine.mjs`), not Cloud Functions. Avoids introducing a third deployment
   model into a stack that already has two (see §4 dual-deploy note).
5. Working on branch **`feature/live-auctions`**, not `main`. Nothing has been deployed or pushed
   to origin. The live Firebase project (`lastresort-2b8b1`) has not been touched.

## 4. Repo / environment facts worth knowing

- Local path: `C:\Users\94lut\OneDrive\Documentos\GitHub\pawntrack-flutter-port` (cloned fresh
  from GitHub, not from a zip — has real git history).
- **Two backend deploy targets exist and are kept byte-for-byte identical on purpose**:
  `server/` (Cloud Run, referenced by `app/firebase.json`'s hosting rewrite to a service named
  `pawntrack-api`) and `apphosting/` (Firebase App Hosting, `rootDir: apphosting` in the root
  `firebase.json`). Git history suggests classic Hosting+Cloud Run (`server/`) is the one that was
  kept as primary ("setup Hosting keeping App Hosting as a future option" commit), but this was
  never fully confirmed with Luther. **Whenever you touch `server/lib/*.mjs` or
  `server/googleSheetsFirestoreBridge.mjs`, copy the exact same files into `apphosting/`** — there
  is no shared code path between them (Firebase App Hosting's `rootDir: apphosting` and Cloud
  Run's Docker build context both mean code outside their own folder isn't included in the
  deploy). Recommend to Luther in the final report that he pick one and retire the other.
- Tooling available on this machine: Node v24, npm, Flutter SDK (on PATH, and full source at
  `~/Documents/Dev/flutter` and `~/OneDrive/Desktop/flutter`), `firebase` CLI (v15.22.0, logged in
  as `94luther`). **No Java installed** — the Firebase Local Emulator Suite (Firestore/Auth
  emulators) needs a JVM and could not be run this session. Installing a JDK (or using
  `firebase emulators:start` after Luther installs one, e.g. via `winget install
  EclipseAdoptium.Temurin.21.JDK`) is required before the emulator-based tests in §6 can actually
  execute — they're written but unrun.
- `git config` identity is already set to `94luther` / `94luther@gmail.com`.

## 5. What's built and working so far (all on `feature/live-auctions`, uncommitted as of writing)

Backend only — no frontend yet. All new code lives in `server/lib/` (canonical) mirrored into
`apphosting/lib/`:

| File | What it does |
|---|---|
| `lib/firebaseAdmin.mjs` | Single shared Firebase Admin init (db, bucket, auth, FieldValue, Timestamp). Supports Firestore/Auth emulators when `FIRESTORE_EMULATOR_HOST`/`FIREBASE_AUTH_EMULATOR_HOST` are set (no service account needed then). Replaces what used to be duplicated inline in the bridge file. |
| `lib/http.mjs` | `sendJson` (note: returns `true`, this matters — see below), `readRawBody`, `readJsonBody`, `queryParams`. |
| `lib/auth.mjs` | `requireStaff`/`requireWriteStaff`/`requireManager`/`requireOwner` (Firebase ID token + `staffUsers/{uid}.role` lookup), `requireCustomerPhone` (Firebase Phone Auth token, for website bidders), `requireInternalSecret` (Cloud Scheduler sweep endpoint). `AuthError` class carries an HTTP status. |
| `lib/customers.mjs` | `normalizePhone` (defaults to +267 Botswana), `maskPhone`, `resolveOrCreateCustomerByPhone` — the one place that turns a phone number into a `customers` doc, used by both website and WhatsApp so a customer bidding on both channels is provably the same person. |
| `lib/auctionEngine.mjs` | **The authoritative bid engine.** `placeBid()` — one Firestore transaction: idempotency check, rate limiting, auction open/timing check, customer eligibility/verification/deposit check, minimum-increment validation, anti-sniping extension (extends from the bid's own timestamp, capped at `maxCumulativeExtensionSeconds`), writes the bid, updates `auctions` + `auctionsPublic` projection + `auctionsPublic/{id}/publicBids`, writes `auditLog`. `closeAuction()` — reserve check, winner/payment/collection record creation. `sweepExpiredAuctions()` — scans for auctions past `closeAt` and closes them (meant to run on a schedule; `placeBid` independently refuses bids past `closeAt` regardless of whether the sweep has run yet, so a late sweep never lets a late bid win). |
| `lib/auctionAdmin.mjs` | Non-bidding auction management: create/update-draft/publish/pause/resume/cancel/manual-extend. Staff-only, not transactional (low concurrency by nature — one admin edits one lot). |
| `lib/whatsapp.mjs` | Official WhatsApp Cloud API client. `PROVIDER_MODE=mock` (default) simulates sends into Firestore instead of calling Meta — no credentials needed for local dev/demo. `PROVIDER_MODE=cloud_api` calls the real Graph API. Webhook GET verification, POST signature verification (`X-Hub-Signature-256` via app secret, HMAC-SHA256, timing-safe compare), inbound message extraction, delivery-status recording, opt-out handling. |
| `lib/amy.mjs` | Deterministic (regex/keyword, **not LLM**) WhatsApp NLU: `parseIntent()` is a pure function, unit-testable, no side effects. `handleInboundAuctionMessage()` wires interpretation → `auctionEngine.placeBid()` (validation+mutation) → `sendWhatsAppMessage()` (notification) — those three layers are deliberately kept separate per the original spec ("AI interpretation must never directly mutate state"). Handles BID/status/closing-today/my-bids/am-i-winning/help/stop, auction-number parsing (`LR-A-0042` and loose variants like `LR-1042`), and numbered disambiguation when a phone number has more than one active auction and didn't specify which. |
| `lib/auctionRoutes.mjs` | All new HTTP routes (see §6 for full list) — public auction browsing, customer bid/watch endpoints (Phone-Auth gated), full admin CRUD + payments/collections/campaigns/templates, WhatsApp webhook + demo simulate-inbound, internal sweep endpoint. `handleAuctionApi(req, res, url)` returns `true` if it handled the request. |
| `googleSheetsFirestoreBridge.mjs` (both copies) | Modified to import Firebase Admin from `lib/firebaseAdmin.mjs` instead of duplicating init, dispatch to `handleAuctionApi` first, and — **new** — the pre-existing loan/inventory routes (`/api/sheet-batch-update`, `/api/inventory-sale`, `/api/whatsapp-reminder`, `/api/upload/*`, `/api/sheet-data`, `/api/import/sheets-to-firestore`) now require `requireStaff`/`requireWriteStaff`. **They had zero authentication before this session** — any client could POST to them. This was a real, pre-existing hole; fixing it was in scope of the security requirements even though it's not "auction" code per se. |
| `app/firestore.rules`, `app/storage.rules` | Rewritten from "any signed-in user can read/write everything" to role-gated (`staffUsers/{uid}.role`), deny-by-default, with an explicit public-read `auctionsPublic` projection (no reserve price, no customer identity — that lives only in the staff-only `auctions` collection) and `payment-proof`/`dispute-evidence`/`verification-documents` storage paths that are backend-only (served via signed URLs, not permanent download tokens, once that flow is built). |
| `database/firestore-collections.md` | Full updated data model — every new collection is documented there before it's used in code. Read this before adding any new Firestore collection. |

**A bug that was caught and fixed, worth knowing about**: `sendJson()` in the old code didn't
`return` anything, so `return sendJson(res, ...)` in a route handler evaluated to `undefined`,
which the dispatcher (`if (await handleAuctionApi(...)) return;`) would treat as "not handled" and
fall through — meaning every single new route would have double-responded and crashed the request.
Fixed by making `sendJson` explicitly `return true`. If you add new routes anywhere in this
codebase, always `return sendJson(...)` and never assume it returns something on its own without
checking.

### Task tracker state as of this handover

Completed: data model, Firestore/Storage rules, bid engine, auth middleware, WhatsApp module, Amy
module, route wiring (backend is functionally complete and syntax-checked, **not yet
runtime-tested** — no Java for the emulator, see §4).

Not started: customer website, admin console, automated tests (written-but-unrun blocked on Java),
demo mode / seed data / WhatsApp simulator UI, documentation suite (README/ARCHITECTURE/
WHATSAPP_SETUP/META_TEMPLATE_SETUP/DEPLOYMENT/SECURITY/TESTING/OPERATIONS_RUNBOOK/.env.example),
final commit + report.

## 6. What's left — concrete next steps, in order

1. **Install a JDK**, run `firebase emulators:start --only firestore,auth` from `app/` (uses
   `app/firebase.json` / `app/.firebaserc`, project `lastresort-2b8b1` — this only talks to the
   *emulator*, it does not touch production data), then write and run the Node test suite
   (`node --test`) against `server/lib/*.mjs` with `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080` and
   `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099` set. Priority scenarios: two simultaneous bids on
   the same lot (must not double-accept), duplicate WhatsApp webhook delivery (must not double
   bid), bid below minimum, bid after close, bid inside the anti-sniping window (must extend),
   reserve met/not met at close, `parseIntent()` unit tests (pure function, no emulator needed).
2. **Customer-facing auction website** — new Vite + React + TS app, own directory (suggest
   `web/customer-site/`), dark charcoal/brass aesthetic matching `amy_showcase.html`'s design
   system (`--char-900:#0d0f0e`, `--brass:#c9a227`, `--ivory:#f2ede3`, Fraunces/Manrope/JetBrains
   Mono), Firebase Web SDK for real-time `auctionsPublic` listeners, Firebase Phone Auth for
   bidder identity, calls `/api/auctions/:id/bid` — never writes Firestore directly. Countdown
   green→amber→red urgency, watchlist, share-to-WhatsApp.
3. **Admin console** — new Vite + React + TS app (suggest `web/admin-console/`), Firebase Auth
   email/password (reuse the pattern from `app/lib/screens/login_screen.dart` conceptually, not
   the Dart code), role-gated via `staffUsers`, screens: auction CRUD/publish/pause/cancel, live
   bid feed, broadcast/campaign composer with template preview, payment/collection recorder,
   activity feed reading `/api/admin/activity` (already returns `auditLog` with `actor.source`
   tags: `customer_website` / `customer_whatsapp` / `administrator` / `automated_process` / `amy`
   / `backend_system`).
4. **Demo mode**: seed script (realistic Botswana Pula sample lots, clearly flagged `demo: true`
   per the data model so it's never confused with live data), a simple simulated-WhatsApp UI that
   POSTs to `/api/whatsapp/simulate-inbound` (already built, only active when
   `WHATSAPP_PROVIDER_MODE` isn't `cloud_api`), and a way to watch `demoSimulatorOutbox` (already
   written to by `whatsapp.mjs` in mock mode) so outbound "WhatsApp" messages are visible somewhere.
5. **Docs**: README/ARCHITECTURE/WHATSAPP_SETUP/META_TEMPLATE_SETUP/DEPLOYMENT/SECURITY/TESTING/
   OPERATIONS_RUNBOOK/.env.example, message template drafts (Pula formatting `P1,500`, no em
   dashes, no emoji spam per the original brief), exact Meta credential checklist.
6. Run everything, fix issues, commit to `feature/live-auctions` in logical chunks, write the
   final report (architecture, test results including failures, security improvements, demo
   instructions, deploy instructions, remaining Meta config steps, known limitations, ranked next
   upgrades). **Do not push to origin or deploy without Luther's explicit go-ahead** — he hasn't
   asked for that yet and the live project (`lastresort-2b8b1`) is real.

## 7. Conventions to keep following

- No code comments except where a genuinely non-obvious constraint/reason exists (see the existing
  files for the calibration — e.g. the `sendJson` return-value note, the anti-sniping
  extend-from-bid-not-from-old-close-time note). Don't narrate what code does.
- Pula formatting: `P1,500`, `P12,750`. No em dashes in customer-facing copy. No emoji spam.
- Never let the client (browser or WhatsApp) be trusted for money, time, or winner decisions —
  everything authoritative goes through `auctionEngine.mjs` inside a transaction.
- Server timestamps only (`Timestamp.now()` on the backend), never trust a client-supplied
  timestamp for ordering or deadline checks.
- Immutable bid history — corrections happen by adding a new record + `auditLog` entry, never by
  mutating a past `auctionBids` doc.
- Keep `server/` and `apphosting/` byte-identical for every shared file (see §4).
