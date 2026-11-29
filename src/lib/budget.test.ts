// Run: TZ=Asia/Bangkok node --import ./scripts/test-alias.mjs --test src/lib/budget.test.ts
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { buildBudget } from "./budget.ts";
import type { LocalCategory, LocalTransaction } from "./db.ts";

const d = (y: number, m: number, day: number, h = 0, mi = 0, s = 0, ms = 0) =>
  new Date(y, m - 1, day, h, mi, s, ms);

let n = 0;
function tx(p: Partial<LocalTransaction> & { at: Date }): LocalTransaction {
  const { at, ...rest } = p;
  n += 1;
  return {
    id: `t${n}`, ledger_id: "l1", occurred_at: at.toISOString(), amount_minor: 100, currency: "THB",
    kind: "expense", wallet_id: null, category_id: null, note: null,
    updated_at: "2026-01-01T00:00:00.000Z", deleted_at: null, dirty: 0, ...rest,
  };
}
function cat(p: Partial<LocalCategory> & { id: string }): LocalCategory {
  return {
    ledger_id: "l1", name: p.id, kind: "expense", icon: null, bucket: null,
    updated_at: "2026-01-01T00:00:00.000Z", deleted_at: null, dirty: 0, ...p,
  };
}
const cats = [cat({ id: "rent", bucket: "fixed" }), cat({ id: "course", bucket: "investment" })];
const zero = [
  { bucket: "fixed", total: 0 },
  { bucket: "investment", total: 0 },
  { bucket: "variable", total: 0 },
];

test("[spec][biz] whole budget: income = salary + extra, spending by bucket, left, daysLeft, perDay", () => {
  const rows = [
    tx({ at: d(2026, 8, 2), kind: "income", amount_minor: 100000 }), // bonus
    tx({ at: d(2026, 8, 3), category_id: "rent", amount_minor: 600000 }),
    tx({ at: d(2026, 8, 4), category_id: "course", amount_minor: 200000 }),
    tx({ at: d(2026, 8, 5), amount_minor: 100000 }), // uncategorised -> variable
    tx({ at: d(2026, 7, 31, 23, 59), kind: "income", amount_minor: 999999 }), // other month
    tx({ at: d(2026, 9, 1, 0, 0), amount_minor: 999999 }),
  ];
  assert.deepEqual(buildBudget(rows, cats, "2026-08", 3000000, d(2026, 8, 22, 10)), {
    salary: 3000000,
    extra: 100000,
    income: 3100000,
    spending: [
      { bucket: "fixed", total: 600000 },
      { bucket: "investment", total: 200000 },
      { bucket: "variable", total: 100000 },
    ],
    spent: 900000,
    left: 2200000,
    daysLeft: 10, // 22..31 inclusive
    perDay: 220000,
  });
});

test("[spec][tech] daysLeft counts today: first day, last day, last millisecond", () => {
  assert.equal(buildBudget([], [], "2026-08", 100, d(2026, 8, 1, 0, 0)).daysLeft, 31);
  assert.equal(buildBudget([], [], "2026-08", 100, d(2026, 8, 31, 0, 0)).daysLeft, 1);
  assert.equal(buildBudget([], [], "2026-08", 100, d(2026, 8, 31, 23, 59, 59, 999)).daysLeft, 1);
});
test("[spec][tech] month over: daysLeft 0 and perDay null, even with money left", () => {
  const b = buildBudget([], [], "2026-08", 5000, d(2026, 9, 1, 0, 0));
  assert.equal(b.daysLeft, 0);
  assert.equal(b.perDay, null);
  assert.equal(buildBudget([], [], "2026-08", 5000, d(2027, 3, 1)).daysLeft, 0);
});
test("[tech] month lengths: 28, 29 (2028 leap), 30, 31", () => {
  assert.equal(buildBudget([], [], "2026-02", 1, d(2026, 2, 1)).daysLeft, 28);
  assert.equal(buildBudget([], [], "2028-02", 1, d(2028, 2, 1)).daysLeft, 29);
  assert.equal(buildBudget([], [], "2026-04", 1, d(2026, 4, 1)).daysLeft, 30);
  assert.equal(buildBudget([], [], "2026-12", 1, d(2026, 12, 1)).daysLeft, 31);
});
test("[code][tech] future month: daysLeft is the whole month (pinned - current behaviour)", () => {
  assert.equal(buildBudget([], [], "2026-10", 1, d(2026, 8, 15)).daysLeft, 31);
});

test("[spec][biz] overspend: perDay is null, not negative; left is negative", () => {
  const rows = [tx({ at: d(2026, 8, 2), amount_minor: 1200 })];
  const b = buildBudget(rows, [], "2026-08", 1000, d(2026, 8, 10));
  assert.equal(b.left, -200);
  assert.equal(b.perDay, null);
});
test("[code][tech] left exactly 0 gives perDay null; 1 satang left with many days floors to 0", () => {
  const rows = [tx({ at: d(2026, 8, 2), amount_minor: 1000 })];
  assert.equal(buildBudget(rows, [], "2026-08", 1000, d(2026, 8, 10)).perDay, null);
  assert.equal(buildBudget(rows, [], "2026-08", 1001, d(2026, 8, 10)).perDay, 0);
});
test("[code][tech] perDay is floored to whole satang", () => {
  // 3 days left (29,30,31 Aug... use Sep 28 -> 3 days), left 100 -> 33
  assert.equal(buildBudget([], [], "2026-09", 100, d(2026, 9, 28)).perDay, 33);
  assert.equal(buildBudget([], [], "2026-09", 100, d(2026, 9, 28)).daysLeft, 3);
});

