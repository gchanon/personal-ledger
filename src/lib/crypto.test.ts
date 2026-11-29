// Run: TZ=Asia/Bangkok node --import ./scripts/test-alias.mjs --test src/lib/crypto.test.ts
// createDataKey / rewrapDataKey are pinned to 600k PBKDF2 iterations (no parameter), so
// the 600k calls are kept to a minimum: one shared createDataKey, one rewrap, a few unwraps.
// Native crypto rejections are asserted by DOMException `.name`, not platform message text.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import {
  createDataKey,
  decryptJson,
  encryptJson,
  rewrapDataKey,
  unwrapDataKey,
  type WrappedKey,
} from "./crypto.ts";

const PASS = "correct horse battery staple";
let dek: CryptoKey;
let wrapped: WrappedKey;

before(async () => {
  ({ dek, wrapped } = await createDataKey(PASS)); // shared, read-only
});

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const flipLastByte = (s: string) => {
  const bytes = b64(s);
  bytes[bytes.length - 1] ^= 1;
  return btoa(String.fromCharCode(...bytes));
};

// --- createDataKey / unwrapDataKey -------------------------------------------------

test("[spec] createDataKey returns a 600k-iteration WrappedKey with a 16-byte salt", () => {
  assert.equal(wrapped.iterations, 600000);
  assert.equal(b64(wrapped.salt).length, 16);
  const [iv, key] = wrapped.wrapped.split(".");
  assert.equal(b64(iv).length, 12);
  // 32-byte DEK + 16-byte GCM tag
  assert.equal(b64(key).length, 48);
});

test("[spec] createDataKey makes a 256-bit AES-GCM key", () => {
  assert.equal(dek.algorithm.name, "AES-GCM");
  assert.equal((dek.algorithm as AesKeyAlgorithm).length, 256);
  assert.deepEqual([...dek.usages].sort(), ["decrypt", "encrypt"]);
});

test("[spec] unwrapDataKey with the right passphrase yields a key that reads the original's data", async () => {
  const unwrapped = await unwrapDataKey(PASS, wrapped);
  const fromOriginal = await encryptJson(dek, { a: 1 });
  const fromUnwrapped = await encryptJson(unwrapped, { b: 2 });
  assert.deepEqual(await decryptJson(unwrapped, fromOriginal), { a: 1 });
  assert.deepEqual(await decryptJson(dek, fromUnwrapped), { b: 2 });
});

test("[spec] unwrapDataKey rejects a wrong passphrase (OperationError)", async () => {
  await assert.rejects(unwrapDataKey("wrong", wrapped), { name: "OperationError" });
});

test("[tech] unwrapDataKey rejects a tampered wrapped key (OperationError)", async () => {
  const [iv, key] = wrapped.wrapped.split(".");
  const tampered = { ...wrapped, iterations: 1, wrapped: `${iv}.${flipLastByte(key)}` };
  await assert.rejects(unwrapDataKey(PASS, tampered), { name: "OperationError" });
});

test("[tech] unwrapDataKey honours stored.iterations (wrong count cannot unwrap)", async () => {
  // Same salt/blob, different iteration count => different KEK => auth failure.
  await assert.rejects(unwrapDataKey(PASS, { ...wrapped, iterations: 1 }), {
    name: "OperationError",
  });
});

test("[tech] unwrapDataKey rejects malformed storage (bad base64 / missing dot)", async () => {
  await assert.rejects(
    unwrapDataKey(PASS, { salt: "!!!", iterations: 1, wrapped: "AAAA.AAAA" }),
    { name: "InvalidCharacterError" },
  );
  // pinned - current behaviour: the missing part becomes atob(undefined) => invalid base64
  await assert.rejects(unwrapDataKey(PASS, { ...wrapped, iterations: 1, wrapped: "" }), {
    name: "InvalidCharacterError",
  });
});

test("[code] the unwrapped key is non-extractable; the created one is extractable", async () => {
  const unwrapped = await unwrapDataKey(PASS, wrapped);
  assert.equal(unwrapped.extractable, false);
  // Node names this InvalidAccessException, browsers InvalidAccessError.
  await assert.rejects(crypto.subtle.exportKey("raw", unwrapped), (e: Error) =>
    /^InvalidAccess/.test(e.name),
  );
  assert.equal(dek.extractable, true);
});

