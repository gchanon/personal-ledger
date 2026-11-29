// Run: TZ=Asia/Bangkok node --import ./scripts/test-alias.mjs --test src/lib/analytics.test.ts
// Tags: [spec] from doc comments / ARCHITECTURE 7.3, 7.4, 12; [code] from reading the body; [tech] survival cases.
import { test, mock } from "node:test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import {
  BUCKET_LABEL,
  BUCKET_ORDER,
  byThaiName,
  currentMonthKey,
  dailySpend,
  dayRange,
  formatDate,
  formatMonth,
  monthBounds,
  monthlyTrend,
  shiftMonth,
  spendByBucket,
  spendByCategory,
  summarize,
  toMonthKey,
} from "./analytics.ts";
import type { LocalCategory, LocalTransaction } from "./db.ts";

// Local-time constructor: m is 1-based like a calendar.
const d = (y: number, m: number, day: number, h = 0, mi = 0, s = 0, ms = 0) =>
  new Date(y, m - 1, day, h, mi, s, ms);

let n = 0;
function tx(p: Partial<LocalTransaction> & { at: Date }): LocalTransaction {
  const { at, ...rest } = p;
  n += 1;
  return {
    id: `t${n}`,
    ledger_id: "l1",
    occurred_at: at.toISOString(),
    amount_minor: 100,
    currency: "THB",
    kind: "expense",
    wallet_id: null,
    category_id: null,
    note: null,
    updated_at: "2026-01-01T00:00:00.000Z",
    deleted_at: null,
    dirty: 0,
    ...rest,
  };
}
function cat(p: Partial<LocalCategory> & { id: string }): LocalCategory {
  return {
    ledger_id: "l1",
    name: p.id,
    kind: "expense",
    icon: null,
    bucket: null,
    updated_at: "2026-01-01T00:00:00.000Z",
    deleted_at: null,
    dirty: 0,
    ...p,
  };
}
const AUG = { start: d(2026, 8, 1), end: d(2026, 9, 1) };
const t = (date: Date) => date.getTime();

// ── month keys ──────────────────────────────────────────────────────────────
test("[spec][biz] toMonthKey gives the local month", () => {
  assert.equal(toMonthKey(d(2026, 8, 15, 12)), "2026-08");
});
test("[spec][tech] toMonthKey uses local, not UTC: Bangkok 00:00 on the 1st and 23:59 on the last day", () => {
  assert.equal(toMonthKey(d(2026, 8, 1, 0, 0)), "2026-08");
  assert.equal(toMonthKey(d(2026, 7, 31, 23, 59)), "2026-07");
});
test("[tech] toMonthKey pads January and keeps December", () => {
  assert.equal(toMonthKey(d(2026, 1, 5)), "2026-01");
  assert.equal(toMonthKey(d(2026, 12, 5)), "2026-12");
});
test("[tech] toMonthKey of an invalid Date pinned - current behaviour: NaN-NaN", () => {
  assert.equal(toMonthKey(new Date("x")), "NaN-NaN");
});
test("[spec][biz] currentMonthKey is the local month of now (clock fixed at 2026-08-31 23:59 Bangkok)", () => {
  mock.timers.enable({ apis: ["Date"], now: d(2026, 8, 31, 23, 59) });
  try {
    assert.equal(currentMonthKey(), "2026-08");
  } finally {
    mock.timers.reset();
  }
});

test("[spec][biz] shiftMonth moves forward, back, and by zero", () => {
  assert.equal(shiftMonth("2026-08", 1), "2026-09");
  assert.equal(shiftMonth("2026-08", -1), "2026-07");
  assert.equal(shiftMonth("2026-08", 0), "2026-08");
});
test("[tech] shiftMonth crosses year boundaries and large deltas", () => {
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(shiftMonth("2026-08", 12), "2027-08");
  assert.equal(shiftMonth("2026-08", -25), "2024-07");
});
test("[code][tech] shiftMonth of a malformed key pinned - current behaviour: NaN-NaN (no throw)", () => {
  assert.equal(shiftMonth("abc", 1), "NaN-NaN");
  assert.equal(shiftMonth("", 0), "NaN-NaN");
});

