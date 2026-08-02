// Imported first (before any server/lib/*.mjs) by every emulator-backed test file, so
// firebaseAdmin.mjs sees emulator env vars already set at module-evaluation time regardless of
// what the invoking shell/CI exported. Real credentials are never touched here.
process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= "127.0.0.1:9099";
process.env.FIREBASE_PROJECT_ID ??= "demo-lastresort";
process.env.GCLOUD_PROJECT ??= process.env.FIREBASE_PROJECT_ID;
