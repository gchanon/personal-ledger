// Run: TZ=Asia/Bangkok node --import ./scripts/test-alias.mjs --test src/lib/money.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatBaht, formatMinor, parseToMinor } from "./money.ts";

// [spec][biz]: "80.5" -> 8050, null when not a positive amount. Float traps are [tech].
const spec: [string, string, number | null][] = [
  ["decimal one place", "80.5", 8050],
  ["whole number", "100", 10000],
  ["one satang", "0.01", 1],
  ["zero is not positive", "0", null],
  ["negative", "-5", null],
  ["empty", "", null],
  ["letters", "abc", null],
  ["0.29 does not become 28 (float trap)", "0.29", 29],
  ["1.15 float trap", "1.15", 115],
  ["19.99 float trap", "19.99", 1999],
];
for (const [name, input, want] of spec) {
  test(`${/float trap/.test(name) ? "[tech]" : "[spec][biz]"} parseToMinor ${name}: ${JSON.stringify(input)}`, () => {
    assert.equal(parseToMinor(input), want);
  });
}

// [tech] / [code]: pinned - current behaviour (not stated by the spec).
// OPEN QUESTIONS (undecided, pinned only):
//  (a) more than 2 decimals: "0.105" is rejected, not rounded.
//  (d) no upper cap: above ~90T baht the result is silently wrong by satang ("90071992547409.93"
//      -> 9007199254740994) and 99999999999999999999 returns 1e22.
const pinned: [string, string, number | null][] = [
  ["one decimal 0.1", "0.1", 10],
  ["three decimals rejected", "0.105", null],
  ["surrounding spaces trimmed", " 80.5 ", 8050],
  ["inner space rejected", "8 0", null],
  ["whitespace only", "   ", null],
  ["lone dot", ".", null],
  ["leading dot", ".5", 50],
  ["trailing dot", "5.", 500],
  ["leading zeros", "00.5", 50],
  ["NaN text", "NaN", null],
  ["Infinity text", "Infinity", null],
  ["exponent", "1e3", null],
  ["hex", "0x10", null],
  ["negative zero", "-0", null],
  ["0.00", "0.00", null],
  ["plus sign", "+5", null],
  ["Thai digits", "๑๒๓", null],
  ["two dots", "1.2.3", null],
  ["huge value returns an unsafe integer", "99999999999999999999", 1e22],
  ["safe-integer boundary, still exact", "90071992547409.91", 9007199254740991],
  ["just above the boundary is off by 1 satang", "90071992547409.93", 9007199254740994],
  ["NBSP is trimmed", "\u00a080.5", 8050],
  ["tab and newline are trimmed", "\t80.5\n", 8050],
  ["currency suffix rejected", "80.50 บาท", null],
  ["currency prefix rejected", "฿80.50", null],
  ["full-width digits rejected", "１２３", null],
  ["Unicode minus rejected", "−5", null],
];
for (const [name, input, want] of pinned) {
  test(`[tech] pinned - current behaviour: parseToMinor ${name}: ${JSON.stringify(input)}`, () => {
    assert.equal(parseToMinor(input), want);
  });
}

// Comma rule.
// [spec] = the user's own words only:
//   "ผมว่าต้องแก้ เพราะ , มันไม่ได้สื่อถึงทศนิยม" (a comma never means a decimal point), and
//   "Reject it" (a first group that starts with 0 before a comma is rejected).
const commaSpec: [string, string][] = [
  ["decimal comma", "1,5"],
  ["decimal-looking comma", "1,23"],
  ["leading-zero first group", "000,123"],
  ["zero first group", "0,500"],
  ["zero first group, small amount", "0,123"],
  ["grouped zero", "0,000"],
];
for (const [name, input] of commaSpec) {
  test(`[spec][biz] parseToMinor rejects comma: ${name}: ${JSON.stringify(input)}`, () => {
    assert.equal(parseToMinor(input), null);
  });
}

// [assumed rule]: the grouping rule is the ORCHESTRATOR'S READING of the requirement, not the
// user's words: a comma is accepted only as a thousands separator in the integer part, first
// group 1-3 digits, then groups of exactly 3. Anything else containing a comma returns null.
const assumedValid: [string, string, number][] = [
  ["one thousands separator with decimals", "1,234.50", 123450],
  ["one thousands separator, one decimal", "1,234.5", 123450],
  ["round thousand", "1,000", 100000],
  ["two-digit first group, round", "10,000", 1000000],
  ["three-digit first group, one decimal", "100,000.5", 10000050],
  ["two thousands separators", "1,234,567", 123456700],
  ["two-digit first group", "12,345", 1234500],
  ["three-digit first group", "123,456.7", 12345670],
];
for (const [name, input, want] of assumedValid) {
  test(`[assumed rule][biz] parseToMinor accepts comma as thousands separator: ${name}: ${JSON.stringify(input)}`, () => {
    assert.equal(parseToMinor(input), want);
  });
}