test("[spec][tech] monthBounds is half-open local [first of month, first of next)", () => {
  const b = monthBounds("2026-08");
  assert.equal(t(b.start), t(d(2026, 8, 1)));
  assert.equal(t(b.end), t(d(2026, 9, 1)));
});
test("[tech] monthBounds December, leap February, plain February", () => {
  assert.equal(t(monthBounds("2026-12").end), t(d(2027, 1, 1)));
  assert.equal(t(monthBounds("2028-02").end), t(d(2028, 3, 1)));
  assert.equal(t(monthBounds("2026-02").end), t(d(2026, 3, 1)));
});
test("[code][tech] monthBounds of a malformed key pinned - current behaviour: Invalid Dates, no throw", () => {
  const b = monthBounds("abc");
  assert.equal(Number.isNaN(b.start.getTime()), true);
  assert.equal(Number.isNaN(b.end.getTime()), true);
});

// ── formatting ──────────────────────────────────────────────────────────────
test("[code][biz] formatMonth long is the Thai month name with BE year (BE comes from the th-TH locale, not the doc comment); default is long", () => {
  assert.equal(formatMonth("2026-08"), "สิงหาคม 2569");
  assert.equal(formatMonth("2026-08", "long"), "สิงหาคม 2569");
});
test("[spec][biz] formatMonth short is the abbreviation without year", () => {
  assert.equal(formatMonth("2026-08", "short"), "ส.ค.");
  assert.equal(formatMonth("2026-01", "short"), "ม.ค.");
});
test("[tech] formatMonth gives twelve distinct non-empty strings", () => {
  const all = Array.from({ length: 12 }, (_, i) => formatMonth(`2026-${String(i + 1).padStart(2, "0")}`));
  assert.equal(new Set(all).size, 12);
  assert.equal(all.every((s) => s.length > 0), true);
});
test("[code][biz] formatDate is weekday, day, month in Thai", () => {
  assert.equal(formatDate(d(2026, 8, 14)), "ศุกร์ 14 ส.ค.");
});

// ── dayRange ────────────────────────────────────────────────────────────────
test("[spec][biz] dayRange covers local midnight to next local midnight", () => {
  const r = dayRange(d(2026, 8, 15, 14, 32));
  assert.equal(t(r.start), t(d(2026, 8, 15)));
  assert.equal(t(r.end), t(d(2026, 8, 16)));
});
test("[tech] dayRange at month end, year end, leap day, exact midnight, last millisecond", () => {
  assert.equal(t(dayRange(d(2026, 8, 31, 9)).end), t(d(2026, 9, 1)));
  assert.equal(t(dayRange(d(2026, 12, 31, 9)).end), t(d(2027, 1, 1)));
  assert.equal(t(dayRange(d(2028, 2, 29, 9)).end), t(d(2028, 3, 1)));
  assert.equal(t(dayRange(d(2026, 8, 15, 0, 0)).start), t(d(2026, 8, 15)));
  assert.equal(t(dayRange(d(2026, 8, 15, 23, 59, 59, 999)).start), t(d(2026, 8, 15)));
});
test("[tech] dayRange does not mutate its input", () => {
  const input = d(2026, 8, 15, 14, 32);
  dayRange(input);
  assert.equal(t(input), t(d(2026, 8, 15, 14, 32)));
});

