# personal-ledger

How the pieces fit together: see `ARCHITECTURE.md`.

## Unit tests

- Writing, adding or improving tests for anything under `src/lib/` → use the `ts-unit-test` skill (`.claude/skills/ts-unit-test/SKILL.md`). The feature author orchestrates; a separate `ts-test-writer` agent writes the tests and a separate `ts-test-critic` agent attacks them. The author never writes or approves its own tests.
- Runner is `node:test` + `node:assert/strict`, run with `npm test` (pins `TZ=Asia/Bangkok`, resolves `@/` via `scripts/test-alias.mjs`). No Jest/Vitest; ask before adding a test dependency.
- Modules that touch Dexie/IndexedDB, Supabase or React are not unit-tested yet; verify those in the browser preview.
- Node 22 is keg-only on this Mac: `export PATH=/opt/homebrew/opt/node@22/bin:$PATH` if `node` is missing.
