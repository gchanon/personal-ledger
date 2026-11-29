// Run: TZ=Asia/Bangkok node --import ./scripts/test-alias.mjs --test src/lib/envelope.test.ts
// Native crypto rejections are asserted by DOMException `.name`, not platform message text.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { LEGACY_COLUMNS, ROUTING, open, seal, type Cipher } from "./envelope.ts";

let dek: CryptoKey;
let e2ee: Cipher;

before(async () => {
  dek = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
  e2ee = { mode: "e2ee", dek };
});

const MISSING_KEY = "ไม่มีกุญแจสำหรับถอดรหัสแถวนี้";

const rows: Record<string, Record<string, unknown>> = {
  transactions: {
    id: "t1", ledger_id: "L1", updated_at: "2026-11-13T07:32:00.000Z", deleted_at: null,
    occurred_at: "2026-11-13T14:32:00+07:00", amount_minor: 128050, currency: "THB",
    kind: "expense", wallet_id: "w1", category_id: "c1", note: "ก๊วยเตี๋ยว ☕",
  },
  categories: {
    id: "c1", ledger_id: "L1", updated_at: "2026-11-13T07:32:00.000Z", deleted_at: null,
    name: "อาหาร", kind: "expense", icon: "🍜", bucket: "daily", daily_excluded: true,
  },
  wallets: {
    id: "w1", ledger_id: "L1", updated_at: "2026-11-13T07:32:00.000Z", deleted_at: null,
    name: "กระเป๋าตังค์", kind: "cash",
  },
  presets: {
    id: "p1", ledger_id: "L1", sort_order: 3, updated_at: "2026-11-13T07:32:00.000Z",
    deleted_at: null, label: "กาแฟ", icon: "☕", kind: "expense", amount_minor: 6000,
    category_id: "c1", wallet_id: "w1", note: "",
  },
  recurring: {
    id: "r1", ledger_id: "L1", updated_at: "2026-11-13T07:32:00.000Z",
    deleted_at: "2026-11-14T00:00:00.000Z", label: "ค่าเช่า", icon: "🏠", kind: "expense",
    amount_minor: 800000, category_id: "c1", wallet_id: "w1", note: "0", day_of_month: 1,
    start_month: "2026-11",
  },
};
const clone = <T,>(v: T): T => structuredClone(v);

test("[spec] ROUTING lists exactly the documented plaintext columns", () => {
  const base = ["id", "ledger_id", "updated_at", "deleted_at"];
  assert.deepEqual(ROUTING, {
    transactions: base,
    categories: base,
    wallets: base,
    presets: ["id", "ledger_id", "sort_order", "updated_at", "deleted_at"],
    recurring: base,
  });
});

test("[spec] LEGACY_COLUMNS lists every plaintext content column per table (written out by hand)", () => {
  assert.deepEqual(LEGACY_COLUMNS, {
    transactions: ["occurred_at", "amount_minor", "currency", "kind", "wallet_id", "category_id", "note"],
    categories: ["name", "kind", "icon", "bucket", "daily_excluded"],
    wallets: ["name", "kind"],
    presets: ["label", "icon", "kind", "amount_minor", "category_id", "wallet_id", "note"],
    recurring: [
      "label", "icon", "kind", "amount_minor", "category_id", "wallet_id", "note",
      "day_of_month", "start_month",
    ],
  });
});

test("[spec] e2ee seal of a transaction, expected object written as literals", async () => {
  const { payload, ...rest } = await seal(e2ee, "transactions", clone(rows.transactions));
  assert.equal(typeof payload, "string");
  assert.deepEqual(rest, {
    occurred_at: null, amount_minor: null, currency: null, kind: null,
    wallet_id: null, category_id: null, note: null,
    id: "t1", ledger_id: "L1", updated_at: "2026-11-13T07:32:00.000Z", deleted_at: null,
  });
});

test("[tech] every table has rows, ROUTING and LEGACY_COLUMNS, and they do not overlap", () => {
  assert.deepEqual(Object.keys(LEGACY_COLUMNS).sort(), Object.keys(ROUTING).sort());
  for (const t of Object.keys(ROUTING)) {
    assert.ok(rows[t], t);
    assert.deepEqual(ROUTING[t].filter((c) => LEGACY_COLUMNS[t].includes(c)), [], t);
  }
});