// ── summarize ───────────────────────────────────────────────────────────────
test("[spec][biz] summarize sums income and expense and nets them", () => {
  const rows = [
    tx({ at: d(2026, 8, 5), kind: "income", amount_minor: 50000 }),
    tx({ at: d(2026, 8, 6), kind: "expense", amount_minor: 12050 }),
    tx({ at: d(2026, 8, 7), kind: "expense", amount_minor: 3000 }),
  ];
  assert.deepEqual(summarize(rows, "2026-08"), { income: 50000, expense: 15050, net: 34950 });
});
test("[spec][tech] summarize month edges: first instant in, last instant of previous/next out", () => {
  const rows = [
    tx({ at: d(2026, 7, 31, 23, 59, 59, 999), amount_minor: 1 }),
    tx({ at: d(2026, 8, 1, 0, 0), amount_minor: 10 }),
    tx({ at: d(2026, 8, 31, 23, 59, 59, 999), amount_minor: 100 }),
    tx({ at: d(2026, 9, 1, 0, 0), amount_minor: 1000 }),
  ];
  assert.deepEqual(summarize(rows, "2026-08"), { income: 0, expense: 110, net: -110 });
});
test("[tech] summarize empty input is all zero; net is negative when spending exceeds income", () => {
  assert.deepEqual(summarize([], "2026-08"), { income: 0, expense: 0, net: 0 });
  const rows = [tx({ at: d(2026, 8, 2), kind: "income", amount_minor: 5 }), tx({ at: d(2026, 8, 2), amount_minor: 9 })];
  assert.deepEqual(summarize(rows, "2026-08"), { income: 5, expense: 9, net: -4 });
});
test("[tech] summarize keeps integer satang exact", () => {
  const rows = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((a) => tx({ at: d(2026, 8, 2), amount_minor: a * 11 }));
  assert.equal(summarize(rows, "2026-08").expense, 495);
});
test("[code][tech] summarize pinned: analytics does not filter deleted_at; callers do", () => {
  const rows = [tx({ at: d(2026, 8, 2), amount_minor: 70, deleted_at: "2026-08-03T00:00:00.000Z" })];
  assert.equal(summarize(rows, "2026-08").expense, 70);
});
test("[tech] summarize does not mutate rows", () => {
  const rows = [tx({ at: d(2026, 8, 2) })];
  const copy = structuredClone(rows);
  summarize(rows, "2026-08");
  assert.deepEqual(rows, copy);
});

// ── spendByCategory ─────────────────────────────────────────────────────────
const cats = [
  cat({ id: "food", name: "อาหาร", icon: "🍜" }),
  cat({ id: "bus", name: "เดินทาง", icon: "🚌" }),
  cat({ id: "noicon", name: "อื่น" }),
];

test("[spec][biz] spendByCategory totals per category, ranked descending, every field set", () => {
  const rows = [
    tx({ at: d(2026, 8, 2), category_id: "bus", amount_minor: 100 }),
    tx({ at: d(2026, 8, 3), category_id: "food", amount_minor: 300 }),
    tx({ at: d(2026, 8, 4), category_id: "food", amount_minor: 200 }),
  ];
  assert.deepEqual(spendByCategory(rows, cats, AUG), [
    { id: "food", name: "อาหาร", icon: "🍜", total: 500 },
    { id: "bus", name: "เดินทาง", icon: "🚌", total: 100 },
  ]);
});
test("[spec][biz] spendByCategory folds the tail beyond keep into one อื่นๆ row; sum preserved", () => {
  const c = ["a", "b", "c", "d"].map((id) => cat({ id, name: id, icon: "x" }));
  const rows = [
    tx({ at: d(2026, 8, 2), category_id: "a", amount_minor: 400 }),
    tx({ at: d(2026, 8, 2), category_id: "b", amount_minor: 300 }),
    tx({ at: d(2026, 8, 2), category_id: "c", amount_minor: 200 }),
    tx({ at: d(2026, 8, 2), category_id: "d", amount_minor: 100 }),
  ];
  const got = spendByCategory(rows, c, AUG, 2);
  assert.deepEqual(got, [
    { id: "a", name: "a", icon: "x", total: 400 },
    { id: "b", name: "b", icon: "x", total: 300 },
    { id: "other", name: "อื่นๆ (2 หมวด)", icon: "➕", total: 300 },
  ]);
  assert.equal(got.reduce((s, x) => s + x.total, 0), 1000);
});
test("[tech] spendByCategory fold boundary: keep == count no fold, keep+1 folds one, Infinity never folds", () => {
  const c = ["a", "b", "c"].map((id) => cat({ id, icon: "x" }));
  const rows = c.map((x, i) => tx({ at: d(2026, 8, 2), category_id: x.id, amount_minor: 30 - i }));
  assert.equal(spendByCategory(rows, c, AUG, 3).length, 3);
  const two = spendByCategory(rows, c, AUG, 2);
  assert.deepEqual(two[2], { id: "other", name: "อื่นๆ (1 หมวด)", icon: "➕", total: 28 });
  assert.equal(spendByCategory(rows, c, AUG, Infinity).length, 3);
});
test("[code][tech] spendByCategory keep=0 pinned - current behaviour: everything folds into one row", () => {
  const rows = [tx({ at: d(2026, 8, 2), category_id: "food", amount_minor: 5 })];
  assert.deepEqual(spendByCategory(rows, cats, AUG, 0), [
    { id: "other", name: "อื่นๆ (1 หมวด)", icon: "➕", total: 5 },
  ]);
});
test("[spec][tech] spendByCategory range is half-open", () => {
  const rows = [
    tx({ at: d(2026, 8, 1, 0, 0), category_id: "food", amount_minor: 1 }),
    tx({ at: d(2026, 9, 1, 0, 0), category_id: "food", amount_minor: 10 }),
    tx({ at: d(2026, 7, 31, 23, 59, 59, 999), category_id: "food", amount_minor: 100 }),
  ];
  assert.deepEqual(spendByCategory(rows, cats, AUG), [{ id: "food", name: "อาหาร", icon: "🍜", total: 1 }]);
});
test("[code][tech] spendByCategory uncategorised and unknown-id rows pinned - current behaviour", () => {
  const rows = [
    tx({ at: d(2026, 8, 2), category_id: null, amount_minor: 7 }),
    tx({ at: d(2026, 8, 2), category_id: "ghost", amount_minor: 3 }),
  ];
  assert.deepEqual(spendByCategory(rows, cats, AUG), [
    { id: "uncategorized", name: "ไม่ระบุหมวด", icon: "📦", total: 7 },
    { id: "ghost", name: "ไม่ระบุหมวด", icon: "📦", total: 3 },
  ]);
});
test("[code][tech] spendByCategory category with icon null falls back to 📦", () => {
  const rows = [tx({ at: d(2026, 8, 2), category_id: "noicon", amount_minor: 4 })];
  assert.deepEqual(spendByCategory(rows, cats, AUG), [{ id: "noicon", name: "อื่น", icon: "📦", total: 4 }]);
});
test("[code][tech] spendByCategory ignores income rows; empty input gives []", () => {
  const rows = [tx({ at: d(2026, 8, 2), kind: "income", category_id: "food", amount_minor: 99 })];
  assert.deepEqual(spendByCategory(rows, cats, AUG), []);
  assert.deepEqual(spendByCategory([], cats, AUG), []);
});
test("[code][tech] spendByCategory tie keeps first-seen order (stable sort); pinned", () => {
  const rows = [
    tx({ at: d(2026, 8, 2), category_id: "bus", amount_minor: 5 }),
    tx({ at: d(2026, 8, 2), category_id: "food", amount_minor: 5 }),
  ];
  assert.deepEqual(spendByCategory(rows, cats, AUG).map((s) => s.id), ["bus", "food"]);
});
test("[tech] spendByCategory does not mutate inputs", () => {
  const rows = [tx({ at: d(2026, 8, 2), category_id: "food" })];
  const r0 = structuredClone(rows);
  const c0 = structuredClone(cats);
  spendByCategory(rows, cats, AUG);
  assert.deepEqual(rows, r0);
  assert.deepEqual(cats, c0);
});

