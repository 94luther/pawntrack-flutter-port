import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, Timestamp, getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";

// Single shared Firebase Admin init, used by the Google Sheets bridge, the auction engine,
// the WhatsApp integration, and Amy. Previously each module that needed Firestore duplicated
// this initialization; centralising it here is what keeps `server/` and `apphosting/` easy to
// keep in sync (see docs/DEPLOYMENT.md) and avoids double-initializing the Admin SDK.
//
// Config precedence matches the pre-existing bridge behaviour: environment variables first,
// then `googleSheets.config.json` next to this package (same file local dev already used).

const __dirname = dirname(fileURLToPath(import.meta.url));

async function readJsonIfExists(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return {};
  }
}

async function readServiceAccount(json, file) {
  if (json) return JSON.parse(json);
  if (file) return JSON.parse(await readFile(file, "utf8"));
  throw new Error("Missing FIREBASE_SERVICE_ACCOUNT_JSON/FIREBASE_SERVICE_ACCOUNT_FILE (or the Google Sheets fallbacks).");
}

const localConfig = await readJsonIfExists(join(__dirname, "..", "googleSheets.config.json"));

// Firestore/Auth emulators (used by `npm test` and local demo mode, see docs/TESTING.md)
// don't check credentials at all, so no service account is required when they're active —
// only projectId matters. Real deploys (Cloud Run / Firebase App Hosting) always go through
// the credential path below.
const usingEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST);

const googleServiceAccountFile = process.env.GOOGLE_SERVICE_ACCOUNT_FILE || localConfig.googleServiceAccountFile;
const googleServiceAccountJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON || localConfig.googleServiceAccountJson;
const firebaseServiceAccountFile = process.env.FIREBASE_SERVICE_ACCOUNT_FILE || localConfig.firebaseServiceAccountFile || googleServiceAccountFile;
const firebaseServiceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || localConfig.firebaseServiceAccountJson || googleServiceAccountJson;
const firebaseAccount = usingEmulator ? null : await readServiceAccount(firebaseServiceAccountJson, firebaseServiceAccountFile);
const firebaseProjectId = process.env.FIREBASE_PROJECT_ID || localConfig.firebaseProjectId || firebaseAccount?.project_id || "demo-lastresort";
const firestoreDatabaseId = process.env.FIRESTORE_DATABASE_ID || localConfig.firestoreDatabaseId || "(default)";
const firebaseStorageBucket = process.env.FIREBASE_STORAGE_BUCKET || localConfig.firebaseStorageBucket || `${firebaseProjectId}.firebasestorage.app`;

export const firebaseApp = getApps().length
  ? getApps()[0]
  : initializeApp(
      usingEmulator
        ? { projectId: firebaseProjectId, storageBucket: firebaseStorageBucket }
        : { credential: cert(firebaseAccount), projectId: firebaseProjectId, storageBucket: firebaseStorageBucket }
    );

export const db = firestoreDatabaseId === "(default)" ? getFirestore(firebaseApp) : getFirestore(firebaseApp, firestoreDatabaseId);
export const bucket = getStorage(firebaseApp).bucket(firebaseStorageBucket);
export const auth = getAuth(firebaseApp);
export { FieldValue, Timestamp };

export const runtimeIds = {
  firebaseProjectId,
  firestoreDatabaseId,
  firebaseStorageBucket
};

export function cleanForFirestore(value) {
  if (Array.isArray(value)) {
    return value
      .map(v => (Array.isArray(v) ? { values: cleanForFirestore(v) } : cleanForFirestore(v)))
      .filter(v => v !== undefined);
  }
  if (value && typeof value === "object" && typeof value.toDate !== "function" && !(value instanceof Timestamp)) {
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, cleanForFirestore(v)]));
  }
  return value === undefined ? null : value;
}

export function cleanForJson(value) {
  if (Array.isArray(value)) return value.map(cleanForJson);
  if (value && typeof value === "object") {
    if (typeof value.toDate === "function") return value.toDate().toISOString();
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, cleanForJson(v)]));
  }
  return value;
}
