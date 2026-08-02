# Last Resort Auctions — customer site

Customer-facing live auction website for Last Resort Pawnshop (Gaborone Main, Tlokweng).
Vite + React + TypeScript, Firebase Web SDK for real-time auction data and Phone Auth, and the
existing Node auction backend (`server/lib/`) for every bid, watch, and any other mutation. This
app never writes to Firestore directly — it only reads `auctionsPublic` for real-time display and
calls the backend API for anything that changes state.

## Setup

```bash
npm install
cp .env.example .env
# fill in .env with your Firebase Web app config (see below)
npm run dev
```

Opens on `http://localhost:5173` by default.

## Environment variables

Copy `.env.example` to `.env` and fill in:

| Variable | Description |
|---|---|
| `VITE_FIREBASE_API_KEY` | Firebase Web app config value |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase Web app config value |
| `VITE_FIREBASE_PROJECT_ID` | Firebase Web app config value (`lastresort-2b8b1` in production) |
| `VITE_FIREBASE_STORAGE_BUCKET` | Firebase Web app config value |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Firebase Web app config value |
| `VITE_FIREBASE_APP_ID` | Firebase Web app config value |
| `VITE_API_BASE` | Base URL of the auction backend API, no trailing slash. Defaults to `http://127.0.0.1:8810/api` if unset. |
| `VITE_USE_EMULATOR` | Set to `true` to point at local Firestore/Auth emulators (`127.0.0.1:8080` / `127.0.0.1:9099`) instead of production Firebase. Leave unset or `false` otherwise. |

Get the Firebase Web app config values from the Firebase console: Project settings -> General ->
Your apps -> Web app (`lastresort-2b8b1` project). These values are safe to ship in a client
bundle — they are not secrets, access is enforced by Firestore/Storage security rules and by the
backend's own auth checks, not by hiding the config.

### Local demo / dev without real Firebase credentials

Set `VITE_USE_EMULATOR=true` and run the Firebase Local Emulator Suite (`firebase emulators:start
--only firestore,auth` from `app/`) alongside the backend (`server/`) pointed at the same
emulators. `VITE_FIREBASE_PROJECT_ID` still needs to match the project ID the emulators were
started against (e.g. `demo-lastresort` or `lastresort-2b8b1`); the other `VITE_FIREBASE_*` values
can be left blank since the emulator does not check credentials.

## Scripts

- `npm run dev` — start the Vite dev server with HMR.
- `npm run build` — type-check (`tsc -b`) then build a production bundle to `dist/`.
- `npm run preview` — serve the production build locally.
- `npm run lint` — run Oxlint.

## Architecture notes

- `src/lib/firebase.ts` — Firebase app/auth/firestore init, emulator wiring.
- `src/lib/api.ts` — fetch wrapper for the backend API, attaches the signed-in customer's Firebase
  ID token as `Authorization: Bearer` automatically when present.
- `src/lib/format.ts` — Pula formatting (`P1,500`, no decimals) and countdown/urgency helpers.
- `src/pages/AuctionListPage.tsx` — `/`, live auction grid. First paint from `GET /api/auctions`,
  then takes over from a Firestore `onSnapshot` listener on `auctionsPublic` for real-time updates.
- `src/pages/AuctionDetailPage.tsx` — `/auctions/:id`, gallery, live bid state, bid history, bid
  placement, watchlist, share-to-WhatsApp. Same REST-first-paint-then-listener pattern for both the
  auction document and its `publicBids` subcollection.
- Every state-changing action (bid, watch/unwatch) goes through `src/lib/api.ts` to the backend —
  the client never writes Firestore directly, matching the rest of this system's trust model.
- Bidding requires Firebase Phone Auth (`RecaptchaVerifier` + `signInWithPhoneNumber`) to obtain a
  verified-phone ID token before the backend will accept a bid.
- A bid is only ever shown as accepted after the backend responds `{ ok: true, ... }` to the
  `POST /api/auctions/:id/bid` call — the UI never assumes success from the click itself.