// ── monthlyTrend ────────────────────────────────────────────────────────────
test("[spec][biz] monthlyTrend returns months points ending at endKey, oldest first", () => {
  const rows = [
    tx({ at: d(2026, 7, 10), amount_minor: 40 }),
    tx({ at: d(2026, 8, 10), amount_minor: 60 }),
    tx({ at: d(2026, 8, 11), kind: "income", amount_minor: 900 }),
  ];
  assert.deepEqual(monthlyTrend(rows, "2026-08", 3), [
    { key: "2026-06", income: 0, expense: 0 },
    { key: "2026-07", income: 0, expense: 40 },
    { key: "2026-08", income: 900, expense: 60 },
  ]);
});
test("[spec][tech] monthlyTrend defaults to 12 and crosses a year boundary", () => {
  const got = monthlyTrend([], "2026-02");
  assert.equal(got.length, 12);
  assert.equal(got[0].key, "2025-03");
  assert.equal(got[11].key, "2026-02");
  assert.deepEqual(monthlyTrend([], "2026-02", 3).map((p) => p.key), ["2025-12", "2026-01", "2026-02"]);
  assert.deepEqual(monthlyTrend([], "2026-02", 1), [{ key: "2026-02", income: 0, expense: 0 }]);
});
test("[tech] monthlyTrend ignores rows outside the window; local midnight on the 1st belongs to that month", () => {
  const rows = [
    tx({ at: d(2026, 5, 31, 23, 59), amount_minor: 1 }),
    tx({ at: d(2026, 6, 1, 0, 0), amount_minor: 10 }),
    tx({ at: d(2026, 9, 1, 0, 0), amount_minor: 100 }),
  ];
  assert.deepEqual(monthlyTrend(rows, "2026-08", 3), [
    { key: "2026-06", income: 0, expense: 10 },
    { key: "2026-07", income: 0, expense: 0 },
    { key: "2026-08", income: 0, expense: 0 },
  ]);
});
test("[code][tech] monthlyTrend months=0 and negative give []; pinned: analytics does not filter deleted_at; callers do", () => {
  assert.deepEqual(monthlyTrend([], "2026-08", 0), []);
  assert.deepEqual(monthlyTrend([], "2026-08", -2), []);
  const rows = [tx({ at: d(2026, 8, 2), amount_minor: 8, deleted_at: "2026-08-03T00:00:00.000Z" })];
  assert.deepEqual(monthlyTrend(rows, "2026-08", 1), [{ key: "2026-08", income: 0, expense: 8 }]);
});

