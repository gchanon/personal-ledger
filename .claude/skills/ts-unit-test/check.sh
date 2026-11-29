#!/usr/bin/env bash
# Mechanical checks for a generated TypeScript test. Greps only: it finds gaps, it cannot prove coverage.
# Usage (run from repo root):
#   check.sh <source.ts> <source.test.ts> [TypeName ...]
# Exit 0 = no findings, 1 = findings. Output lines start with FINDING or INFO.
set -u
src=${1:?source file}; test=${2:?test file}; shift 2
n=0
finding() { echo "FINDING: $*"; n=$((n + 1)); }
info() { echo "INFO: $*"; }

[ -f "$src" ] && [ -f "$test" ] || { echo "file not found"; exit 2; }

# 1. Failure paths: every thrown message literal must appear in the test.
grep -oE 'throw new [A-Za-z]*Error\((["`])[^"`]*' "$src" | sed -E 's/^throw new [A-Za-z]*Error\(["`]//' | sort -u |
  while IFS= read -r msg; do
    # Template literals: check the text before the first ${.
    probe=${msg%%\$\{*}
    [ -n "$probe" ] && ! grep -qF -- "$probe" "$test" && echo "$msg"
  done > "${TMPDIR:-/tmp}/check-msgs.$$"
while IFS= read -r msg; do finding "thrown message never asserted in the test: \"$msg\""; done < "${TMPDIR:-/tmp}/check-msgs.$$"
n=$((n + $(wc -l < "${TMPDIR:-/tmp}/check-msgs.$$")))
rm -f "${TMPDIR:-/tmp}/check-msgs.$$"
throws=$(grep -cE '\bthrow\b' "$src")
nulls=$(grep -cE 'return (null|undefined)\b|return;' "$src")
info "$src has $throws throw lines and $nulls null/undefined/bare returns"

# 2. Error assertions must check the message, not just that something threw.
grep -nE 'assert\.(throws|rejects)\([^,]+\)\s*;?\s*$' "$test" | sed 's/^/FINDING: bare throws\/rejects without message, line /' && n=$((n + $(grep -cE 'assert\.(throws|rejects)\([^,]+\)\s*;?\s*$' "$test")))
if [ "$nulls" -gt 0 ] && ! grep -qE 'assert\.(equal|strictEqual)\(.*, *(null|undefined)\)|: *(null|undefined)\b' "$test"; then
  finding "source returns null/undefined but the test never asserts equal(…, null|undefined)"
fi

# 3. Imports: relative with .ts; the alias belongs to the source, not the test.
grep -nE 'from "@/' "$test" | sed 's/^/INFO: test imports via @\/ (works through scripts\/test-alias.mjs, but relative .ts is the convention), line /'
base=$(basename "$src")
grep -qE "from \"\./${base}\"" "$test" || finding "test does not import ./${base} with the .ts extension"

# 4. Time zone: date logic must be pinned.
if grep -qE 'new Date|getHours|getDate|getMonth|toLocale' "$src"; then
  grep -q 'TZ=Asia/Bangkok' package.json || finding "source uses local dates but npm test does not pin TZ=Asia/Bangkok"
  info "source uses local dates; run the file with TZ=Asia/Bangkok (npm test does)"
fi

# 5. Field completeness: every field of each named type must be mentioned in the test.
for ty in "$@"; do
  def=$(grep -rlE "^export (type $ty =|interface $ty\b)" src 2>/dev/null | head -1)
  [ -n "$def" ] || { finding "type $ty not found under src/"; continue; }
  fields=$(awk -v t="$ty" '
    $0 ~ "^export (type "t" =|interface "t")" {on=1; next}
    on && /^}/ {exit}
    on && /^  [A-Za-z_][A-Za-z0-9_]*\??:/ {sub(/^  /, ""); sub(/\??:.*/, ""); print}' "$def")
  for f in $fields; do
    grep -qE "\b$f\b" "$test" || finding "$ty.$f never appears in the test (not set on input or not asserted)"
  done
  info "$ty: $(echo $fields | wc -w | tr -d ' ') fields checked ('appears' is weaker than 'asserted'; the critic must confirm)"
done

# 6. Weak assertions.
grep -nE 'assert\.ok\((got|result|res|out)\)|assert\((got|result|res|out)\)|assert\.notEqual\([^,]+, *(null|undefined)\)' "$test" |
  sed 's/^/INFO: weak assertion candidate, line /' | head -5

[ "$n" -eq 0 ] && echo "OK: no findings" || echo "TOTAL FINDINGS: $n"
[ "$n" -eq 0 ]
