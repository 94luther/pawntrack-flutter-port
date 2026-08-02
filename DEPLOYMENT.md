# Deployment

Nothing described here has been run yet — deploying to the live Firebase project
(`lastresort-2b8b1`) requires Luther's explicit go-ahead (see `HANDOVER.md` §0). This is the
reference for when that go-ahead is given.

## 1. Backend: pick one of two paths

Both `server/` and `apphosting/` contain a full, working, byte-identical copy of the backend (see
`ARCHITECTURE.md` §2 for why both exist). **Recommendation: deploy `server/` to Cloud Run and
retire `apphosting/`.** Reasoning: `app/firebase.json`'s existing Hosting rewrite
(`/api/** → run: pawntrack-api`) already points at the Cloud Run path, and the repo's git history
suggests that was the one intentionally kept as primary ("setup Hosting keeping App Hosting as a
future option") even though this was never fully re-confirmed with Luther. Running only one in
production avoids the two ever silently drifting out of sync.

### 1a. `server/` on Cloud Run (recommended)

From `server/`:

```powershell
gcloud run deploy pawntrack-api `
  --source . `
  --region europe-west1 `
  --project lastresort-2b8b1 `
  --allow-unauthenticated
```

`--allow-unauthenticated` is required — the API's own auth layer (`server/lib/auth.mjs`) is what
actually gates every route; Cloud Run's own IAM auth is not layered on top, since the public
auction-browsing routes need to be reachable with no Google-level auth at all. Set env vars and
secrets either as flags on this command (`--set-env-vars`, `--set-secrets`) or afterward via
`gcloud run services update pawntrack-api --region europe-west1`. See the checklist in §3.

Then deploy Hosting (from `app/`, since that's where `firebase.json`'s `/api/**` rewrite lives):

```powershell
firebase deploy --only hosting --project lastresort-2b8b1
```

This serves the built Flutter web app (`app/build/web`) plus proxies `/api/**` to the Cloud Run
service — matching the existing `app/firebase.json` rewrite config, unchanged by this work.

### 1b. `apphosting/` on Firebase App Hosting (fallback / until retired)

From the repo root (where the top-level `firebase.json`'s `apphosting.rootDir: apphosting` lives):

```powershell
firebase deploy --only apphosting:pawntrack-app --project lastresort-2b8b1
```

Env vars are declared in `apphosting/apphosting.yaml` (`env:` list) rather than passed on the
command line; secrets referenced there (`secret: pawntrack-service-account-json`) must already
exist in Secret Manager (`firebase apphosting:secrets:set <name>`). Add the new WhatsApp/auction
env vars to that file the same way the existing ones are declared, using `secret:` for
`WHATSAPP_ACCESS_TOKEN`/`WHATSAPP_APP_SECRET`/`INTERNAL_SWEEP_SECRET` and plain `value:` for
non-secret config like `WHATSAPP_PROVIDER_MODE`.

### Whichever path is chosen

Keep `server/lib/*.mjs` and `apphosting/lib/*.mjs` byte-identical for as long as both exist (see
`ARCHITECTURE.md` §2) — a diff between them is a bug waiting to happen, not an intentional fork.

## 2. Web apps: `web/customer-site` and `web/admin-console`

Both are static Vite builds (`npm run build` → `dist/`) and both belong on **Firebase Hosting in
the same `lastresort-2b8b1` project**, as two additional hosting sites alongside the existing
Flutter admin app's site — not a new Firebase project, and not merged into the existing single
Hosting config.

### One-time setup: create the hosting sites and targets

```powershell
firebase hosting:sites:create lastresort-auctions --project lastresort-2b8b1
firebase hosting:sites:create lastresort-admin --project lastresort-2b8b1
```

(Site IDs are examples — any available ID works, they show up in the final `*.web.app` URL.)

Then map each site to a short target name, once, from wherever the `.firebaserc` that will hold
these targets lives (either extend `app/.firebaserc` or create one at the repo root — either
works, `firebase target:apply` just needs to run against the right project):

```powershell
firebase target:apply hosting customer-site lastresort-auctions --project lastresort-2b8b1
firebase target:apply hosting admin-console lastresort-admin --project lastresort-2b8b1
```

### Hosting config

Add a `hosting` array (multiple sites) to whichever `firebase.json` now owns these targets, one
entry per target, each with its own `public`/`rewrites`:

```json
{
  "hosting": [
    {
      "target": "customer-site",
      "public": "../web/customer-site/dist",
      "rewrites": [{ "source": "**", "destination": "/index.html" }]
    },
    {
      "target": "admin-console",
      "public": "../web/admin-console/dist",
      "rewrites": [{ "source": "**", "destination": "/index.html" }]
    }
  ]
}
```

(Path is relative to wherever that `firebase.json` sits — adjust `../web/...` accordingly. If this
lives in `app/firebase.json` alongside the existing single-site `hosting` block, that block needs
a `"target"` too, since Firebase requires every site to be targeted once any site in the config
uses targets.)

### Build and deploy

```powershell
cd web/customer-site && npm install && npm run build && cd ../..
cd web/admin-console && npm install && npm run build && cd ../..
firebase deploy --only hosting:customer-site,hosting:admin-console --project lastresort-2b8b1
```

Each app's `.env.production` (or CI-injected env vars — see each app's own `.env.example` at
`web/customer-site/.env.example` and `web/admin-console/.env.example`) must have the production
Firebase Web config and `VITE_API_BASE` pointed at the deployed backend's real URL before running
`npm run build` — Vite bakes `VITE_*` values into the built bundle at build time, they are not
read at runtime from the server.

## 3. Firestore and Storage rules

Rules live at `app/firestore.rules` and `app/storage.rules`, deployed from `app/` (where
`app/firebase.json` declares them):

```powershell
cd app
firebase deploy --only firestore:rules,storage:rules --project lastresort-2b8b1
```

Deploy rules **before or together with** the first backend deploy that relies on them — the
previous rules were fully open (see `SECURITY.md`), so there's no ordering hazard in tightening
them, but deploying new backend routes that assume the new deny-by-default rules while the old
open rules are still live would (briefly) leave those collections writable by any signed-in
client.

## 4. Env var / secret checklist per deploy target

Real values are never checked into this repo. Each target's `.env.example` documents every
variable name; fill in real values only in the target's own env/secret configuration (Cloud Run
env/secrets, `apphosting.yaml` + Secret Manager, or the web app's local `.env`/CI secrets).

| Deploy target | Where env vars live | Reference |
|---|---|---|
| `server/` on Cloud Run | `gcloud run deploy --set-env-vars` / `--set-secrets`, or `gcloud run services update` after the fact | `server/.env.example` |
| `apphosting/` on Firebase App Hosting | `apphosting/apphosting.yaml` (`value:` for plain config, `secret:` for Secret Manager references) | `server/.env.example` (same variable set — `apphosting/lib` is a copy of `server/lib`) |
| `web/customer-site` | `.env` locally, or CI/build-time env injection before `npm run build` | `web/customer-site/.env.example` |
| `web/admin-console` | `.env` locally, or CI/build-time env injection before `npm run build` | `web/admin-console/.env.example` |

Secrets that must never be plain `value:` entries in `apphosting.yaml` or plain `--set-env-vars`
on Cloud Run (use Secret Manager / `--set-secrets` instead): `FIREBASE_SERVICE_ACCOUNT_JSON` /
`GOOGLE_SERVICE_ACCOUNT_JSON`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`,
`INTERNAL_SWEEP_SECRET`. Everything else in `server/.env.example` is non-secret config and is
fine as a plain env var.

## 5. After deploying

- Point the WhatsApp webhook at the real deployed backend URL and re-verify it (`WHATSAPP_SETUP.md` §4).
- Wire `/api/internal/sweep-auctions` to Cloud Scheduler (`OPERATIONS_RUNBOOK.md`).
- Confirm `VITE_USE_EMULATOR` is unset (or `false`) in both web apps' production builds — it
  should only ever be `true` for local dev.
- Smoke-test at minimum: browse `GET /api/auctions`, sign in to the admin console with a real
  `staffUsers` account, place one real bid end to end.