for (const table of Object.keys(rows)) {
  test(`[spec] e2ee seal ${table}: routing in plaintext, legacy columns explicit null, content only in payload`, async () => {
    const row = rows[table];
    const sealed = await seal(e2ee, table, clone(row));

    const want: Record<string, unknown> = {};
    for (const c of LEGACY_COLUMNS[table]) want[c] = null;
    for (const c of ROUTING[table]) want[c] = row[c];

    const { payload, ...rest } = sealed;
    assert.equal(typeof payload, "string");
    assert.deepEqual(rest, want);
    for (const c of LEGACY_COLUMNS[table]) assert.ok(Object.hasOwn(sealed, c), c);
    // no content string of this table leaks into the raw payload or its decoded bytes
    const [, data] = (payload as string).split(".");
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
    for (const [k, v] of Object.entries(row)) {
      if (typeof v !== "string" || ROUTING[table].includes(k) || v.length < 4) continue; // short values match base64 by chance
      assert.ok(!String(payload).includes(v), `${table}.${k}`);
      assert.ok(!decoded.includes(v), `${table}.${k} (decoded)`);
    }
  });

  test(`[spec] e2ee seal then open ${table} restores every field, dirty 0`, async () => {
    const row = rows[table];
    const got = await open(e2ee, await seal(e2ee, table, clone(row)));
    assert.deepEqual(got, { ...row, dirty: 0 });
  });
}

test("[spec] presets.sort_order is plaintext; no other table has sort_order in routing", async () => {
  const sealed = await seal(e2ee, "presets", clone(rows.presets));
  assert.equal(sealed.sort_order, 3);
  for (const t of ["transactions", "categories", "wallets", "recurring"]) {
    assert.ok(!ROUTING[t].includes("sort_order"), t);
  }
});

test("[tech] seal does not mutate the input row (both modes)", async () => {
  for (const cipher of [e2ee, { mode: "plaintext", dek: null } as Cipher]) {
    const row = clone(rows.transactions);
    await seal(cipher, "transactions", row);
    assert.deepEqual(row, rows.transactions);
  }
});

test("[spec] e2ee seal uses a fresh IV: same row twice gives different payloads", async () => {
  const a = await seal(e2ee, "wallets", clone(rows.wallets));
  const b = await seal(e2ee, "wallets", clone(rows.wallets));
  assert.notEqual(a.payload, b.payload);
});

test("[tech] e2ee round trip keeps null, empty string, 0 and drops undefined keys", async () => {
  const row = { id: "t9", ledger_id: "L1", updated_at: "u", deleted_at: null, note: "", amount_minor: 0, wallet_id: null, extra: undefined };
  const got = await open(e2ee, await seal(e2ee, "transactions", clone(row)));
  // pinned - current behaviour: undefined-valued content keys vanish through JSON, and legacy
  // columns the row never had come back as explicit null (the blanked columns ride along in routing)
  assert.deepEqual(got, { id: "t9", ledger_id: "L1", updated_at: "u", deleted_at: null, note: "", amount_minor: 0, wallet_id: null, occurred_at: null, currency: null, kind: null, category_id: null, dirty: 0 });
});

test("[code] e2ee seal puts unlisted fields into the payload, not plaintext", async () => {
  const sealed = await seal(e2ee, "wallets", { id: "w", ledger_id: "L", updated_at: "u", deleted_at: null, name: "n", kind: "k", surprise: "x" });
  assert.ok(!Object.hasOwn(sealed, "surprise"));
  const got = await open<Record<string, unknown>>(e2ee, sealed);
  assert.equal(got.surprise, "x");
});

test("[tech] pinned - current behaviour: e2ee seal of an unknown table throws TypeError (spec silent)", async () => {
  await assert.rejects(seal(e2ee, "nope", { id: "x" }), { name: "TypeError" });
});

test("[tech] pinned - current behaviour: open takes routing columns from the server row as-is", async () => {
  const forged = await seal(e2ee, "wallets", { id: "w", ledger_id: "L", updated_at: "u", deleted_at: null, name: "n", kind: "k" });
  const crafted = { ...forged, id: "server-id" };
  const got = await open<Record<string, unknown>>(e2ee, crafted);
  assert.equal(got.id, "server-id");
});

// --- plaintext mode ------------------------------------------------------------------