test("[tech] Thai passphrase round-trips through create and unwrap", async () => {
  const thai = "รหัสลับ๑๒๓ก๊วยเตี๋ยว";
  const made = await createDataKey(thai);
  const back = await unwrapDataKey(thai, made.wrapped);
  assert.deepEqual(await decryptJson(back, await encryptJson(made.dek, "ok")), "ok");
  await assert.rejects(unwrapDataKey("รหัสลับ", made.wrapped), { name: "OperationError" });
});

test("[tech] two createDataKey calls differ in salt, blob and key", async () => {
  const other = await createDataKey(PASS);
  assert.notEqual(other.wrapped.salt, wrapped.salt);
  assert.notEqual(other.wrapped.wrapped, wrapped.wrapped);
  await assert.rejects(decryptJson(other.dek, await encryptJson(dek, 1)), {
    name: "OperationError",
  });
});

// --- rewrapDataKey -----------------------------------------------------------------

test("[spec] rewrapDataKey: new passphrase unwraps the same DEK, old one no longer does", async () => {
  const old = await encryptJson(dek, { row: "untouched" });
  const rewrapped = await rewrapDataKey(dek, "new pass");

  assert.equal(rewrapped.iterations, 600000);
  assert.notEqual(rewrapped.salt, wrapped.salt);
  assert.notEqual(rewrapped.wrapped, wrapped.wrapped);

  const unwrapped = await unwrapDataKey("new pass", rewrapped);
  assert.deepEqual(await decryptJson(unwrapped, old), { row: "untouched" });
  await assert.rejects(unwrapDataKey(PASS, rewrapped), { name: "OperationError" });
});

// --- encryptJson / decryptJson -----------------------------------------------------

const values: [string, unknown][] = [
  ["object", { amount_minor: 128050, note: "กาแฟ" }],
  ["nested", { a: [1, { b: [null, true] }], c: {} }],
  ["string", "hello"],
  ["number", 42],
  ["true", true],
  ["false", false],
  ["null", null],
  ["empty string", ""],
  ["empty object", {}],
  ["empty array", []],
  ["Thai combining marks", "ก๊วยเตี๋ยว"],
  ["Thai digits", "๑๒๓๔๕๖๗๘๙๐"],
  ["emoji", "☕🥟"],
  ["zero", 0],
];
for (const [name, value] of values) {
  test(`[spec] round trip: ${name}`, async () => {
    assert.deepEqual(await decryptJson(dek, await encryptJson(dek, value)), value);
  });
}

test("[tech] round trip of a 1 MB string", async () => {
  const big = "ก".repeat(350_000);
  assert.equal(await decryptJson(dek, await encryptJson(dek, big)), big);
});

test("[spec] encryptJson uses a fresh IV: same value twice gives different payloads", async () => {
  const a = await encryptJson(dek, { x: 1 });
  const b = await encryptJson(dek, { x: 1 });
  assert.notEqual(a, b);
  assert.notEqual(a.split(".")[0], b.split(".")[0]);
  assert.deepEqual(await decryptJson(dek, a), { x: 1 });
  assert.deepEqual(await decryptJson(dek, b), { x: 1 });
});

test("[spec] payload is iv.data and does not contain the plaintext", async () => {
  const p = await encryptJson(dek, { note: "secret-note" });
  const parts = p.split(".");
  assert.equal(parts.length, 2);
  assert.equal(b64(parts[0]).length, 12);
  assert.ok(!p.includes("secret-note"));
  assert.ok(!new TextDecoder().decode(b64(parts[1])).includes("secret-note"));
});

test("[tech] encryptJson does not mutate its input", async () => {
  const input = { a: [1, 2], b: { c: "x" } };
  const copy = structuredClone(input);
  await encryptJson(dek, input);
  assert.deepEqual(input, copy);
});

test("[spec] decryptJson rejects a different key (OperationError)", async () => {
  const other = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
  await assert.rejects(decryptJson(other, await encryptJson(dek, { x: 1 })), {
    name: "OperationError",
  });
});

test("[spec] decryptJson rejects tampered data and tampered IV (OperationError)", async () => {
  const [iv, data] = (await encryptJson(dek, { x: 1 })).split(".");
  await assert.rejects(decryptJson(dek, `${iv}.${flipLastByte(data)}`), { name: "OperationError" });
  await assert.rejects(decryptJson(dek, `${flipLastByte(iv)}.${data}`), { name: "OperationError" });
});