// ── dailySpend ──────────────────────────────────────────────────────────────
test("[spec][biz] dailySpend gives one cell per day with local-midnight date and day total", () => {
  const rows = [
    tx({ at: d(2026, 8, 1, 0, 0), amount_minor: 10 }),
    tx({ at: d(2026, 8, 1, 23, 59), amount_minor: 20 }),
    tx({ at: d(2026, 8, 2, 0, 0), amount_minor: 400 }),
  ];
  const got = dailySpend(rows, "2026-08");
  assert.equal(got.length, 31);
  assert.deepEqual(got[0], { day: 1, date: d(2026, 8, 1), total: 30 });
  assert.deepEqual(got[1], { day: 2, date: d(2026, 8, 2), total: 400 });
  assert.deepEqual(got[30], { day: 31, date: d(2026, 8, 31), total: 0 });
});
test("[tech] dailySpend cell counts: Feb 2026 28, Feb 2028 29, Dec 31, Apr 30", () => {
  assert.equal(dailySpend([], "2026-02").length, 28);
  assert.equal(dailySpend([], "2028-02").length, 29);
  assert.equal(dailySpend([], "2026-12").length, 31);
  assert.equal(dailySpend([], "2026-04").length, 30);
});
test("[tech] dailySpend ignores other months and income", () => {
  const rows = [
    tx({ at: d(2026, 7, 31, 23, 59), amount_minor: 1 }),
    tx({ at: d(2026, 9, 1, 0, 0), amount_minor: 2 }),
    tx({ at: d(2026, 8, 5), kind: "income", amount_minor: 3 }),
  ];
  const cells = dailySpend(rows, "2026-08");
  assert.equal(cells.length, 31);
  assert.equal(cells.every((c) => c.total === 0), true);
});

// ── byThaiName ──────────────────────────────────────────────────────────────
test("[spec][biz] byThaiName sorts in Thai dictionary order, not code point order", () => {
  const rows = ["ขนม", "เกม", "กาแฟ", "แมว", "ไก่", "กุ้ง"].map((name) => ({ name }));
  assert.deepEqual(byThaiName(rows).map((r) => r.name), ["กาแฟ", "กุ้ง", "เกม", "ไก่", "ขนม", "แมว"]);
  // code-point order differs (เ แ ไ would sort after ข):
  assert.notDeepEqual(
    byThaiName(rows).map((r) => r.name),
    rows.map((r) => r.name).sort(),
  );
});
test("[tech] byThaiName keeps extra fields, does not mutate input, handles empty and whitespace-only names", () => {
  const rows = [{ name: "ข", id: 1 }, { name: "", id: 2 }, { name: "ก", id: 3 }, { name: "  ", id: 4 }];
  const copy = structuredClone(rows);
  const got = byThaiName(rows);
  assert.deepEqual(rows, copy);
  assert.deepEqual(got.map((r) => r.id), [2, 4, 3, 1]);
  assert.deepEqual(byThaiName([]), []);
});
test("[tech] byThaiName pinned - current behaviour: Thai sorts before Latin in th collation; equal names keep input order", () => {
  const got = byThaiName([{ name: "ก", id: 1 }, { name: "a", id: 2 }, { name: "ก", id: 3 }]);
  assert.deepEqual(got.map((r) => r.id), [1, 3, 2]);
});

