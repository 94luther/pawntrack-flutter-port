import { test } from "node:test";
import assert from "node:assert/strict";

import { AuthError, requireStaff, requireWriteStaff, requireManager, requireCustomerPhone, requireInternalSecret } from "../lib/auth.mjs";

// Covers manual-test-checklist scenario #14 ("a non-admin attempts an admin action"): every
// admin/customer route must reject cleanly, with the right status code, before touching any
// data. What this file does NOT cover without the Auth emulator also running: a *valid* token
// belonging to a real non-staff account being rejected with 403 specifically (vs. no/garbage
// token being rejected with 401) — that needs FIREBASE_AUTH_EMULATOR_HOST set and a minted test
// token, which is a reasonable next addition once the combined Firestore+Auth emulator is
// running reliably in this environment (see HANDOVER.md for the flakiness encountered getting
// both running together this session). What's tested here — missing/garbage credentials always
// rejected, correct status codes, internal-secret gate — still meaningfully exercises the "an
// unauthenticated or garbage-credentialed caller cannot reach an admin/customer route" property.

function fakeReq(headers = {}) {
  return { headers };
}

test("requireStaff rejects a request with no Authorization header (401)", async () => {
  await assert.rejects(() => requireStaff(fakeReq()), (err) => {
    assert.ok(err instanceof AuthError);
    assert.equal(err.status, 401);
    return true;
  });
});

test("requireStaff rejects a garbage bearer token (401, not a crash)", async () => {
  await assert.rejects(() => requireStaff(fakeReq({ authorization: "Bearer not-a-real-token" })), (err) => {
    assert.ok(err instanceof AuthError);
    assert.equal(err.status, 401);
    return true;
  });
});

test("requireStaff rejects a malformed Authorization header (no Bearer prefix)", async () => {
  await assert.rejects(() => requireStaff(fakeReq({ authorization: "not-a-real-token" })), (err) => {
    assert.ok(err instanceof AuthError);
    assert.equal(err.status, 401);
    return true;
  });
});

test("requireWriteStaff and requireManager also reject with no credentials", async () => {
  await assert.rejects(() => requireWriteStaff(fakeReq()), (err) => err instanceof AuthError && err.status === 401);
  await assert.rejects(() => requireManager(fakeReq()), (err) => err instanceof AuthError && err.status === 401);
});

test("requireCustomerPhone rejects a request with no Authorization header (401)", async () => {
  await assert.rejects(() => requireCustomerPhone(fakeReq()), (err) => {
    assert.ok(err instanceof AuthError);
    assert.equal(err.status, 401);
    return true;
  });
});

test("requireCustomerPhone rejects a garbage token (401)", async () => {
  await assert.rejects(() => requireCustomerPhone(fakeReq({ authorization: "Bearer garbage" })), (err) => {
    assert.ok(err instanceof AuthError);
    assert.equal(err.status, 401);
    return true;
  });
});

test("requireInternalSecret rejects a missing header", () => {
  const originalSecret = process.env.INTERNAL_SWEEP_SECRET;
  process.env.INTERNAL_SWEEP_SECRET = "test-secret-value";
  try {
    assert.throws(() => requireInternalSecret(fakeReq()), (err) => {
      assert.ok(err instanceof AuthError);
      assert.equal(err.status, 401);
      return true;
    });
  } finally {
    process.env.INTERNAL_SWEEP_SECRET = originalSecret;
  }
});

test("requireInternalSecret rejects the wrong secret", () => {
  const originalSecret = process.env.INTERNAL_SWEEP_SECRET;
  process.env.INTERNAL_SWEEP_SECRET = "test-secret-value";
  try {
    assert.throws(() => requireInternalSecret(fakeReq({ "x-internal-secret": "wrong-value" })), (err) => {
      assert.ok(err instanceof AuthError);
      assert.equal(err.status, 401);
      return true;
    });
  } finally {
    process.env.INTERNAL_SWEEP_SECRET = originalSecret;
  }
});

test("requireInternalSecret accepts the correct secret", () => {
  const originalSecret = process.env.INTERNAL_SWEEP_SECRET;
  process.env.INTERNAL_SWEEP_SECRET = "test-secret-value";
  try {
    assert.doesNotThrow(() => requireInternalSecret(fakeReq({ "x-internal-secret": "test-secret-value" })));
  } finally {
    process.env.INTERNAL_SWEEP_SECRET = originalSecret;
  }
});

test("requireInternalSecret fails closed (500) if the server has no secret configured at all", () => {
  const originalSecret = process.env.INTERNAL_SWEEP_SECRET;
  delete process.env.INTERNAL_SWEEP_SECRET;
  try {
    assert.throws(() => requireInternalSecret(fakeReq({ "x-internal-secret": "anything" })), (err) => {
      assert.ok(err instanceof AuthError);
      assert.equal(err.status, 500);
      return true;
    });
  } finally {
    if (originalSecret !== undefined) process.env.INTERNAL_SWEEP_SECRET = originalSecret;
  }
});