test("[spec] plaintext seal keeps content in its own columns and clears payload to explicit null", async () => {
  const row = clone(rows.transactions);
  const got = await seal({ mode: "plaintext", dek: null }, "transactions", row);
  assert.deepEqual(got, { ...rows.transactions, payload: null });
  assert.ok(Object.hasOwn(got, "payload"));
});

test("[spec] plaintext seal clears stale payload even when a dek is still present", async () => {
  const row = { ...clone(rows.wallets), payload: "stale.cipher" };
  const got = await seal({ mode: "plaintext", dek }, "wallets", row);
  assert.deepEqual(got, { ...rows.wallets, payload: null });
});

test("[spec] 9.4 dirty-loop trap: plaintext open of a row without payload is NOT marked dirty", async () => {
  const row = clone(rows.wallets);
  const got = await open({ mode: "plaintext", dek: null }, { ...row, payload: null });
  assert.deepEqual(got, { ...row, dirty: 0 });
  assert.equal((got as { dirty: number }).dirty, 0);
});

test("[spec] 9.4 e2ee open of a legacy row without payload is marked dirty=1 so it gets re-encrypted", async () => {
  const row = clone(rows.wallets);
  const got = await open(e2ee, { ...row, payload: null });
  assert.deepEqual(got, { ...row, dirty: 1 });
});

test("[code] payload absent, undefined, '' and non-string all take the no-payload branch", async () => {
  const row = clone(rows.wallets);
  const plain: Cipher = { mode: "plaintext", dek: null };
  for (const payload of [undefined, 0, {}]) {
    assert.deepEqual(await open(plain, { ...row, payload }), { ...row, dirty: 0 });
    assert.deepEqual(await open(e2ee, { ...row, payload }), { ...row, dirty: 1 });
  }
  assert.deepEqual(await open(plain, clone(row)), { ...row, dirty: 0 });
});

test("[tech] pinned - current behaviour: empty-string payload is treated as ciphertext and rejects", async () => {
  await assert.rejects(open(e2ee, { id: "w", payload: "" }), { name: "InvalidCharacterError" });
  await assert.rejects(open({ mode: "plaintext", dek: null }, { id: "w", payload: "" }), {
    message: MISSING_KEY,
  });
});

test("[tech] pinned - current behaviour: plaintext seal accepts an unknown table without error", async () => {
  assert.deepEqual(await seal({ mode: "plaintext", dek: null }, "nope", { id: "x", a: 1 }), {
    id: "x", a: 1, payload: null,
  });
});

test("[spec] plaintext cipher that still holds a dek opens leftover ciphertext once", async () => {
  const sealed = await seal(e2ee, "transactions", clone(rows.transactions));
  const got = await open({ mode: "plaintext", dek }, sealed);
  assert.deepEqual(got, { ...rows.transactions, dirty: 0 });
});

test("[spec] open with payload but plaintext dek null throws the missing-key message", async () => {
  const sealed = await seal(e2ee, "wallets", clone(rows.wallets));
  await assert.rejects(open({ mode: "plaintext", dek: null }, sealed), { message: MISSING_KEY });
});

test("[spec] open rejects a wrong key (OperationError)", async () => {
  const sealed = await seal(e2ee, "wallets", clone(rows.wallets));
  const other = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await assert.rejects(open({ mode: "e2ee", dek: other }, sealed), { name: "OperationError" });
});

test("[spec] open rejects a tampered payload (OperationError)", async () => {
  const sealed = await seal(e2ee, "wallets", clone(rows.wallets));
  const [iv, data] = (sealed.payload as string).split(".");
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  bytes[0] ^= 1;
  const bad = `${iv}.${btoa(String.fromCharCode(...bytes))}`;
  await assert.rejects(open(e2ee, { ...sealed, payload: bad }), { name: "OperationError" });
});

test("[tech] open does not mutate its input row", async () => {
  const sealed = await seal(e2ee, "wallets", clone(rows.wallets));
  const copy = clone(sealed);
  await open(e2ee, sealed);
  assert.deepEqual(sealed, copy);
});

test("[spec] Cipher cannot be built as e2ee without a key (compile-time)", () => {
  // @ts-expect-error e2ee requires a CryptoKey
  const noKey: Cipher = { mode: "e2ee" };
  // @ts-expect-error null is not allowed under e2ee
  const nullKey: Cipher = { mode: "e2ee", dek: null };
  const okPlain: Cipher = { mode: "plaintext", dek: null };
  assert.equal(okPlain.mode, "plaintext");
  void noKey; void nullKey;
});