test("[tech] decryptJson rejects malformed payloads", async () => {
  await assert.rejects(decryptJson(dek, "!!!.!!!"), { name: "InvalidCharacterError" });
  // pinned - current behaviour: no dot => undefined data part => invalid base64
  await assert.rejects(decryptJson(dek, ""), { name: "InvalidCharacterError" });
  await assert.rejects(decryptJson(dek, "AAAA"), { name: "InvalidCharacterError" });
  // valid base64 but wrong IV length for the data
  await assert.rejects(decryptJson(dek, "AAAA.AAAA"), { name: "OperationError" });
});

test("[tech] decryptJson rejects authentic ciphertext that is not JSON (SyntaxError)", async () => {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    dek,
    new TextEncoder().encode("not json{"),
  );
  const payload = `${btoa(String.fromCharCode(...iv))}.${btoa(String.fromCharCode(...new Uint8Array(ct)))}`;
  await assert.rejects(decryptJson(dek, payload), { name: "SyntaxError" });
});

// Values JSON cannot represent - pinned - current behaviour, open question for the owner.
test("[tech] pinned - current behaviour: NaN/Infinity become null, -0 becomes 0, Date becomes ISO string", async () => {
  const got = await decryptJson<unknown>(
    dek,
    await encryptJson(dek, { n: NaN, i: Infinity, z: -0, d: new Date(Date.UTC(2026, 10, 13)) }),
  );
  assert.deepEqual(got, { n: null, i: null, z: 0, d: "2026-11-13T00:00:00.000Z" });
});

test("[tech] pinned - current behaviour: undefined value rejects at decrypt (JSON.stringify gives undefined)", async () => {
  // encrypt succeeds (TextEncoder.encode(undefined) is empty); decrypt then fails to parse "".
  const payload = await encryptJson(dek, undefined);
  await assert.rejects(decryptJson(dek, payload), { name: "SyntaxError" });
});

test("[tech] encryptJson rejects a circular value (TypeError)", async () => {
  const a: Record<string, unknown> = {};
  a.self = a;
  await assert.rejects(encryptJson(dek, a), { name: "TypeError" });
});

// --- rewrap freshness + known-answer vector ------------------------------------------

test("[spec] rewrapDataKey draws a fresh 16-byte salt and 12-byte IV on every call", async () => {
  const a = await rewrapDataKey(dek, "p");
  const b = await rewrapDataKey(dek, "p");
  assert.notEqual(a.salt, b.salt);
  assert.equal(b64(a.salt).length, 16);
  assert.equal(b64(b.salt).length, 16);
  assert.notEqual(b64(a.salt).join(), new Uint8Array(16).join());
  const [ivA] = a.wrapped.split(".");
  const [ivB] = b.wrapped.split(".");
  assert.notEqual(ivA, ivB);
  assert.equal(b64(ivA).length, 12);
  assert.equal(b64(ivB).length, 12);
});

// Generated once with node:crypto webcrypto directly from the documented recipe
// (PBKDF2-HMAC-SHA256, 600k, 16-byte salt -> AES-GCM-256 KEK wraps raw DEK; payload = iv.ciphertext
// of JSON). If this fails, stored ledger_keys rows from existing users would stop unlocking.
const KAT_PASSPHRASE = "known-answer passphrase";
const KAT_WRAPPED: WrappedKey = {
  salt: "AQIDBAUGBwgJCgsMDQ4PEA==",
  iterations: 600000,
  wrapped: "ICEiIyQlJicoKSor./mdqWc2+CHGF7TEqL14HE70Gie5Fxb1rOGOGHZqGpdDn3WTRg+ulIQJtiD3YroQQ",
};
const KAT_PAYLOAD =
  "QEFCQ0RFRkdISUpL.jPUJqGp263ayxniXXRDc3luJH0ZcjTTQt+mrOZ0SeowhFGfrHzB4j7+17vX9/I57B8gbd2aVx0VU90qoYHnMhF9r5k9iXM89xXiaMzrlGA==";

test("[spec] known-answer: a stored WrappedKey unwraps and reads a stored payload", async () => {
  const key = await unwrapDataKey(KAT_PASSPHRASE, KAT_WRAPPED);
  assert.deepEqual(await decryptJson(key, KAT_PAYLOAD), {
    note: "ก๊วยเตี๋ยว",
    amount_minor: 128050,
  });
});

test("[tech] decryptJson ignores a third dot-separated part (pinned - current behaviour)", async () => {
  const payload = await encryptJson(dek, { n: 1 });
  assert.deepEqual(await decryptJson(dek, `${payload}.extra`), { n: 1 });
});
