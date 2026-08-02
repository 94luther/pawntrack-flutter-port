# WhatsApp Setup — from mock mode to a real Meta Cloud API integration

This system uses **only the official Meta WhatsApp Business Platform Cloud API**. There is no
WhatsApp Web automation, no unofficial client library, no browser-driven WhatsApp session
anywhere in this codebase — `server/lib/whatsapp.mjs` talks directly to `graph.facebook.com` over
HTTPS with a Meta-issued access token, and receives inbound messages only via Meta's own webhook
mechanism. If a future change ever needs a WhatsApp integration path other than the Cloud API,
that would be a new decision requiring explicit sign-off — it is not compatible with how this
system, or WhatsApp's own terms of service, are built.

## 1. Mock mode (default, what's running today)

`WHATSAPP_PROVIDER_MODE` unset or `mock`:

- Outbound "sends" write to Firestore (`outboundMessages`, and a human-readable copy in
  `demoSimulatorOutbox`) instead of calling Meta. No credentials needed.
- Inbound messages are injected via `POST /api/whatsapp/simulate-inbound` (see
  `server/demo/README.md`) instead of a real webhook delivery. This endpoint is hard-disabled
  (`404`) whenever `WHATSAPP_PROVIDER_MODE=cloud_api`, so there is no way to accidentally simulate
  traffic against a live integration.
- `verifySignature()` in `whatsapp.mjs` returns `true` unconditionally in mock mode (there's no
  app secret to check against), which is only safe because the real webhook route isn't reachable
  from the outside in a typical local/demo setup.

Everything below is what changes to go from this to a real, live WhatsApp Business number.

## 2. What you need in Meta Business Manager

In order, each depends on the previous one existing:

1. **A Meta Business Manager account** (business.facebook.com) for Last Resort Pawnshop, verified
   with real business details. Business verification can take from under a day to several days
   and is worth starting early — it gates template approval and higher messaging limits later.
2. **A Meta App** (developers.facebook.com/apps) of type "Business", owned by that Business
   Manager. This is where the WhatsApp product gets added and where the App Secret and webhook
   configuration live.
3. **The WhatsApp product added to that app.** In the app dashboard: Add Product → WhatsApp →
   Set up. This provisions a **WhatsApp Business Account (WABA)** and, for testing, a free Meta
   test phone number automatically.
4. **A phone number.** Two options:
   - Start with the **free Meta test number** Meta provisions automatically (see §4) — it can send
     to up to 5 verified recipient numbers and is the right way to test end-to-end before touching
     the real business number.
   - For production: either buy a number through Meta directly, or **migrate an existing number**
     (e.g. a current Last Resort business line) into the WABA. A number already active on the
     regular WhatsApp consumer or Business app must be deleted from that app first, since a number
     can only be registered to one WhatsApp product at a time.
5. **A System User with a permanent access token.** Business Settings → Users → System Users →
   Add. Assign it the WhatsApp Business Account with `whatsapp_business_messaging` (and
   `whatsapp_business_management` if templates will be managed via the API rather than the UI)
   permission, then generate a token. Unlike the short-lived token the App Dashboard shows by
   default, a System User token doesn't expire on a rolling basis — this is the one to put in
   production, not the 24-hour dashboard token.
6. **The App Secret**, from App Dashboard → App Settings → Basic. Used to verify that inbound
   webhook POSTs actually came from Meta (see §5).

## 3. Credential-to-env-var mapping

Set these wherever the backend runs (Cloud Run env vars / secrets, or Firebase App Hosting's
`apphosting.yaml` — see `DEPLOYMENT.md` for exactly how each deploy target takes secrets). Also
listed in `server/.env.example`.

| Env var | Where it comes from |
|---|---|
| `WHATSAPP_PROVIDER_MODE` | Set to `cloud_api` to go live. Anything else (or unset) stays in mock mode. |
| `WHATSAPP_PHONE_NUMBER_ID` | WhatsApp Manager → your phone number's details → "Phone number ID" (not the phone number itself — this is a separate numeric ID Meta assigns). |
| `WHATSAPP_ACCESS_TOKEN` | The permanent System User token from step 5 above. |
| `WHATSAPP_APP_SECRET` | App Dashboard → App Settings → Basic → App Secret (click "Show"). |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Not issued by Meta — you invent this string yourself (any random value works) and enter the same value in both this env var and Meta's webhook config in §5. |
| `WHATSAPP_GRAPH_API_VERSION` | Optional, defaults to `v21.0` in code. Match whatever Graph API version your app is configured for in App Dashboard → App Settings → Advanced, bump periodically as Meta deprecates old versions. |
| `WHATSAPP_MAX_MARKETING_PER_DAY` | Not a Meta credential — an internal rate limit (default 2) on how many `category: "marketing"` messages one contact can receive per rolling 24h, enforced by `whatsapp.mjs` regardless of what Meta itself allows. |

