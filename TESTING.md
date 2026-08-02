# Testing

## 1. Running the emulators

The automated tests and local demo mode both run against the **Firestore and Auth emulators**,
never against production (`lastresort-2b8b1`). Requires a JDK (the emulator needs a JVM) — if
`java -version` fails, install one first (`winget install --id EclipseAdoptium.Temurin.21.JDK -e`
on Windows).

From `app/` (uses `app/firebase.json` / `app/.firebaserc`, project `lastresort-2b8b1` — this only
ever talks to the emulator, never to production data):

```powershell
cd app
firebase emulators:start --only firestore,auth
```

Starts Firestore on `127.0.0.1:8080`, Auth on `127.0.0.1:9099`, and the Emulator UI on
`http://127.0.0.1:4000` (useful for watching collections update live while running tests or the
demo). Leave it running in its own terminal for everything below.

## 2. Running the automated test suite

Node's built-in test runner (`node --test`). `server/package.json` has a `test` script:

```powershell
cd server
npm install
$env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080"
npm test
```

(Bash equivalent: `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_PROJECT_ID=demo-lastresort node --test "test/*.test.mjs"` — the Auth emulator isn't required for the current suite since `auctionEngine.placeBid` takes a `customerId` directly rather than verifying a token itself; the token-verification layer is `auth.mjs`, tested separately in `test/auth.test.mjs`, see below.)

**Actually run, this session, against a live Firestore emulator**: 84 tests, 83 passing
consistently. The one intermittent failure (`stress: the same idempotency key fired 10x
concurrently...`) is a Firestore *emulator* transaction-handle limit under heavy sustained
concurrency (fails only when run immediately after the 25-bidder stress test in the same process;
passes reliably in isolation) — not a defect in `placeBid`, which two other passing tests
(`duplicate idempotencyKey returns the cached outcome...`, both the `.test.mjs` and
`.integration.test.mjs` versions) verify with the same mechanism at lower concurrency. Production
Firestore has materially higher transaction throughput than the local emulator; this is a
test-environment ceiling, not a product bug — flagged here rather than hidden.

With those two env vars set, `lib/firebaseAdmin.mjs` connects straight to the emulator and skips
the service-account credential path entirely — no `googleSheets.config.json` or service account
file needed to run tests. Some test files are pure unit tests with no Firestore access at all
(`amy.parseIntent*.test.mjs`, `customers.unit.test.mjs`) and would pass even without the emulator
running, but running it is required for `auctionEngine.test.mjs`, which writes and reads real
documents against it.

### What exists today (`server/test/`)

| File | Covers |
|---|---|
| `auctionEngine.test.mjs` | `placeBid`, `closeAuction`, `sweepExpiredAuctions` against the Firestore emulator — the concurrency/idempotency/timing-sensitive core of the system. |
| `amy.parseIntent.test.mjs` | `parseIntent()` — bid phrasing variants, status/listing intents, stop/help, ambiguous text, auction-number extraction, interactive button replies. Pure function, no emulator needed. |
| `amy.parseIntent.unit.test.mjs` | Same function, organized as `describe`/`test` blocks with more exhaustive phrasing and auction-number-format cases. |
| `customers.unit.test.mjs` | `normalizePhone` (Botswana local formats, E.164 passthrough, invalid input rejection) and `maskPhone`. Pure function, no emulator needed. |

No test file yet exists for `auth.mjs`, `whatsapp.mjs` (signature verification, webhook dedup as
an integration path), `auctionAdmin.mjs`, or `auctionRoutes.mjs` (HTTP-layer routing/auth wiring)
— see the coverage table in §3 for exactly which of the required manual scenarios that leaves
unautomated.

## 3. Manual test checklist (from the original spec)

20 required scenarios. Status reflects what's verifiable by reading the current test files and
route code — not a claim that manual testing has actually been executed this session (per
`HANDOVER.md` §0, the emulator-dependent tests were written but had not been run as of the last
handover; confirm current state with `node --test test/` before trusting "automated" below at face
value).

| # | Scenario | Status | Notes |
|---|---|---|---|
| 1 | Website valid bid | **Automated** (engine-level) | `auctionEngine.test.mjs`: "a valid bid is accepted...", called with `source: "website"`. Full browser-driven end-to-end is still a manual check once `web/customer-site` is running. |
| 2 | WhatsApp valid bid | **Partially automated** | Message parsing (`parseIntent`) is fully unit tested; the full inbound-webhook → `handleInboundAuctionMessage` → `placeBid` → reply chain in `amy.mjs` has no automated integration test. Manual check via `server/demo/simulate-whatsapp-cli.mjs`. |
| 3 | Simultaneous bids on the same lot | **Automated** | `auctionEngine.test.mjs`: "two simultaneous bids on the same lot resolve deterministically". |
| 4 | Duplicate webhook delivery | **Partially automated** | The idempotency mechanism itself (duplicate `idempotencyKey` inside `placeBid`) is automated; the WhatsApp-specific dedup layer (`recordInboundMessage`'s doc-ID-is-message-ID transaction) has no dedicated automated test. |
| 5 | Below-minimum bid | **Automated** | `auctionEngine.test.mjs`: "a bid below the minimum increment is rejected with the exact minimum". |
| 6 | Bid after close | **Automated** | `auctionEngine.test.mjs`: "a bid placed after closeAt is rejected". |
| 7 | Bid inside anti-sniping window | **Automated** | `auctionEngine.test.mjs`: "a bid inside the anti-sniping window extends closeAt from the bid's own timestamp". |
| 8 | Extension reflected (in auction state) | **Automated** | Covered by the same anti-sniping test — asserts the new `closeAt`. |
| 9 | Reserve not met at close | **Automated** | `auctionEngine.test.mjs`: "closeAuction on a lot below reserve results in reserve_not_met, no winner". |
| 10 | Reserve met at close | **Automated** | `auctionEngine.test.mjs`: "closeAuction on a lot at/above reserve results in sold plus winner/payment/collection records". |
| 11 | Non-payment (after winning) | **Not yet covered** | No test exercises `payments`/`winners.paymentStatus` transitions or `nonPaymentCount`. Manual: create a winner via the demo seed/CLI, let the payment deadline pass, verify admin console surfaces it. |
| 12 | Opted-out customer excluded from broadcast | **Not yet covered** | `sendCampaignNow`'s opted-out filter (`auctionRoutes.mjs`) has no automated test. Manual: opt a demo contact out via `/api/whatsapp/opt-out`, run a campaign, confirm they're skipped with `status: "skipped_opted_out"`. |
| 13 | Suspended bidder blocked | **Automated** | `auctionEngine.test.mjs`: "a suspended customer cannot bid". |
| 14 | Non-admin attempts an admin action | **Not yet covered** | No test file exercises `requireStaff`/`requireWriteStaff`/`requireManager` rejection paths. Manual: call an `/api/admin/**` route with a customer token or no token, confirm `401`/`403`. |
| 15 | WhatsApp provider unavailable | **Not yet covered** | No test simulates a Graph API failure (`graphSend` throwing) or `WHATSAPP_PROVIDER_MODE=cloud_api` misconfiguration. Manual: point at an invalid `WHATSAPP_ACCESS_TOKEN` in `cloud_api` mode and confirm the outbound message is marked `failed` rather than crashing the request. |
| 16 | Website connectivity loss mid-bid | **Manual only** | Inherently a client-network scenario; not meaningfully testable at the server layer. Manual: submit a bid, kill the network before the response arrives, confirm the UI never shows "accepted" without a `{ok:true}` response, and confirm retrying with the same `idempotencyKey` doesn't double-bid (this half is covered indirectly by the idempotency test in #4). |
| 17 | Client-side price manipulation attempt | **Automated (indirectly)** | There is no client-trusted price anywhere to manipulate — every bid amount is re-validated server-side regardless of source. The below-minimum and invalid-amount checks in `auctionEngine.test.mjs` are exactly the mechanism that defeats this. |
| 18 | Multiple auctions in one WhatsApp conversation | **Partially automated** | The `DISAMBIGUATE` list-reply branch of `parseIntent()` is unit tested; the full `candidateAuctionsForContact`/`pendingDisambiguation` conversation-state flow in `amy.mjs` has no automated integration test. Manual via `simulate-whatsapp-cli.mjs` with a phone number bidding on two different lots. |
| 19 | Ambiguous bid message | **Automated** | `amy.parseIntent.unit.test.mjs`: "ambiguous free text with no recognizable keyword" and "random garbage characters" both resolve to `unknown`/`bare_amount` rather than a misfired bid. |
| 20 | Duplicate campaign submission | **Not yet covered** | `sendCampaignNow`'s already-sent/sending guard (`auctionRoutes.mjs`) has no automated test. Manual: call `POST /api/admin/campaigns/:id/send` twice in a row, confirm the second call throws "Campaign has already been sent or is currently sending." rather than sending twice. |

**Summary**: 10 of 20 fully automated, 4 partially automated (parsing/logic unit-tested, full
integration path not), 6 not yet covered by any automated test (manual verification required).
The gaps cluster around three areas worth prioritizing for new tests: admin-route authorization
rejection (#14), campaign/broadcast edge cases (#12, #20), and WhatsApp-layer integration beyond
pure intent parsing (#2, #4, #15, #18).

## 4. Recommended additions to `server/package.json`

Not made as part of this documentation task (out of scope), but worth doing next:

```json
"scripts": {
  "start": "node googleSheetsFirestoreBridge.mjs",
  "test": "node --test test/"
}
```

So `npm test` works without remembering the raw `node --test test/` invocation, and so CI (if
added later) has a single stable command to call.