// ── buckets ─────────────────────────────────────────────────────────────────
test("[spec][biz] BUCKET_ORDER is fixed", () => {
  assert.deepEqual(BUCKET_ORDER, ["fixed", "investment", "variable"]);
});
test("[spec][biz] BUCKET_LABEL literals", () => {
  assert.deepEqual(BUCKET_LABEL, { fixed: "ค่าคงที่", investment: "ลงทุนกับตัวเอง", variable: "ผันแปร" });
});
const bcats = [
  cat({ id: "rent", bucket: "fixed" }),
  cat({ id: "phone", bucket: "fixed" }),
  cat({ id: "course", bucket: "investment" }),
  cat({ id: "food", bucket: "variable" }),
  cat({ id: "nobucket", bucket: null }),
];
test("[spec][biz] spendByBucket sums by the category's bucket, fixed output order, zero buckets present", () => {
  const rows = [
    tx({ at: d(2026, 8, 2), category_id: "rent", amount_minor: 1000 }),
    tx({ at: d(2026, 8, 3), category_id: "phone", amount_minor: 500 }),
    tx({ at: d(2026, 8, 4), category_id: "course", amount_minor: 200 }),
  ];
  assert.deepEqual(spendByBucket(rows, bcats, AUG), [
    { bucket: "fixed", total: 1500 },
    { bucket: "investment", total: 200 },
    { bucket: "variable", total: 0 },
  ]);
});
test("[spec][biz] NULL bucket and no category count as variable", () => {
  const rows = [
    tx({ at: d(2026, 8, 2), category_id: "nobucket", amount_minor: 1 }),
    tx({ at: d(2026, 8, 2), category_id: null, amount_minor: 10 }),
    tx({ at: d(2026, 8, 2), category_id: "food", amount_minor: 100 }),
  ];
  assert.deepEqual(spendByBucket(rows, bcats, AUG), [
    { bucket: "fixed", total: 0 },
    { bucket: "investment", total: 0 },
    { bucket: "variable", total: 111 },
  ]);
});
test("[code][tech] unknown category id and empty-string id count as variable (pinned; spec silent)", () => {
  const rows = [
    tx({ at: d(2026, 8, 2), category_id: "ghost", amount_minor: 1000 }),
    tx({ at: d(2026, 8, 2), category_id: "", amount_minor: 5 }),
  ];
  assert.deepEqual(spendByBucket(rows, bcats, AUG), [
    { bucket: "fixed", total: 0 },
    { bucket: "investment", total: 0 },
    { bucket: "variable", total: 1005 },
  ]);
});
test("[spec][tech] spendByBucket output order does not change when amounts change", () => {
  const big = [tx({ at: d(2026, 8, 2), category_id: "food", amount_minor: 999999 })];
  assert.deepEqual(spendByBucket(big, bcats, AUG).map((b) => b.bucket), ["fixed", "investment", "variable"]);
});
test("[code][tech] spendByBucket half-open range, income ignored, empty input gives three zeros", () => {
  const rows = [
    tx({ at: d(2026, 8, 1, 0, 0), category_id: "rent", amount_minor: 1 }),
    tx({ at: d(2026, 9, 1, 0, 0), category_id: "rent", amount_minor: 10 }),
    tx({ at: d(2026, 8, 5), kind: "income", category_id: "rent", amount_minor: 100 }),
  ];
  assert.deepEqual(spendByBucket(rows, bcats, AUG), [
    { bucket: "fixed", total: 1 },
    { bucket: "investment", total: 0 },
    { bucket: "variable", total: 0 },
  ]);
  assert.deepEqual(spendByBucket([], [], AUG), [
    { bucket: "fixed", total: 0 },
    { bucket: "investment", total: 0 },
    { bucket: "variable", total: 0 },
  ]);
});
test("[tech] spendByBucket does not mutate inputs", () => {
  const rows = [tx({ at: d(2026, 8, 2), category_id: "rent" })];
  const r0 = structuredClone(rows);
  const c0 = structuredClone(bcats);
  spendByBucket(rows, bcats, AUG);
  assert.deepEqual(rows, r0);
  assert.deepEqual(bcats, c0);
});
// not asserted: LocalTransaction.ledger_id/currency/wallet_id/note/updated_at/dirty (ignored by analytics, no spec on them)