const assumedInvalid: [string, string][] = [
  ["single-digit groups", "1,2,3"],
  ["two-digit group after comma", "12,34"],
  ["four-digit group after comma", "1,2345"],
  ["leading comma", ",5"],
  ["leading comma before a full group", ",123"],
  ["leading comma before a full group with decimals", ",123.45"],
  ["trailing comma", "5,"],
  ["double comma", "1,,234"],
  ["comma in fraction after dot (European style)", "1.234,5"],
  ["short last group", "1,234,5"],
  ["comma after a fraction", ".5,0"],
  ["four-digit first group", "1234,567"],
  ["comma inside decimals", "1,234.5,0"],
  ["lone comma", ","],
  ["very long grouped number with one bad group", "1,234,567,89,123.45"],
];
for (const [name, input] of assumedInvalid) {
  test(`[assumed rule][biz] parseToMinor rejects misplaced comma: ${name}: ${JSON.stringify(input)}`, () => {
    assert.equal(parseToMinor(input), null);
  });
}

// [tech] grouped numbers at the edges. Not stated by the requirement: pinned - current behaviour.
const commaTech: [string, string, number | null][] = [
  ["surrounding spaces around a grouped number", " 1,234.50 ", 123450],
  ["tab and newline around a grouped number", "\t1,234\n", 123400],
  ["space next to a comma rejected", "1, 234", null],
  ["very long grouped number", "1,234,567,890,123.45", 123456789012345],
  ["grouped number with trailing dot", "1,234.", 123400],
  ["grouped number with three decimals rejected", "1,234.567", null],
  ["negative grouped number", "-1,234", null],
  ["full-width comma lookalike rejected", "1\uff0c234", null],
  ["Arabic thousands separator lookalike rejected", "1\u066c234", null],
  ["apostrophe separator rejected", "1'234", null],
];
for (const [name, input, want] of commaTech) {
  test(`[tech] pinned - current behaviour: parseToMinor ${name}: ${JSON.stringify(input)}`, () => {
    assert.equal(parseToMinor(input), want);
  });
}

test("[tech] parseToMinor comma check is fast on a long comma string", () => {
  const input = "1" + ",123".repeat(50_000) + ",12x";
  const t0 = performance.now();
  assert.equal(parseToMinor(input), null);
  assert.ok(performance.now() - t0 < 100, "took over 100 ms");
});

test("[tech] parseToMinor is idempotent and returns integers", () => {
  for (const s of ["80.5", "0.29", "1,234.50"]) {
    const a = parseToMinor(s);
    assert.equal(a, parseToMinor(s));
    assert.equal(Number.isInteger(a), true);
  }
});

// formatMinor: pinned literals, th-TH locale
const minorCases: [number, string][] = [
  [8050, "80.50"],
  [0, "0.00"],
  [1, "0.01"],
  [-150, "-1.50"],
  [123456789, "1,234,567.89"],
  [NaN, "NaN"],
  [Infinity, "∞"],
  [-0, "-0.00"],
  [0.5, "0.01"],
];
for (const [m, want] of minorCases) {
  test(`[tech] pinned - current behaviour: formatMinor(${Object.is(m, -0) ? "-0" : m}) = ${want}`, () => {
    assert.equal(formatMinor(m), want);
  });
}

test("[spec][tech] formatMinor shows satang and round trips a plain amount", () => {
  assert.equal(formatMinor(parseToMinor("80.50")!), "80.50");
});

// formatBaht: [spec] only "rounded whole baht" (non-tie values); everything else is [tech]/[code].
// OPEN QUESTIONS: (c) negative/non-finite output ("฿-0", "฿NaN"); (e) negative ties round toward +Infinity.
const bahtCases: [number, string][] = [
  [0, "฿0"],
  [99, "฿1"],
  [100, "฿1"],
  [149, "฿1"],
  [150, "฿2"],
  [949, "฿9"],
  [951, "฿10"],
  [150000, "฿1,500"],
  [123456789, "฿1,234,568"],
  [-150000, "฿-1,500"],
  [-50, "฿-0"],
  [-0, "฿-0"],
  [NaN, "฿NaN"],
  [Infinity, "฿∞"],
  [250, "฿3"],
  [-150, "฿-1"], // tie rounds toward +Infinity: asymmetric with 150 -> ฿2 (open question e)
  [-250, "฿-2"], // asymmetric with 250 -> ฿3
];
for (const [m, want] of bahtCases) {
  test(`${[0, 99, 100, 149, 150, 949, 951].includes(m) ? "[spec]" : "[tech]"} formatBaht(${Object.is(m, -0) ? "-0" : m}) = ${want} (pinned - current behaviour for the "฿" prefix, grouping, negatives, ties, non-finite)`, () => {
    assert.equal(formatBaht(m), want);
  });
}

test("[spec] parseToMinor returns exactly null, not 0 or undefined, for non-positive input", () => {
  assert.equal(parseToMinor("0"), null);
  assert.equal(parseToMinor(""), null);
  assert.equal(parseToMinor("-5"), null);
});
