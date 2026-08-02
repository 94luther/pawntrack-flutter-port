# PawnTrack + Last Resort Auctions

This repo has two parts now:

- **PawnTrack** — the original Flutter web/mobile admin app for Last Resort Pawnshop's loan and
  inventory ledger, plus its Node.js backend. See `docs/SETUP.md`.
- **Last Resort Auctions** — a live hybrid WhatsApp + web auction system built on top of the same
  Firebase project, on branch `feature/live-auctions`. Start with `HANDOVER.md` for the full
  picture (business context, what existed before, architecture decisions, current status), then
  `ARCHITECTURE.md` for how the pieces fit together.

## Structure

- `app/` — Flutter admin app (PawnTrack). Firestore rules/indexes for the whole project also live
  here (`app/firestore.rules`, `app/firestore.indexes.json`, `app/storage.rules`).
- `server/` — Node.js backend: the original Google Sheets/Firestore sync bridge, plus (in
  `server/lib/`) the authoritative auction bidding engine, WhatsApp Cloud API integration, and
  Amy's WhatsApp conversation handling. This is the canonical copy — see `server/lib/` for the
  auction system's core logic.
- `apphosting/` — a second, kept-in-sync deploy target for the same backend (Firebase App
  Hosting, vs. `server/`'s Cloud Run). See `ARCHITECTURE.md` for why both exist and which one to
  keep long-term.
- `database/` — Firestore data model documentation (`firestore-collections.md` covers every
  collection, old and new).
- `web/customer-site/` — the public live-auction website (browse, watch, bid).
- `web/admin-console/` — the staff auction admin panel (create/publish auctions, broadcasts,
  payments, activity feed).
- `docs/` — original PawnTrack setup notes (`SETUP.md`).
- Root-level `.md` files — the auction system's documentation suite: `ARCHITECTURE.md`,
  `WHATSAPP_SETUP.md`, `META_TEMPLATE_SETUP.md`, `DEPLOYMENT.md`, `SECURITY.md`, `TESTING.md`,
  `OPERATIONS_RUNBOOK.md`.

## Where to start

- Continuing the auction system build: read `HANDOVER.md` first, it's kept current.
- Running it locally / demoing it: `server/demo/README.md` (once built) and `TESTING.md`.
- Deploying: `DEPLOYMENT.md`.
- Connecting a real WhatsApp Business number: `WHATSAPP_SETUP.md` and `META_TEMPLATE_SETUP.md`.
