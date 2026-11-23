#!/bin/bash
# Tests for tools/gate.sh using GATE_STEPS_OVERRIDE stub steps.
# Run: bash tools/gate.test.sh
set -u
here="$(cd "$(dirname "$0")" && pwd)"
gate="$here/gate.sh"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
fails=0

tab="$(printf '\t')"

check() { # name, command...: passes when the command succeeds
  local name="$1"; shift
  if "$@"; then echo "ok   - $name"; else echo "FAIL - $name"; fails=$((fails + 1)); fi
}
rc_is() { [ "$rc" -eq "$1" ]; }
rc_nonzero() { [ "$rc" -ne 0 ]; }
has_both() { has "$1" "$3" && has "$2" "$3"; }
lacks_status() { ! grep -q '^\(FAIL\|MISSING\) ' "$1"; }
summary_has() { sed -n '/^SUMMARY/,$p' "$2" | grep -q -- "$1"; }
has() { grep -q -- "$1" "$2"; }

run_gate() { # outfile, steps...; sets rc
  local out="$1"; shift
  local steps=""
  for s in "$@"; do steps="${steps}${s}
"; done
  GATE_STEPS_OVERRIDE="$steps" GATE_LOG_DIR="$work/logs" bash "$gate" >"$out" 2>&1
  rc=$?
}

# Case 1: all stubs succeed
run_gate "$work/c1.out" "one${tab}true" "two${tab}echo hello"
check "case 1: exit 0" rc_is 0
check "case 1: PASS lines" has_both '^PASS one ' '^PASS two ' "$work/c1.out"
check "case 1: no FAIL/MISSING" lacks_status "$work/c1.out"

# Case 2: one failure, later steps still run, summary names it
run_gate "$work/c2.out" "first${tab}true" "broken${tab}echo boom; exit 3" "last${tab}true"
check "case 2: non-zero exit" rc_nonzero
check "case 2: FAIL line" has '^FAIL broken ' "$work/c2.out"
check "case 2: later step ran" has '^PASS last ' "$work/c2.out"
check "case 2: log tail shown" has 'boom' "$work/c2.out"
check "case 2: summary names failed step" summary_has 'broken' "$work/c2.out"

# Case 3: missing tool
run_gate "$work/c3.out" "ghost${tab}definitely-not-a-real-tool-xyz --version" "fine${tab}true"
check "case 3: non-zero exit" rc_nonzero
check "case 3: MISSING line" has '^MISSING ghost ' "$work/c3.out"
check "case 3: later step ran" has '^PASS fine ' "$work/c3.out"
check "case 3: summary names missing step" summary_has 'ghost' "$work/c3.out"


# Case 4: zero steps fails
GATE_STEPS_OVERRIDE=$'\n' GATE_LOG_DIR="$work/logs" bash "$gate" >"$work/c4.out" 2>&1; rc=$?
check "case 4: zero steps non-zero exit" rc_nonzero
check "case 4: MISSING steps" has '^MISSING steps ' "$work/c4.out"

# Scratch repo used as GATE_ROOT for the remaining cases
repo="$work/repo"
mkdir -p "$repo/tools/e2e"
git -C "$repo" init -q
git -C "$repo" config user.email t@example.com
git -C "$repo" config user.name t
printf 'a\n' > "$repo/tracked.txt"
printf 'p\n' > "$repo/pre.txt"
printf 'console.log("x")\n' > "$repo/tools/ok.mjs"
git -C "$repo" add -A
git -C "$repo" commit -q -m init
printf 'changed before\n' >> "$repo/pre.txt"
rgate() { # outfile, extra env via caller; args are gate args
  local out="$1"; shift
  GATE_ROOT="$repo" GATE_LOG_DIR="$work/logs" bash "$gate" "$@" >"$out" 2>&1
  rc=$?
}

# Case 5: missing script file
GATE_STEPS_OVERRIDE="nope${tab}node tools/nope.mjs
real${tab}node tools/ok.mjs
" rgate "$work/c5.out"
check "case 5: missing script non-zero" rc_nonzero
check "case 5: MISSING with path" has '^MISSING nope ' "$work/c5.out"
check "case 5: existing script passes" has '^PASS real ' "$work/c5.out"
printf 'absent.e2e.mjs\n' > "$work/absent-entry.txt"
GATE_E2E_LIST="$work/absent-entry.txt" GATE_STEPS_OVERRIDE="base${tab}true
" rgate "$work/c5b.out" --e2e
check "case 5: absent e2e entry MISSING" has '^MISSING e2e:absent.e2e.mjs ' "$work/c5b.out"
check "case 5: absent e2e entry non-zero" rc_nonzero

