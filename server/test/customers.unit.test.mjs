// customers.mjs eagerly imports firebaseAdmin.mjs, which throws at import time if it finds
// neither a service account nor emulator env vars — even though normalizePhone/maskPhone below
// never touch Firestore. Setting the emulator env vars here just avoids that credential branch;
// it does not require the emulator to actually be running for these pure-function tests.
import "./helpers/env.mjs";
import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { normalizePhone, maskPhone } from "../lib/customers.mjs";

describe("normalizePhone", () => {
  test("Botswana local format with leading 0 (0712345678)", () => {
    assert.equal(normalizePhone("0712345678"), "+267712345678");
  });

  test("Botswana local format without leading 0 (71234567)", () => {
    assert.equal(normalizePhone("71234567"), "+26771234567");
  });

  test("already E.164 (+26771234567) passes through unchanged", () => {
    assert.equal(normalizePhone("+26771234567"), "+26771234567");
  });

  test("spaced format with country code (267 71 234 567)", () => {
    assert.equal(normalizePhone("267 71 234 567"), "+26771234567");
  });

  test("strips dashes, dots and parentheses", () => {
    assert.equal(normalizePhone("(267) 71-234.567"), "+26771234567");
  });

  test("00 international prefix is converted to +", () => {
    assert.equal(normalizePhone("0026771234567"), "+26771234567");
  });

  test("too short input is rejected", () => {
    assert.equal(normalizePhone("123"), null);
  });

  test("letters are rejected", () => {
    assert.equal(normalizePhone("abcdefgh"), null);
  });

  test("empty/null/undefined input is rejected", () => {
    assert.equal(normalizePhone(""), null);
    assert.equal(normalizePhone(null), null);
    assert.equal(normalizePhone(undefined), null);
  });
});

describe("maskPhone", () => {
  test("masks the middle of a normal E.164 number", () => {
    assert.equal(maskPhone("+26771234567"), "+267••••67");
  });

  test("falls back to a generic mask for very short/missing input", () => {
    assert.equal(maskPhone(""), "•••");
    assert.equal(maskPhone(null), "•••");
    assert.equal(maskPhone("+267"), "•••");
  });
});
