# Demo mode

Everything in this folder runs the live-auction system locally with **zero real Meta or Firebase
credentials**. It only ever talks to the Firestore/Auth emulators and to `WHATSAPP_PROVIDER_MODE=mock`
(the default), never to production Firestore or the real WhatsApp Graph API.

Every auction created by `seed.mjs` is written with `demo: true` (see
`database/firestore-collections.md`) and every seeded customer uses an obviously fake Botswana
number. Demo data must never be treated as, or confused with, real customer or pawnshop data — do
not point any of this at the production project (`lastresort-2b8b1`) without switching off
emulator mode deliberately and understanding you'd be writing real data.

## 1. Start the Firestore/Auth emulators

Same commands as `HANDOVER.md` §6 item 1. Requires a JDK (the emulator needs a JVM) — if
`java -version` fails, install one first, e.g. `winget install --id EclipseAdoptium.Temurin.21.JDK -e`.

From `app/` (uses `app/firebase.json` / `app/.firebaserc`, project `lastresort-2b8b1` — this only
talks to the *emulator*, it never touches production data):

```
cd app
firebase emulators:start --only firestore,auth
```

This starts:
- Firestore emulator on `127.0.0.1:8080`
- Auth emulator on `127.0.0.1:9099`
- Emulator UI on `http://127.0.0.1:4000` (see step 4)

Leave this running in its own terminal.

## 2. Start the backend

In a second terminal, from `server/`:

```
cd server
npm install
set FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
set FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
npm start
```

(PowerShell: use `$env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080"` and
`$env:FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099"` instead of `set`.)

With those two env vars set, `lib/firebaseAdmin.mjs` connects straight to the emulator and skips
the service-account credential path entirely — no `googleSheets.config.json` or service account
file needed for local demo/dev. The backend listens on `http://127.0.0.1:8810` by default
(`PORT` env var to change it). `WHATSAPP_PROVIDER_MODE` defaults to `mock`, which is required for
both the demo seed and the simulator below to work.

## 3. Seed demo data

In a third terminal, with the same two emulator env vars set, from `server/`:

```
cd server
set FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
set FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
node demo/seed.mjs
```

This writes directly to Firestore via `lib/firebaseAdmin.mjs` and `lib/auctionAdmin.mjs` (no HTTP
call, no auth token needed) and creates:

- 8 realistic pawnshop lots (PS5, Yamaha keyboard, power tools, jewellery, a laptop, a TV, a
  watch) with believable Botswana Pula pricing, a mix of reserve/no-reserve and
  anti-sniping-on/off, and staggered close times — three close within minutes of seeding (good
  for demoing anti-sniping extension quickly) and the rest close over the next few hours to days.
  Every one is created via `createAuction()` then immediately `publishAuction()`-ed, so they're
  `status: "live"` (or `"scheduled"` if you delay the seed after editing the times) as soon as the
  script finishes.
- 3 demo customers via `resolveOrCreateCustomerByPhone`, using clearly fake Botswana numbers
  (`+267 71 234 567`, `+267 72 345 678`, `+267 73 456 789`). One is set to
  `accountStatus: "suspended"` so you can exercise the "blocked bidder" rejection path.

Re-running `seed.mjs` adds another full set of auctions each time (auction numbers keep
incrementing) but is safe to re-run for customers — `resolveOrCreateCustomerByPhone` reuses the
existing record for a phone number it already knows.

Verify auctions are live:

```
curl http://127.0.0.1:8810/api/auctions?status=live
```

## 4. Watch it happen

Two ways to watch state change in real time as bids land, without a browser:

- **Firestore Emulator UI**: `http://127.0.0.1:4000` (started automatically by
  `firebase emulators:start` in step 1) → Firestore tab. Watch the `auctions`, `auctionBids`,
  `auctionsPublic`, `auctionExtensions`, and `demoSimulatorOutbox` collections update live as you
  bid. This works even before the admin console exists.
- **Admin console** (once built, see `HANDOVER.md` §6 item 3) — live bid feed and activity feed
  reading `/api/admin/activity`.

## 5. Bid via the API directly (no website needed yet)

Get a customer phone-auth ID token from the Auth emulator, or exercise the WhatsApp path instead
(step 6) if you don't want to deal with a token by hand. Once you have one:

```
curl -X POST http://127.0.0.1:8810/api/auctions/<auctionId>/bid \
  -H "Authorization: Bearer <id-token>" \
  -H "Content-Type: application/json" \
  -d "{\"amount\": 1300, \"idempotencyKey\": \"web:demo-1\"}"
```

## 6. Bid via simulated WhatsApp

In a fourth terminal, with the same two emulator env vars set, from `server/` (backend from step 2
must already be running):

```
cd server
set FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
set FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
node demo/simulate-whatsapp-cli.mjs
```

It asks once for a phone number (use one of the seeded demo numbers, or any Botswana-format
number - `resolveOrCreateCustomerByPhone` creates a fresh customer on first contact either way),
then drops into a loop: type a message, press Enter, it POSTs to
`/api/whatsapp/simulate-inbound` exactly like a real Meta webhook delivery would, and prints Amy's
reply back out of `demoSimulatorOutbox` formatted like a WhatsApp bubble in the terminal. Try:

```
BID 1500 ON LR-A-0001
status
my bids
am i winning
help
stop
```

Pass a port as the first argument (or set `PORT`) if the backend isn't on the default 8810:
`node demo/simulate-whatsapp-cli.mjs 9000`.

Because this only works in mock mode (`WHATSAPP_PROVIDER_MODE` unset or `mock`), the same terminal
trick works for testing anti-sniping end to end: seed data, bid on one of the fast-closing lots
(closes in a few minutes) from this CLI in the last minute before close, and watch `closeAt`
extend in the Emulator UI (`auctions` collection) or in the CLI's own printed reply.

## Safety notes

- Never run any of this against production credentials. If `FIRESTORE_EMULATOR_HOST` /
  `FIREBASE_AUTH_EMULATOR_HOST` are not set, `lib/firebaseAdmin.mjs` falls back to requiring a real
  service account and will write to whatever project that account points at - double-check your
  environment before running `seed.mjs` outside a fresh terminal.
- `/api/whatsapp/simulate-inbound` is rejected by the backend itself with a 404 whenever
  `WHATSAPP_PROVIDER_MODE=cloud_api` (live mode), so there's no way to accidentally simulate
  inbound traffic against a real WhatsApp integration.
- All seeded auctions and customers are tagged (`demo: true`, obviously fake phone numbers) so
  they're trivially filterable out of any real reporting later.
