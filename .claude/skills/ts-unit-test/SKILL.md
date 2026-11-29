---
name: ts-unit-test
description: Generate or extend TypeScript unit tests for personal-ledger (Next.js) with an independent writer and critic agent. Use when asked to write, add, or improve tests for a function or module under src/lib/, including tests that accompany a freshly written feature. Not for React components or pages (verify those in the browser preview).
allowed-tools: Read, Write, Edit, Glob, Grep, Bash, Agent, SendMessage
---

# TypeScript unit tests for personal-ledger

Adapted from the Go `go-unit-test` skill (plan, generate, run, never touch production, plus an adversarial reviewer). Conventions below were read from this repo.

## 0. Roles: the author never writes or approves its own tests

Whoever wrote the feature (usually the agent running this skill) has already decided what "correct" means; tests it writes tend to confirm that decision. So:

1. **Orchestrator** (you, the feature author): prepare a brief, spawn agents, relay results. You do **not** write test code and you do **not** dismiss an objection yourself.
2. **`ts-test-writer`** (fresh agent, `.claude/agents/ts-test-writer.md`): writes the tests.
3. **`ts-test-critic`** (second fresh agent, never the writer, `.claude/agents/ts-test-critic.md`): tries to prove the tests are weak. Cannot edit tests. Optional: spawn it with a different `model` than the writer for fewer shared blind spots.

If the agent types are not registered in this session, spawn a general-purpose agent and tell it to read and follow the agent file.

Brief for the writer contains only: target file paths, the **requirement as the user stated it** (copy the text, do not paraphrase your design), the error messages the requirement names if any, and the paths of this skill and `check.sh`. Do not pass your reasoning about the implementation.

**Blindness must be enforced by the protocol, not requested.** The writer works in two turns: turn 1 returns the Phase A plan and error table and **stops** (no test file yet). Only after you `SendMessage` "Phase B: now read the bodies and write the tests" may it read them. State in the final report any `[spec]` limit that exists only in the code, not in the user's requirement.

Loop:
```
writer writes  ->  check.sh (you run it, paste output)  ->  critic reviews
   ^                                                            |
   +---- SendMessage(objections), max 2 rounds <----------------+
```
Final report to the user lists every objection still unresolved after round 2, with the critic's wording. If you disagree with one, say so next to it; the user decides.

Limit: writer and critic are the same underlying model family. Separate context removes anchoring on your design, not blind spots the model shares.

## 1. Pick the test type

| Target | Type | Runs under `node --test`? |
|---|---|---|
| Pure function (`slip.ts`, `money.ts`, `ids.ts`, `analytics.ts`, `budget.ts`) | plain table test | yes |
| Web Crypto (`crypto.ts`, `envelope.ts`) | async test, real `crypto.subtle` (Node 22 has it) | yes |
| Touches Dexie `db` / `getMeta` / `sync()` (`transactions.ts`, `catalog.ts`, `recurring.ts` materialize, `vault.ts`) | needs `fake-indexeddb`, **not installed**: ask the user before adding a dependency; otherwise test only the pure helpers and list the rest UNCOVERED | no |
| Supabase / RLS / SQL migrations | not unit-testable here | no |
| React component or page | not unit tested; verify in the browser preview | no |

Shape example: `src/lib/slip.test.ts`.

## 2. Writer procedure: spec first, then code

**Phase A (before opening the function bodies):** from the requirement, the exported signatures and types, the callers (`grep`), and the doc comments, write the case list. These are spec cases: what *should* happen. Tag them `[spec]`.

**Phase B:** read the implementation and one level of callees; add a case for every branch/early return not yet covered. Tag `[code]`.

A `[spec]` case that fails is a suspected bug. Report it with the failing input; do not bend the assertion and do not edit production code.

Plan format, one line each: `[spec|code] [biz|tech] given / when / then`.

## 3. Mandatory coverage

### 3.1 Every failure path, with its exact outcome

This repo has no error-code table. A failure is any of: `throw`, a rejected promise, `return null`, `return undefined`, an early `return` that skips work, or a sentinel value (`0`, `""`, `[]`). `check.sh` prints the count; read the function to find the rest. Reply with this table before writing code:

| # | source line | trigger input | outcome (throws / rejects / returns) | message or value (literal) | wraps cause? |
|---|---|---|---|---|---|

Rules:
- One test case per row. A path you cannot trigger is listed as **UNCOVERED: reason**, never silently dropped.
- Throws: `assert.throws(fn, { message: "literal" })` or `await assert.rejects(p, { message: "literal" })`. A bare `assert.throws(fn)` or `assert.ok(err)` is not an assertion on an error path.
- Returns: `assert.equal(got, null)` / `assert.equal(got, undefined)` exactly; `assert.ok(!got)` passes on `0` and `""` too and is not enough.
- Thai messages are asserted as the full literal string, copied from the source by hand, never imported from the module under test.

### 3.2 Technical scenarios, not only business rules

Business cases say "what the rule means". Technical cases say "what the code survives". Cover those that apply:

- `null` vs `undefined` vs `""` vs `0`; missing optional field vs field set to `undefined`; empty array; `NaN`, `Infinity`, `-0`
- money: integers in satang only; `"0.1"`, `"0.105"` (too many decimals), `"1,234.50"`, `"1,2,3"`, leading/trailing spaces, negative, `"."`, very large values (beyond `Number.MAX_SAFE_INTEGER / 100`), rounding (`0.29 * 100 = 28.999…`)
- Thai text: `String.length` counts UTF-16 units, not glyphs; combining marks (◌ั ◌่), leading vowels (เ แ โ ใ ไ) that change sort order, Thai digits (๐–๙), mixed Thai/English, whitespace-only
- dates: tests run with `TZ=Asia/Bangkok` (`npm test` sets it). Cover midnight in Bangkok vs UTC, month end, leap day (2028-02-29), Buddhist-era years (2569 = 2026, two-digit `69`), invalid dates (`32 พ.ย.`) that `new Date` would silently roll over
- regex parsers: OCR noise, labels on the next line, the same label twice, a near-miss label (`ค่าธรรมเนียม` vs `จำนวน`), very long input (catastrophic backtracking: time it)
- crypto: wrong key, tampered ciphertext, IV reuse (two encryptions of the same value must differ), round trip of every field type
- idempotence (call twice, same result), order independence, duplicates in a list
- input objects must not be mutated (deep-copy before, `deepEqual` after)
- async: a promise the function forgot to `await` (assert after the call resolves)

Tag discipline (the critic checks it): `[spec]` only for statements the user's requirement makes. Skipping empty values, rounding mode, and "other fields are ignored" come from reading the code, so they are `[code]` or `[tech]`. Behaviour that is undecided is named `pinned - current behaviour: ...` and listed as an open question, never presented as intended.

Tag each case `[biz]` or `[tech]`. A plan with zero `[tech]` cases for a function that parses, indexes, or handles money or dates is incomplete.

### 3.3 Every field asserted

For each object the function returns or builds:
- Prefer one `assert.deepEqual(got, want)` (strict mode) on the whole object with **every field written out** in `want`. Generated fields (ids, `updated_at`) are fixed by input or compared separately.
- Or assert each field. Either way, a field not asserted must be listed in a comment `// not asserted: field (reason)`.
- Fields on the **input** side too: a fixture that leaves a field unset proves nothing about it.
- Run `check.sh <src> <test> TypeName ...`: it lists fields that never appear in the test. "Appears" is the weak form; the critic checks "asserted".

## 4. Code conventions (match the repo)

- Runner: `node:test` + `node:assert/strict`. No Jest/Vitest; the repo has none. Do not add a test dependency without asking the user.
- File: `src/lib/<name>.test.ts` next to the source. If it exists, add to it.
- Import the module under test with a **relative path and the `.ts` extension** (`import { parseSlip } from "./slip.ts"`). The source itself may use `@/...`; `scripts/test-alias.mjs` resolves it.
- One `test("...")` per case, or a table looped into `test(...)`; names start with the behaviour, e.g. `"rejects three decimals"`.
- Build `Date` expectations with the local constructor (`new Date(2026, 10, 13, 14, 32)`), never a computed value from the function under test.
- Expected values are literals, never computed by the production function under test.
- No shared mutable fixtures between tests.

## 5. Run

```bash
npm test                                                      # everything
TZ=Asia/Bangkok node --import ./scripts/test-alias.mjs --test src/lib/<name>.test.ts
TZ=Asia/Bangkok node --import ./scripts/test-alias.mjs --test --test-name-pattern 'rejects' src/lib/<name>.test.ts
npx tsc --noEmit -p .                                         # tests must typecheck too
.claude/skills/ts-unit-test/check.sh src/lib/<name>.ts src/lib/<name>.test.ts [TypeName ...]
```

- Node 22 is keg-only on this Mac: if `node` is not found, `export PATH=/opt/homebrew/opt/node@22/bin:$PATH`.
- Max 3 fix rounds per failing test. Still red: keep it with `test.skip("reason: ...")` / `{ skip: "reason" }` and report it. Never delete it, never loosen the assertion.

## 6. Hard rules

- Never edit production code to make a test pass. A real bug is reported with the failing case.
- Never weaken an existing assertion.
- No always-green test: `assert.ok(result)` alone on a function that should reject input is not a test.
- The working tree may hold the user's own uncommitted edits (`git status` first). Never `git checkout`/`stash`/`reset` a file you did not create.

## 7. Critic procedure (see `ts-test-critic` agent)

The critic reads the tests, the source, and the `check.sh` output, then attacks:

1. **Failure table**: rebuild the 3.1 table from the source independently and diff it against the tests.
2. **Weak assertions**: assertions that would still pass if the function returned `null`, `undefined`, `0`, `""`, `[]`, or the wrong field.
3. **Fields**: for each object, which fields are truly asserted (not just present).
4. **Technical gaps**: walk the 3.2 list against the function; name each missing case.
5. **Mutation check**: 3 to 5 mutations, one at a time. Back up with `bak=$(mktemp) && cp file "$bak"`, mutate with `sed -i ''`, run the test file, restore with `cp "$bak" file`, then `cmp "$bak" file` to prove it is byte-identical. A mutation that fails to typecheck or load does not count. A mutation that stays green is a missing case.
6. **Spec vs code**: any `[spec]` case that was bent to fit the code is a finding.

Output: numbered objections, each with severity (blocker / should-fix / nit), evidence (file:line or mutation), and the case to add. No praise, no summary of what is fine.

## 8. Limits to state in the final report

- Pure logic only: IndexedDB (Dexie), Supabase, RLS and sync are not exercised; say what was left out.
- Slip parser samples are hand-written imitations of Live Text output unless the user supplied real ones.
- `check.sh` is grep-based: it finds gaps, it does not prove completeness.

## 9. Final reply format

```
Cases: <n> planned ([spec] a, [code] b, [biz] c, [tech] d), <n> passing, <n> skipped
Failure paths: <covered>/<total>, UNCOVERED: <list with reason>
Mutations: <caught>/<tried>
check.sh: <OK | n findings, each resolved or listed>
Suspected bugs: <list>
Open objections: <critic's unresolved items>
```
