# PawnTrack HTML Dashboard (recreated)

`pawntrack-forecast-dashboard.html` is a recreation of the original single-file
PawnTrack Financial Forecasting dashboard (the pre-Flutter version built on
2026-06-10), rebuilt from the session transcript in `CHAT.md.txt` and the synced
**NEW ONE** Google Sheet snapshot embedded in it.

## Run it

Open the file directly in a browser (Chrome/Edge recommended for voice mode), or
serve it so the live backend endpoints resolve:

```bash
npx serve html          # or any static server / the pawntrack-ai-bridge backend
```

It loads React, Recharts, and Babel from unpkg, so it needs internet access on
first load.

## What's inside

- **Tabs:** Growth, Collections, Cash, Profit, Inventory, Active Pawns, Loans,
  Live, AI — same set as the final version of the original file.
- **Data:** the NEW ONE snapshot (Company Owned Items, OS Debts, Active Pawns,
  Damaged goods) with original sheet row numbers preserved for write-backs.
  Headline figures reproduce the original exactly: outstanding principal
  P 42,390, expected repayment P 56,200, inventory value P 80,000, expected net
  profit P 83,710, loss exposure P 10,100.
- **Actionable loans:** click a loan (Collections / Active Pawns / Loans / Live)
  to record a repayment or extend the due date; writes go to
  `/api/sheet-batch-update` and fall back to a local preview when no backend is
  connected.
- **Mark Inventory Sold:** sale price, pawned-for/cost basis (from `Amount
  paid`, then Active Pawns bundle matching, then manual), profit/loss, sale
  date, and days held.
- **AI Analysis:** six action buttons posting to `/api/analyze`, with a built-in
  local analyst fallback.
- **Hands-Free Mode:** continuous voice commands (webkitSpeechRecognition) plus
  a typed assistant on the Live tab; unmatched commands post to
  `/api/assistant-action`.
- **Live tab:** polls `/api/sheet-data` every 30 s and shows connection state;
  without credentials the app clearly labels itself as running on the snapshot.

The backend contract matches the original `pawntrack-ai-bridge.mjs`:
`GET /api/sheet-data`, `POST /api/sheet-batch-update`, `POST /api/analyze`,
`POST /api/assistant-action`.