# Case 6: argument errors
rgate "$work/c6.out" --bogus
check "case 6: unknown flag exits 2" rc_is 2
rgate "$work/c6b.out" --binary
check "case 6: --binary without value exits 2" rc_is 2

# Case 7: --binary reaches e2e steps; list tolerates CRLF, indentation, blanks, comments
cat > "$repo/tools/e2e/env.e2e.mjs" <<'JS'
import { appendFileSync } from "node:fs";
appendFileSync(process.env.OUT_FILE, `${process.argv.slice(2).join(",")}|${process.env.MINI_E2E_BINARY}\n`);
JS
printf 'env.e2e.mjs one\r\n\r\n   \r\n  # indented comment\r\n\t env.e2e.mjs two  \r\n# top comment\r\nenv.e2e.mjs three' > "$work/list.txt"
: > "$work/env.out"
(cd "$work" && GATE_E2E_LIST="$work/list.txt" OUT_FILE="$work/env.out" GATE_STEPS_OVERRIDE="base${tab}true
" GATE_ROOT="$repo" GATE_LOG_DIR="$work/logs" bash "$gate" --e2e --binary rel/bin >"$work/c7.out" 2>&1); rc=$?
check "case 7: exit 0" rc_is 0
check "case 7: exactly three e2e steps" test "$(grep -c '^PASS e2e:' "$work/c7.out")" -eq 3
check "case 7: args clean, binary absolute" test "$(tr '\n' ' ' < "$work/env.out")" = "one|$work/rel/bin two|$work/rel/bin three|$work/rel/bin "

# Case 8: comment-only list, and absent list
printf '# nothing\n\n  \n' > "$work/empty.txt"
GATE_E2E_LIST="$work/empty.txt" GATE_STEPS_OVERRIDE="base${tab}true
" rgate "$work/c8.out" --e2e
check "case 8: comment-only list non-zero" rc_nonzero
check "case 8: MISSING e2e-list (empty)" has '^MISSING e2e-list ' "$work/c8.out"
check "case 8: detail says empty" has 'empty' "$work/c8.out"
GATE_E2E_LIST="$work/absent.txt" GATE_STEPS_OVERRIDE="base${tab}true
" rgate "$work/c8b.out" --e2e
check "case 8: absent list MISSING" has '^MISSING e2e-list ' "$work/c8b.out"

# Case 9: DIRTIED lists what the step changed, not pre-existing changes
GATE_STEPS_OVERRIDE="touch${tab}echo more >> tracked.txt
" rgate "$work/c9.out"
check "case 9: step passes" has '^PASS touch ' "$work/c9.out"
check "case 9: DIRTIED lists tracked.txt" sh -c "sed -n '/^DIRTIED/,\$p' '$work/c9.out' | grep -q 'tracked.txt'"
check "case 9: pre-existing change not listed" sh -c "! sed -n '/^DIRTIED/,\$p' '$work/c9.out' | grep -q 'pre.txt'"
git -C "$repo" checkout -q tracked.txt
GATE_STEPS_OVERRIDE="noop${tab}true
" rgate "$work/c9b.out"
check "case 9: untouched run has no DIRTIED" sh -c "! grep -q DIRTIED '$work/c9b.out'"

# Case 11: overrides are announced and never read as a clean pass
GATE_STEPS_OVERRIDE="a${tab}true
b${tab}true
" rgate "$work/c11.out"
check "case 11: exit 0" rc_is 0
check "case 11: steps override announced with count" has '^gate: TEST OVERRIDE GATE_STEPS_OVERRIDE=2 steps' "$work/c11.out"
check "case 11: GATE_ROOT announced" has "^gate: TEST OVERRIDE GATE_ROOT=$repo" "$work/c11.out"
check "case 11: not a merge gate wording" has 'not a merge gate' "$work/c11.out"
check "case 11: no plain all-passed wording" sh -c "! grep -q '^all steps passed' '$work/c11.out'"
GATE_E2E_LIST="$work/empty.txt" GATE_STEPS_OVERRIDE="base${tab}true
" rgate "$work/c11b.out" --e2e
check "case 11: GATE_E2E_LIST announced" has "^gate: TEST OVERRIDE GATE_E2E_LIST=$work/empty.txt" "$work/c11b.out"

# Case 10: -h works via a relative path from another directory
(cd "$here/.." && bash tools/gate.sh -h > "$work/c10.out" 2>&1); rc=$?
check "case 10: -h exits 0 with usage" sh -c "[ $rc -eq 0 ] && grep -q 'Mini merge gate' '$work/c10.out'"

if [ "$fails" -ne 0 ]; then echo "$fails check(s) failed"; exit 1; fi
echo "all gate tests passed"
