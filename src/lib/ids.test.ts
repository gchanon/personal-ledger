// Run: TZ=Asia/Bangkok node --import ./scripts/test-alias.mjs --test src/lib/ids.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { derivedId } from "./ids.ts";

const UUID8 = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Expected values computed independently with node:crypto createHash("sha256"),
// first 16 bytes, version 8 + RFC variant, and pasted as literals.
const vectors: [string, string][] = [
  ["recurring:r1:2026-11", "4271d8f7-8c22-80a1-ad98-ab660f629c03"],
  ["", "e3b0c442-98fc-8c14-9afb-f4c8996fb924"],
  ["เก๋า", "2efe2935-9272-8341-b074-c0e8f8be594d"],
  // uuid-shaped rule id; the raw hash byte 8 is 0xee (bits 7 and 6 set), so a wrong `& 0x3f` mask changes the output
  ["recurring:3f2b8c1e-5d4a-4b7e-9c10-2a6f8e0d1b34:2026-02", "e76cbcc6-97c4-82ac-ae5c-7c6536db0ad0"],
];
for (const [seed, want] of vectors) {
  test(`${seed.startsWith("recurring:") ? "[spec][tech]" : "[tech]"} known vector for seed ${JSON.stringify(seed)}`, async () => {
    assert.equal(await derivedId(seed), want);
  });
}

test("[spec][biz] same seed gives the same id", async () => {
  assert.equal(await derivedId("recurring:a:2026-11"), await derivedId("recurring:a:2026-11"));
});

test("[spec][biz] different rule or month gives a different id", async () => {
  const base = await derivedId("recurring:a:2026-11");
  assert.notEqual(base, await derivedId("recurring:a:2026-12"));
  assert.notEqual(base, await derivedId("recurring:b:2026-11"));
});

test("[spec][tech] id is a version 8, RFC variant, lowercase uuid", async () => {
  for (const seed of ["x", "", "recurring:r1:2026-11", "ค่าเช่า ๑๒๓", "a".repeat(100000)]) {
    assert.match(await derivedId(seed), UUID8);
  }
});

test("[tech] seeds differing in case or whitespace differ", async () => {
  const ids = await Promise.all(["abc", "ABC", "abc ", " abc"].map(derivedId));
  assert.equal(new Set(ids).size, 4);
});

test("[tech] OPEN QUESTION: NFC and NFD forms of the same text give different ids (pinned - current behaviour; the import page feeds OCR text as seed)", async () => {
  const nfc = "caf\u00e9";
  const nfd = "cafe\u0301";
  assert.notEqual(nfc, nfd);
  assert.equal(await derivedId(nfc), "850f7dc4-3910-8f89-8f88-79c0ed26fe69");
  assert.equal(await derivedId(nfd), "81ef060b-cd98-8dc7-824e-b5c1ada83c32");
});

test("[tech] returns a promise", async () => {
  const p = derivedId("x");
  assert.equal(p instanceof Promise, true);
  await p;
});

test("[tech] 1000 distinct seeds give 1000 distinct ids", async () => {
  const ids = await Promise.all(Array.from({ length: 1000 }, (_, i) => derivedId(`s${i}`)));
  assert.equal(new Set(ids).size, 1000);
});
