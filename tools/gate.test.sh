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

if [ "$fails" -ne 0 ]; then echo "$fails check(s) failed"; exit 1; fi
echo "all gate tests passed"