test("[code][tech] salary 0 and no rows: all zero, perDay null", () => {
  assert.deepEqual(buildBudget([], [], "2026-08", 0, d(2026, 8, 10)), {
    salary: 0, extra: 0, income: 0, spending: zero, spent: 0, left: 0, daysLeft: 22, perDay: null,
  });
});
test("[spec][tech] extra counts income rows in this month only, half-open; expenses never count as extra", () => {
  const rows = [
    tx({ at: d(2026, 8, 1, 0, 0), kind: "income", amount_minor: 1 }),
    tx({ at: d(2026, 8, 31, 23, 59, 59, 999), kind: "income", amount_minor: 10 }),
    tx({ at: d(2026, 9, 1, 0, 0), kind: "income", amount_minor: 100 }),
    tx({ at: d(2026, 7, 31, 23, 59, 59, 999), kind: "income", amount_minor: 1000 }),
    tx({ at: d(2026, 8, 5), kind: "expense", amount_minor: 10000 }),
  ];
  const b = buildBudget(rows, [], "2026-08", 0, d(2026, 8, 10));
  assert.equal(b.extra, 11);
  assert.equal(b.income, 11);
  assert.equal(b.spent, 10000);
});
test("[code][tech] salary NaN and negative pinned - current behaviour (no validation here; SPEC GAP)", () => {
  assert.equal(Number.isNaN(buildBudget([], [], "2026-08", NaN, d(2026, 8, 10)).income), true);
  assert.equal(buildBudget([], [], "2026-08", NaN, d(2026, 8, 10)).perDay, null);
  const neg = buildBudget([], [], "2026-08", -50, d(2026, 8, 10));
  assert.equal(neg.left, -50);
  assert.equal(neg.perDay, null);
});
test("[code][tech] pinned: analytics does not filter deleted_at; callers do (soft-deleted row still counted here)", () => {
  const rows = [tx({ at: d(2026, 8, 2), amount_minor: 40, deleted_at: "2026-08-03T00:00:00.000Z" })];
  assert.equal(buildBudget(rows, [], "2026-08", 100, d(2026, 8, 10)).spent, 40);
});
test("[tech] buildBudget does not mutate inputs; same result when called twice", () => {
  const rows = [tx({ at: d(2026, 8, 2), category_id: "rent" })];
  const r0 = structuredClone(rows);
  const c0 = structuredClone(cats);
  const a = buildBudget(rows, cats, "2026-08", 1000, d(2026, 8, 10));
  const b = buildBudget(rows, cats, "2026-08", 1000, d(2026, 8, 10));
  assert.deepEqual(a, b);
  assert.deepEqual(rows, r0);
  assert.deepEqual(cats, c0);
});
test("[tech] money near the safe-integer limit stays exact for sums that fit", () => {
  const big = Math.floor(Number.MAX_SAFE_INTEGER / 4);
  const b = buildBudget([tx({ at: d(2026, 8, 2), amount_minor: big })], [], "2026-08", big * 2, d(2026, 8, 31));
  assert.equal(b.left, big);
  assert.equal(b.perDay, big);
});

// ── added after critic round 1 ──────────────────────────────────────────────
test("[code][tech] perDay floors, not rounds: 200 satang over 3 days is 66", () => {
  assert.equal(buildBudget([], [], "2026-09", 200, d(2026, 9, 28)).perDay, 66);
  assert.equal(buildBudget([], [], "2026-09", 100, d(2026, 9, 28)).perDay, 33);
});
test("[tech] leap day: 2028-02 on Feb 29 has daysLeft 1", () => {
  assert.equal(buildBudget([], [], "2028-02", 100, d(2028, 2, 29, 12)).daysLeft, 1);
});
test("[code][tech] malformed month key pinned - current behaviour: income is salary, daysLeft NaN, perDay null", () => {
  const b = buildBudget([], [], "abc", 100, d(2026, 8, 10));
  assert.equal(b.income, 100);
  assert.equal(b.spent, 0);
  assert.equal(b.daysLeft, Number.NaN);
  assert.equal(b.perDay, null);
});
test("[code][tech] pinned: negative amount_minor, empty-string category_id, same row twice", () => {
  const row = tx({ at: d(2026, 8, 2), amount_minor: 50, category_id: "" });
  const b = buildBudget([row, row, tx({ at: d(2026, 8, 3), amount_minor: -20 })], cats, "2026-08", 0, d(2026, 8, 10));
  assert.equal(b.spent, 80);
  assert.deepEqual(b.spending[2], { bucket: "variable", total: 80 });
});
test("[code][tech] pinned: a deleted category still gives its bucket", () => {
  const c = [cat({ id: "old", bucket: "fixed", deleted_at: "2026-08-03T00:00:00.000Z" })];
  const b = buildBudget([tx({ at: d(2026, 8, 2), category_id: "old", amount_minor: 9 })], c, "2026-08", 100, d(2026, 8, 10));
  assert.deepEqual(b.spending[0], { bucket: "fixed", total: 9 });
});
test("[spec][tech] now defaults to the current time (clock fixed at 2026-08-31 12:00)", () => {
  mock.timers.enable({ apis: ["Date"], now: d(2026, 8, 31, 12) });
  try {
    assert.equal(buildBudget([], [], "2026-08", 100).daysLeft, 1);
    assert.equal(buildBudget([], [], "2026-07", 100).daysLeft, 0);
  } finally {
    mock.timers.reset();
  }
});