None of these are secret in the sense of being safe to commit — treat `WHATSAPP_ACCESS_TOKEN` and
`WHATSAPP_APP_SECRET` exactly like a database password.

## 4. Configuring the webhook in Meta's dashboard

1. Deploy the backend somewhere Meta can reach over HTTPS (a local machine won't work — Meta
   requires a public, valid-TLS endpoint). See `DEPLOYMENT.md`.
2. In the App Dashboard, under WhatsApp → Configuration → Webhook, click Edit and enter:
   - **Callback URL**: `https://<your-backend-host>/api/whatsapp/webhook`
   - **Verify token**: the exact same string you put in `WHATSAPP_WEBHOOK_VERIFY_TOKEN`.
3. Meta immediately sends a `GET` to that URL with `hub.mode=subscribe`, `hub.verify_token=...`,
   and `hub.challenge=...`. `verifyWebhookSubscription()` in `whatsapp.mjs` checks the token
   matches and echoes the challenge back — if that round-trip fails, double-check the env var is
   actually set on the running backend (not just locally) and that the URL is reachable.
4. Once verified, subscribe the webhook to the **`messages`** field (Manage → check the box next
   to `messages`). This is what makes inbound customer messages and delivery-status updates start
   arriving as `POST` requests.
5. Every inbound `POST` is checked against `X-Hub-Signature-256` using `WHATSAPP_APP_SECRET`
   (HMAC-SHA256, timing-safe compare, in `verifySignature()`). A signature mismatch returns `401`
   and the raw event is still logged to `webhookEvents` with `signatureValid: false` for
   investigation — it does not get processed as a real message.

## 5. Test with the Meta test number before the real one

Do this before touching the real Last Resort business number:

1. WhatsApp → API Setup in the App Dashboard shows the free test number and a "To" field where you
   can add up to 5 recipient numbers (your own phone, a colleague's) — each has to click a
   confirmation link Meta sends them once.
2. Point `WHATSAPP_PHONE_NUMBER_ID` at the test number's phone number ID (shown on the same page),
   set `WHATSAPP_PROVIDER_MODE=cloud_api`, deploy or run the backend with a webhook Meta can reach.
3. Send `BID 1500 ON LR-A-0001` (using a real seeded/created auction number) from one of the
   verified test recipient numbers to the test number, and confirm Amy replies correctly and a
   real `auctionBids` record is written — this exercises the exact same code path the production
   number will use, just through Meta's sandboxed test number.
4. Test the reverse direction too: trigger an outbid notification or a broadcast send and confirm
   it arrives on the test recipient's phone.
5. Only once that round-trip works end to end, repeat the phone-number step in §2 item 4 with the
   real business number, and re-point `WHATSAPP_PHONE_NUMBER_ID` (and re-verify the webhook if the
   host changed).

## 6. Message templates

Anything sent outside the 24-hour customer-initiated session window (broadcasts, closing-soon
reminders, payment reminders) must use a Meta-approved message template rather than free text —
see `META_TEMPLATE_SETUP.md` for the drafted templates and the approval process.

## 7. Rollback to mock mode

Setting `WHATSAPP_PROVIDER_MODE` back to unset/`mock` (or anything other than `cloud_api`)
immediately stops all outbound Graph API calls and re-enables `/api/whatsapp/simulate-inbound` —
useful if something goes wrong with the live integration and WhatsApp traffic needs to pause
without taking the rest of the backend down. Real inbound webhook deliveries from Meta will still
arrive and be recorded in `webhookEvents`/`inboundMessages` while in mock mode, but Amy's reply
will be written to `demoSimulatorOutbox` instead of actually sent — so a mid-incident rollback
should also involve pausing or removing the webhook subscription in Meta's dashboard if inbound
traffic needs to stop too.
