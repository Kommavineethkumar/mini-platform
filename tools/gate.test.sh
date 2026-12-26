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
lacks_step() { ! grep -q "^\(PASS\|FAIL\|MISSING\) $1 " "$2"; }
no_process_with() { ! pgrep -f -- "$1" >/dev/null; }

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
# --e2e requires an existing, executable --binary; this stub stands in for target/debug/mini.
stub="$work/bin/mini"
mkdir -p "$work/bin"
printf '#!/bin/sh\nexit 0\n' > "$stub"
chmod +x "$stub"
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
" rgate "$work/c5b.out" --e2e --binary "$stub"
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
mkdir -p "$work/rel" && cp "$stub" "$work/rel/bin"
(cd "$work" && GATE_E2E_LIST="$work/list.txt" OUT_FILE="$work/env.out" GATE_STEPS_OVERRIDE="base${tab}true
" GATE_ROOT="$repo" GATE_LOG_DIR="$work/logs" bash "$gate" --e2e --binary rel/bin >"$work/c7.out" 2>&1); rc=$?
check "case 7: exit 0" rc_is 0
check "case 7: exactly three e2e steps" test "$(grep -c '^PASS e2e:' "$work/c7.out")" -eq 3
check "case 7: args clean, binary absolute" test "$(tr '\n' ' ' < "$work/env.out")" = "one|$work/rel/bin two|$work/rel/bin three|$work/rel/bin "

# Case 8: comment-only list, and absent list
printf '# nothing\n\n  \n' > "$work/empty.txt"
GATE_E2E_LIST="$work/empty.txt" GATE_STEPS_OVERRIDE="base${tab}true
" rgate "$work/c8.out" --e2e --binary "$stub"
check "case 8: comment-only list non-zero" rc_nonzero
check "case 8: MISSING e2e-list (empty)" has '^MISSING e2e-list ' "$work/c8.out"
check "case 8: detail says empty" has 'empty' "$work/c8.out"
GATE_E2E_LIST="$work/absent.txt" GATE_STEPS_OVERRIDE="base${tab}true
" rgate "$work/c8b.out" --e2e --binary "$stub"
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
" rgate "$work/c11b.out" --e2e --binary "$stub"
check "case 11: GATE_E2E_LIST announced" has "^gate: TEST OVERRIDE GATE_E2E_LIST=$work/empty.txt" "$work/c11b.out"

# Case 10: -h works via a relative path from another directory
(cd "$here/.." && bash tools/gate.sh -h > "$work/c10.out" 2>&1); rc=$?
check "case 10: -h exits 0 with usage" sh -c "[ $rc -eq 0 ] && grep -q 'Mini merge gate' '$work/c10.out'"

# Case 12: --e2e needs an existing, executable --binary (scripts otherwise fall back to a dev host or target/debug/mini)
GATE_E2E_LIST="$work/list.txt" GATE_STEPS_OVERRIDE="base${tab}true
" rgate "$work/c12.out" --e2e
check "case 12: --e2e without --binary exits 2" rc_is 2
check "case 12: usage line printed" has '^usage: tools/gate.sh' "$work/c12.out"
check "case 12: no step ran" sh -c "! grep -q '^PASS ' '$work/c12.out'"
rgate "$work/c12b.out" --e2e --binary "$work/no-such-binary"
check "case 12: absent --binary exits 2" rc_is 2
check "case 12: absent --binary named" has 'no-such-binary' "$work/c12b.out"
printf 'not a program\n' > "$work/plain-file"
rgate "$work/c12c.out" --e2e --binary "$work/plain-file"
check "case 12: non-executable --binary exits 2" rc_is 2
rgate "$work/c12d.out" --e2e --binary "$work/bin"
check "case 12: a directory as --binary exits 2" rc_is 2

# Case 13: an override step list without a trailing newline keeps its last step apart from the e2e entries
: > "$work/env.out"
printf 'env.e2e.mjs only\n' > "$work/one.txt"
GATE_E2E_LIST="$work/one.txt" OUT_FILE="$work/env.out" GATE_STEPS_OVERRIDE="a${tab}true
last${tab}true" rgate "$work/c13.out" --e2e --binary "$stub"
check "case 13: exit 0" rc_is 0
check "case 13: last override step ran on its own" has '^PASS last ' "$work/c13.out"
check "case 13: e2e entry ran on its own" has '^PASS e2e:env.e2e.mjs ' "$work/c13.out"
check "case 13: e2e entry got its own args" test "$(cat "$work/env.out")" = "only|$stub"

# Case 14: a step past GATE_STEP_TIMEOUT is killed with its children and reported as timed out
# The grandchild ignores SIGTERM, so this also covers the SIGKILL that follows the grace period.
start14=$SECONDS
GATE_STEP_TIMEOUT=1 GATE_KILL_GRACE=1 GATE_STEPS_OVERRIDE="slow${tab}sh -c '(trap \"\" TERM; exec sleep 30) & echo \$! > \"\$1\"; wait' sh '$work/slow.pid'
after${tab}true
" rgate "$work/c14.out"
elapsed14=$((SECONDS - start14))
check "case 14: non-zero exit" rc_nonzero
check "case 14: timed-out FAIL line" has '^FAIL slow [0-9]*s (timed out after 1s)$' "$work/c14.out"
check "case 14: later step still ran" has '^PASS after ' "$work/c14.out"
check "case 14: summary names the timed-out step" summary_has 'timed out: slow' "$work/c14.out"
check "case 14: returned well before the step's 30 s" test "$elapsed14" -lt 15
# Killed is enough: where PID 1 is no init (a container), the killed process stays a zombie until PID 1 reaps it.
check "case 14: the step's child process is gone" sh -c "s=\$(ps -o stat= -p \"\$(cat '$work/slow.pid')\" 2>/dev/null); case \"\$s\" in ''|Z*) exit 0;; *) exit 1;; esac"
check "case 14: an ordinary failure does not say timed out" sh -c "! grep -q 'timed out' '$work/c2.out'"

# Case 15: a fast step is unaffected by the limit and leaves no watchdog behind
ln -s "$gate" "$work/gate-under-test.sh"
start15=$SECONDS
GATE_STEP_TIMEOUT=30 GATE_STEPS_OVERRIDE="quick${tab}true
" GATE_ROOT="$repo" GATE_LOG_DIR="$work/logs" bash "$work/gate-under-test.sh" >"$work/c15.out" 2>&1; rc=$?
elapsed15=$((SECONDS - start15))
check "case 15: exit 0" rc_is 0
check "case 15: plain PASS line" has '^PASS quick [0-9]*s$' "$work/c15.out"
check "case 15: did not wait for the limit" test "$elapsed15" -lt 10
check "case 15: no watchdog process left" no_process_with "$work/gate-under-test.sh"

# Case 16: bad GATE_STEP_TIMEOUT is refused; a step's exit 2 (an INCONCLUSIVE script) is a failure
GATE_STEP_TIMEOUT=abc GATE_STEPS_OVERRIDE="a${tab}true
" rgate "$work/c16.out"
check "case 16: non-numeric GATE_STEP_TIMEOUT exits 2" rc_is 2
GATE_STEP_TIMEOUT=0 GATE_STEPS_OVERRIDE="a${tab}true
" rgate "$work/c16b.out"
check "case 16: zero GATE_STEP_TIMEOUT exits 2" rc_is 2
GATE_STEPS_OVERRIDE="inconclusive${tab}echo INCONCLUSIVE; exit 2
" rgate "$work/c16c.out"
check "case 16: exit 2 step is FAIL" has '^FAIL inconclusive ' "$work/c16c.out"
check "case 16: exit 2 step fails the gate" rc_nonzero

# Case 17: the browser-suite step needs Chrome; without it the step is MISSING, never a pass
printf '{"name":"r","private":true,"scripts":{"test:browser":"node tools/ok.mjs"}}\n' > "$repo/package.json"
CHROME_PATH="$work/no-chrome" CHROME="" GATE_STEPS_OVERRIDE="browser-test${tab}pnpm test:browser
" rgate "$work/c17.out"
check "case 17: no Chrome is MISSING" has '^MISSING browser-test ' "$work/c17.out"
check "case 17: the reason names Chrome" has '| Chrome not found at ' "$work/c17.out"
check "case 17: no Chrome fails the gate" rc_nonzero
CHROME_PATH="$stub" GATE_STEPS_OVERRIDE="browser-test${tab}pnpm test:browser
" rgate "$work/c17b.out"
check "case 17: with Chrome at CHROME_PATH the step runs" has '^PASS browser-test ' "$work/c17b.out"
CHROME_PATH="" CHROME="$stub" GATE_STEPS_OVERRIDE="browser-test${tab}pnpm test:browser
" rgate "$work/c17c.out"
check "case 17: CHROME (the e2e variable) also names the browser" has '^PASS browser-test ' "$work/c17c.out"
printf '{"name":"r","private":true,"scripts":{}}\n' > "$repo/package.json"
CHROME_PATH="$stub" GATE_STEPS_OVERRIDE="browser-test${tab}pnpm test:browser
" rgate "$work/c17d.out"
check "case 17: no test:browser script is MISSING" has '^MISSING browser-test ' "$work/c17d.out"
check "case 17: the reason names the script" has '| no test:browser script in package.json' "$work/c17d.out"
# The real step list (no override): the step is in the default set, not in --fast.
CHROME_PATH="$work/no-chrome" CHROME="" rgate "$work/c17e.out"
check "case 17: the default set lists browser-test" has '^MISSING browser-test ' "$work/c17e.out"
CHROME_PATH="$work/no-chrome" CHROME="" rgate "$work/c17f.out" --fast
check "case 17: --fast does not" lacks_step browser-test "$work/c17f.out"
# Final review C-6: a --fast summary names the steps it did not run; a full run says nothing of the kind.
check "case 17: --fast summary names the steps not run" has '^not run (--fast): browser-test build cargo-build cargo-deny$' "$work/c17f.out"
check "case 17: a full run has no not-run line" sh -c "! grep -q '^not run' '$work/c17e.out'"
rm -f "$repo/package.json"

if [ "$fails" -ne 0 ]; then echo "$fails check(s) failed"; exit 1; fi
echo "all gate tests passed"
