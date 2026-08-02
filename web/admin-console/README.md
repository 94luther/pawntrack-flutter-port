# Last Resort — Staff Console

Internal admin app for staff at Last Resort Pawnshop (Gaborone Main, Tlokweng) to run the live
auction system: create and manage lots, watch bids come in, send WhatsApp broadcast campaigns,
confirm payments and collections, and review the audit trail. Vite + React + TypeScript, Firebase
Auth (email/password) for staff sign-in, talks to the Node backend in `server/lib/` for every
mutation.

This app never writes auction, payment, or collection data to Firestore directly — every mutation
goes through the backend's `/api/admin/**` routes so it is validated and audited server-side. It
does read a few staff-only Firestore collections directly (`staffUsers` for role lookup, `payments`
and `collections` for listings, since the backend does not expose GET endpoints for those) — this
is allowed by `app/firestore.rules` (`allow read: if isStaff()`), and writes to those collections
are always denied client-side (`allow write: if false`), so reads are safe and mutations still only
happen through the authenticated API.

## Install

```
npm install
```

## Configure

Copy `.env.example` to `.env` and fill in the Firebase Web config for the `lastresort-2b8b1`
project (Project settings → General → Your apps → Web app, in the Firebase console).

```
cp .env.example .env
```

| Variable | Purpose |
|---|---|
| `VITE_FIREBASE_API_KEY` | Firebase Web API key |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase Auth domain |
| `VITE_FIREBASE_PROJECT_ID` | Firebase project id (`lastresort-2b8b1`) |
| `VITE_FIREBASE_STORAGE_BUCKET` | Firebase Storage bucket |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Firebase messaging sender id |
| `VITE_FIREBASE_APP_ID` | Firebase Web app id |
| `VITE_API_BASE` | Base URL of the backend API, e.g. `http://127.0.0.1:8810/api` in dev |
| `VITE_USE_EMULATOR` | `true` to connect Auth + Firestore to the local emulators (`127.0.0.1:9099` / `127.0.0.1:8080`) instead of production, for local dev/demo without real credentials |

## Run

```
npm run dev
```

Sign in with a Firebase email/password account that has a matching `staffUsers/{uid}` document
with `role` set to one of `owner`, `manager`, `staff`, `viewer`. Accounts without a valid staff
record are shown a message and signed out immediately — the console never renders admin UI for a
non-staff account, even though the backend independently rejects the same accounts.

Roles gate what the UI offers (the backend enforces the same rules, this only avoids showing
buttons that would fail):

- **viewer** — read-only across every screen.
- **staff** — can additionally publish/pause/resume/cancel/extend auctions and mark collections
  ready/collected.
- **manager** / **owner** — can additionally confirm payments and create/send broadcast
  campaigns and templates.

## Build

```
npm run build
```

Runs `tsc -b` followed by `vite build`. Output goes to `dist/`.

## Screens

- **Auctions** — list with status filters, a create form covering every field the backend's
  `createAuction()` accepts (pricing, schedule, anti-sniping, verification/deposit), and a detail
  view with publish/pause/resume/cancel/extend actions and a live bid feed (polls
  `/api/admin/auctions/:id/bids` every 4 seconds).
- **Broadcasts** — WhatsApp message templates and campaigns, with a rendered-message preview
  before sending and post-send stats (targeted/sent/delivered/read/failed/bids generated).
- **Payments & Collections** — winners' payment and collection status, with confirm/ready/collected
  actions. Listings are read live from Firestore (`payments`, `collections`) since there is no
  admin list endpoint for them; actions still go through the backend.
- **Activity** — the full audit log with a colored badge per `actor.source` (customer website,
  customer WhatsApp, administrator, automated process, Amy, backend system) and expandable
  before/after detail per entry.

## Notes

- Currency is always formatted as Botswana Pula with no decimals and comma thousands separators
  (`P1,500`).
- This app does not modify `server/lib/**` — it only calls the existing HTTP API.