// ── added after critic round 1 ──────────────────────────────────────────────
test("[code][tech] pinned: a deleted category (deleted_at set) still supplies name/icon/bucket; pages pass unfiltered categories", () => {
  const gone = [cat({ id: "old", name: "เก่า", icon: "🗑", bucket: "fixed", deleted_at: "2026-08-03T00:00:00.000Z" })];
  const rows = [tx({ at: d(2026, 8, 2), category_id: "old", amount_minor: 9 })];
  assert.deepEqual(spendByCategory(rows, gone, AUG), [{ id: "old", name: "เก่า", icon: "🗑", total: 9 }]);
  assert.deepEqual(spendByBucket(rows, gone, AUG), [
    { bucket: "fixed", total: 9 },
    { bucket: "investment", total: 0 },
    { bucket: "variable", total: 0 },
  ]);
});
test("[tech] dailySpend leap day 2028-02-29 12:00 lands in cells[28]", () => {
  const cells = dailySpend([tx({ at: d(2028, 2, 29, 12), amount_minor: 77 })], "2028-02");
  assert.equal(cells.length, 29);
  assert.equal(cells[28].total, 77);
  assert.equal(cells[27].total, 0);
});
test("[code][tech] malformed month key pinned - current behaviour in aggregators", () => {
  assert.deepEqual(dailySpend([], "abc"), []);
  assert.deepEqual(summarize([tx({ at: d(2026, 8, 2) })], "abc"), { income: 0, expense: 0, net: 0 });
});
test("[code][tech] pinned: the same row object twice is counted twice", () => {
  const row = tx({ at: d(2026, 8, 2), amount_minor: 5 });
  assert.deepEqual(summarize([row, row], "2026-08"), { income: 0, expense: 10, net: -10 });
});
test("[code][tech] pinned: negative amount_minor is summed as is (no validation)", () => {
  const rows = [tx({ at: d(2026, 8, 2), amount_minor: -30 }), tx({ at: d(2026, 8, 2), amount_minor: 100 })];
  assert.deepEqual(summarize(rows, "2026-08"), { income: 0, expense: 70, net: -70 });
  assert.equal(dailySpend(rows, "2026-08")[1].total, 70);
});
test("[tech] dailySpend and monthlyTrend do not mutate rows", () => {
  const rows = [tx({ at: d(2026, 8, 2), amount_minor: 5 }), tx({ at: d(2026, 7, 2), kind: "income" })];
  const copy = structuredClone(rows);
  dailySpend(rows, "2026-08");
  monthlyTrend(rows, "2026-08", 3);
  assert.deepEqual(rows, copy);
});

// DST: Bangkok has none, so run a child process in a zone that does. Month length
// must not depend on 24h days (a 30d23h March in London must still be 31 cells).
function inZone(tz: string, code: string): unknown {
  const out = execFileSync(
    process.execPath,
    ["--import", "./scripts/test-alias.mjs", "--input-type=module", "-e",
      `import * as a from "./src/lib/analytics.ts"; ${code}`],
    { env: { ...process.env, TZ: tz }, encoding: "utf8" },
  );
  return JSON.parse(out);
}
test("[tech] DST zone Europe/London: dailySpend has 31 cells in March and October; dayRange/monthBounds follow local midnight", () => {
  const got = inZone(
    "Europe/London",
    `console.log(JSON.stringify({
      mar: a.dailySpend([], "2026-03").length,
      oct: a.dailySpend([], "2026-10").length,
      marDay: [a.dayRange(new Date(2026, 2, 29, 12)).start.toISOString(), a.dayRange(new Date(2026, 2, 29, 12)).end.toISOString()],
      octDay: [a.dayRange(new Date(2026, 9, 25, 12)).start.toISOString(), a.dayRange(new Date(2026, 9, 25, 12)).end.toISOString()],
      marEnd: a.monthBounds("2026-03").end.toISOString(),
      lastCell: a.dailySpend([], "2026-03")[30].date.toISOString(),
    }))`,
  );
  assert.deepEqual(got, {
    mar: 31,
    oct: 31,
    marDay: ["2026-03-29T00:00:00.000Z", "2026-03-29T23:00:00.000Z"],
    octDay: ["2026-10-24T23:00:00.000Z", "2026-10-26T00:00:00.000Z"],
    marEnd: "2026-03-31T23:00:00.000Z",
    lastCell: "2026-03-30T23:00:00.000Z",
  });
});
