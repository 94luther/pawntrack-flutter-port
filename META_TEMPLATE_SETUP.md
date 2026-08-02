# Meta Message Template Setup

Drafts for every WhatsApp message template the auction system needs, ready to submit in Meta's
WhatsApp Manager, plus how each one maps to a `messageTemplates` Firestore document
(`database/firestore-collections.md`). All copy follows house style: Botswana Pula formatted as
`P1,500` (no decimals, comma thousands separator), no em dashes, concise and professional, no
emoji.

## Why templates are needed at all

WhatsApp's platform rule (not specific to this app): a business can send **free-form text** to a
customer only within 24 hours of that customer's last inbound message (the "session window").
Outside that window, only a **pre-approved message template** can be used to (re-)initiate
contact. Everything Amy sends as a direct reply to an inbound message is comfortably inside that
window and works fine as free text today. The cases where a template is genuinely required are the
ones where the backend notifies a customer **without them having just messaged first** — most
importantly **outbid notifications triggered by a website bid** (the outbid customer may not have
texted WhatsApp in days), broadcast campaigns, and any scheduled reminder (closing-soon, payment,
collection).

**Current implementation note, worth knowing before relying on this**: `server/lib/whatsapp.mjs`
and the callers in `auctionRoutes.mjs`/`amy.mjs` today always send outbid/bid-accepted/extension
notifications as `kind: "text"` (free text), regardless of session window. That will fail against
Meta's real Cloud API for any recipient outside their 24-hour window once `WHATSAPP_PROVIDER_MODE=cloud_api`
is live. Getting the templates below approved is a prerequisite; wiring the notification call
sites to use `kind: "template"` outside the session window (and to actually fill in `{{1}}`,
`{{2}}`, ... via the Graph API's `components` parameter array — the campaign send path currently
sends a template's `name`/`language` only, with no variable or button substitution wired in yet)
is follow-up backend work, not something this documentation task changes.

## Approval process and turnaround

1. WhatsApp Manager → Account tools → Message Templates → Create Template.
2. Choose a **category**: `UTILITY` for transactional/status messages tied to something the
   customer already did (a bid, a win, a payment due), `MARKETING` for anything promotional
   (new-lot announcements, broadcasts to people who haven't engaged with that specific lot).
   Meta reviews `MARKETING` more strictly than `UTILITY`.
3. Enter the template name (lowercase, letters/digits/underscore only), language, body text with
   `{{1}}`, `{{2}}`, ... placeholders, and a realistic **example value for every variable** — Meta
   rejects submissions with generic examples like "1" or "text".
4. Add buttons if any (quick-reply buttons only for these — no URL buttons needed here).
5. Submit. Automated review typically completes in a few minutes to a few hours; it can take up to
   24-48 hours, occasionally longer if flagged for manual review (more common for `MARKETING`
   category or anything mentioning money/prizes). A rejected template can be edited and
   resubmitted — Meta gives a reason.
6. Once `APPROVED`, the template can be sent to any WhatsApp user, session window or not.

## Firestore field mapping

Each row below becomes one `messageTemplates` document:

| Firestore field | Where it comes from |
|---|---|
| `name` | Internal display name (first column below). |
| `category` | `transactional` or `marketing` — mirrors this app's own `sendWhatsAppMessage({category})` distinction, not Meta's category. |
| `metaTemplateName` | The exact template name submitted to Meta (second column below). `null` until submitted. |
| `metaStatus` | `"draft"` until submitted, then `"submitted"`, then `"approved"` or `"rejected"` — update by hand (or via `POST /api/admin/templates`) as Meta's review progresses; nothing polls Meta's status automatically today. |
| `language` | Meta locale code, `"en"` for all of these. |
| `bodyText` | The body copy below, with `{{n}}` placeholders kept literally — this is what's rendered for preview in the admin console and (today) sent as the `renderedText`/plain-text fallback in mock mode. |
| `variables` | Ordered list describing each `{{n}}`, e.g. `["title", "auctionNumber", "currentBid"]` — used for admin-console preview substitution, not yet wired into the live Graph API send. |
| `buttons` | Array of `{type: "quick_reply", text: "..."}` where noted below. |

## Templates

### 1. New auction announcement
`metaTemplateName`: `lr_new_auction_announcement` — category `MARKETING`

> New at Last Resort {{1}}: {{2}}. Starting bid {{3}}. Closes {{4}}. Reply to this message to bid, or visit our site.

Variables: `branch`, `title`, `startingPrice` (e.g. `P1,200`), `closeAt` (e.g. `Sat 8 Aug, 5:00 PM`).
Buttons: quick reply "View this lot" → maps to Amy's `VIEW_AUCTION:<auctionId>` intent.

### 2. Auction closing soon
`metaTemplateName`: `lr_auction_closing_soon` — category `UTILITY`

> {{1}} ({{2}}) closes in {{3}}. Current bid {{4}}. Reply BID <amount> ON {{2}} before it closes.

Variables: `title`, `auctionNumber`, `timeRemaining` (e.g. `30 minutes`), `currentBid`.

### 3. Bid accepted
`metaTemplateName`: `lr_bid_accepted` — category `UTILITY`

> Your bid of {{1}} on {{2}} ({{3}}) was accepted. You are currently the highest bidder. Closes {{4}}.

Variables: `amount`, `title`, `auctionNumber`, `closeAt`.
Note: usually sent as free text in-session (this is what `amy.mjs`'s `placeBidAndReply` does
today); approved as a template anyway so a website-originated bid confirmation can also reach a
customer outside their WhatsApp session window if that's ever added.

### 4. Bid rejected
`metaTemplateName`: `lr_bid_rejected` — category `UTILITY`

> Your bid on {{1}} was not accepted. {{2}} Minimum next bid is {{3}}.

Variables: `auctionNumber`, `reasonMessage` (the human-readable message already produced by
`auctionEngine.mjs`'s `reject()`, e.g. "the current highest bid is P1,300"), `minimumNextBid`.

### 5. Outbid
`metaTemplateName`: `lr_outbid` — category `UTILITY`

> You have been outbid on {{1}} ({{2}}). Current bid is {{3}}. Minimum next bid is {{4}}. Reply BID <amount> ON {{2}} to bid again.

Variables: `title`, `auctionNumber`, `currentBid`, `minimumNextBid`.
This is the highest-priority template to get approved first — it's the one most likely to need to
reach someone outside their session window (see the note at the top of this file).

### 6. Auction extended
`metaTemplateName`: `lr_auction_extended` — category `UTILITY`

> {{1}} ({{2}}) was extended because a bid landed close to closing time. New closing time is {{3}}.

Variables: `title`, `auctionNumber`, `newCloseAt`.

### 7. Auction winner
`metaTemplateName`: `lr_auction_winner` — category `UTILITY`

> Congratulations. You won {{1}} ({{2}}) with a winning bid of {{3}}. Payment is due by {{4}}. Reply for payment instructions.

Variables: `title`, `auctionNumber`, `winningAmount`, `paymentDeadline`.
Buttons: quick reply "Payment options".

### 8. Payment reminder
`metaTemplateName`: `lr_payment_reminder` — category `UTILITY`

> Reminder: payment of {{1}} for {{2}} ({{3}}) is due by {{4}}. Visit our {{5}} branch or reply for payment options.

Variables: `amount`, `title`, `auctionNumber`, `paymentDeadline`, `branch`.

### 9. Collection reminder
`metaTemplateName`: `lr_collection_reminder` — category `UTILITY`

> Your item {{1}} ({{2}}) is ready for collection at our {{3}} branch. Please bring your ID and collect within 7 days.

Variables: `title`, `auctionNumber`, `branch`.

### 10. Auction cancelled
`metaTemplateName`: `lr_auction_cancelled` — category `UTILITY`

> {{1}} ({{2}}) has been cancelled. {{3}} Any deposit paid will be refunded in full.

Variables: `title`, `auctionNumber`, `reason` (e.g. "The item did not pass a final condition check.").

### 11. Verification required
`metaTemplateName`: `lr_verification_required` — category `UTILITY`

> To bid on {{1}} ({{2}}) you need {{3}} verification. Visit any Last Resort branch with your ID to verify your account.

Variables: `title`, `auctionNumber`, `requiredTier` (e.g. "basic" or "enhanced").

## Submission order recommendation

Submit `lr_outbid` and `lr_bid_accepted` first (highest send volume, most time-sensitive), then
`lr_auction_winner` and `lr_payment_reminder` (highest business importance — these touch money),
then the rest. Submitting a handful at a time rather than all eleven at once also makes it easier
to spot and fix a rejection reason before it repeats across every template.
