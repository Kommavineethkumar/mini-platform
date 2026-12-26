#!/bin/bash
# Mini merge gate: one command that says whether the tree is healthy.
#
#   tools/gate.sh [--fast] [--e2e --binary <path>]
#
#   --fast           check-case, chromium-age, check-look-adoption, typecheck, lint (Biome + clippy ratchet), lint-style, JS tests, cargo test
#   (default)        --fast plus the apps' browser suites (`pnpm test:browser`: needs Chrome at
#                    CHROME_PATH or CHROME, MISSING without it), pnpm build, cargo build,
#                    cargo deny check bans licenses sources
#   --e2e            also run each line of tools/e2e/gate-list.txt as
#                    `node tools/e2e/<line>` (blank lines and # comments skipped)
#   --binary <path>  the mini binary, exported to e2e scripts as MINI_E2E_BINARY. Required with
#                    --e2e (exit 2 without it, or if the path is not an executable file): several
#                    scripts otherwise fall back to a dev host or target/debug/mini.
#                    The e2e scripts also get CHROME, the browser they drive: yours if set,
#                    otherwise what tools/chrome-path.mjs picks (it says why the installed
#                    Chrome is not always the one).
#
# cargo-deny skips advisories on purpose, so the gate gives the same answer for the same commit;
# a newly published advisory is reported by CI's separate, non-blocking advisories check. One step does
# depend on the day: chromium-age fails once the pinned Chromium is 22 days old, because Mini stops
# starting it at 43 and there must be time to ship a newer one (docs/dev/chromium-update.md).
#
# Every step runs even after a failure. Output per step: `PASS|FAIL|MISSING <step> <n>s`.
# A step whose tool (or script, or list file) is absent is MISSING and fails the gate.
# Each step has a wall-clock limit, GATE_STEP_TIMEOUT seconds (default 1200). On expiry the
# step and its child processes are killed and the line reads
# `FAIL <step> <n>s (timed out after <limit>s)`.
# Exit 0 only if every step passed. Step logs go to GATE_LOG_DIR (default: mktemp -d);
# on failure the last 20 lines of the log are printed. Paths the gate itself changed
# in the working tree are listed under DIRTIED (changes present before the run are not).
# CARGO_TARGET_DIR is respected from the environment and never set here.
#
# GATE_STEPS_OVERRIDE (for tests only): replaces the step list. One step per line,
# `name<TAB>command`. The command runs under `bash -c` from the repo root; it is
# MISSING if its first word is not an available command, or if it is `node <file>` /
# `bash <file>` and that file does not exist. A run with no steps is `MISSING steps`.
#
# Test-only seams (used by tools/gate.test.sh):
#   GATE_ROOT          run against this directory (a scratch git repo) instead of the repo
#   GATE_E2E_LIST      path of the e2e list (default tools/e2e/gate-list.txt under the root)
#   Each is announced as `gate: TEST OVERRIDE ...` and a pass is never reported as a clean gate.
#   GATE_STEPS_OVERRIDE still appends the --e2e entries, so the list can be tested with stubs.

set -u

self="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
root="${GATE_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"

fast=0; e2e=0; binary=""
while [ $# -gt 0 ]; do
  case "$1" in
    --fast) fast=1 ;;
    --e2e) e2e=1 ;;
    --binary)
      if [ $# -lt 2 ]; then echo "gate: --binary needs a path" >&2; exit 2; fi
      case "$2" in /*) binary="$2" ;; *) binary="$PWD/$2" ;; esac
      shift ;;
    -h|--help) awk 'NR > 1 && /^#/ { print; next } NR > 1 { exit }' "$self"; exit 0 ;;
    *) echo "gate: unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done
usage="usage: tools/gate.sh [--fast] [--e2e --binary <path>]"
if [ "$e2e" -eq 1 ] && [ -z "$binary" ]; then
  echo "gate: --e2e needs --binary <path>, the mini binary the end-to-end scripts drive" >&2
  echo "$usage" >&2
  exit 2
fi
if [ -n "$binary" ]; then
  if [ ! -f "$binary" ] || [ ! -x "$binary" ]; then
    echo "gate: --binary $binary is not an executable file" >&2
    echo "$usage" >&2
    exit 2
  fi
  export MINI_E2E_BINARY="$binary"
fi
# One browser for every e2e script: most read CHROME themselves, each with its own fallback.
if [ "$e2e" -eq 1 ] && [ -z "${CHROME:-}" ] && [ -f "$root/tools/chrome-path.mjs" ] && command -v node >/dev/null 2>&1; then
  picked="$(node "$root/tools/chrome-path.mjs" 2>/dev/null)"
  if [ -n "$picked" ]; then export CHROME="$picked"; fi
fi

step_timeout="${GATE_STEP_TIMEOUT:-1200}"
case "$step_timeout" in
  ''|0*|*[!0-9]*)
    echo "gate: GATE_STEP_TIMEOUT must be a whole number of seconds above zero, not '$step_timeout'" >&2
    exit 2 ;;
esac

cd "$root" || exit 2

if ! command -v cargo >/dev/null 2>&1 && [ -d "$HOME/.cargo/bin" ]; then
  PATH="$HOME/.cargo/bin:$PATH"; export PATH
fi

tab="$(printf '\t')"
nl="
"
log_dir="${GATE_LOG_DIR:-$(mktemp -d "${TMPDIR:-/tmp}/mini-gate.XXXXXX")}"
mkdir -p "$log_dir"
echo "gate: logs in $log_dir"

override=0; not_run=""
if [ -n "${GATE_ROOT:-}" ]; then echo "gate: TEST OVERRIDE GATE_ROOT=$GATE_ROOT"; override=1; fi
if [ -n "${GATE_E2E_LIST:-}" ]; then echo "gate: TEST OVERRIDE GATE_E2E_LIST=$GATE_E2E_LIST"; override=1; fi
if [ -n "${GATE_STEPS_OVERRIDE:-}" ]; then
  n="$(printf '%s\n' "$GATE_STEPS_OVERRIDE" | grep -c '[^[:space:]]')"
  echo "gate: TEST OVERRIDE GATE_STEPS_OVERRIDE=$n steps"; override=1
fi

# The apps' browser suites (`pnpm test:browser`) launch the Chrome at CHROME_PATH; the e2e scripts read CHROME.
# Either one names the browser for both; without them, the macOS install path.
export CHROME_PATH="${CHROME_PATH:-${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}}"

steps=""
add() { steps="${steps}$1${tab}$2${nl}"; }

if [ -n "${GATE_STEPS_OVERRIDE:-}" ]; then
  # Always end with a newline, so e2e entries appended below never join the last line.
  steps="$GATE_STEPS_OVERRIDE$nl"
else
  add check-case "node tools/check-case.mjs"
  add chromium-age "node tools/chromium-pack.mjs check"
  add keyboard-reach "node tools/keyboard-reach.mjs"
  # The no-history mode: the full mode needs the merge-base, which a shallow clone does not have (tools/check-look-adoption.mjs).
  add check-look-adoption "node tools/check-look-adoption.mjs --structure"
  add typecheck "pnpm typecheck"
  add lint "pnpm lint"
  add lint-style "pnpm lint:style"
  # Content-hashed cross-worktree Vitest runner (--no-isolate + targeted --isolate retry, bounded workers).
  add test "node tools/test-js.mjs"
  add cargo-test "cargo test --workspace --locked"
  if [ "$fast" -eq 0 ]; then
    # Served from source (no build needed), but about a minute or more, so not in --fast.
    add browser-test "pnpm test:browser"
    add build "pnpm build"
    add cargo-build "cargo build --workspace --locked"
    add cargo-deny "cargo deny check bans licenses sources"
  else
    # Named in the summary, so a --fast pass is never read as the full gate (final review C-6).
    not_run="browser-test build cargo-build cargo-deny"
  fi
fi

# Print a reason if the step cannot run, nothing otherwise.
missing_reason() {
  local cmd="$1" first second
  first="${cmd%% *}"
  second="${cmd#* }"; second="${second%% *}"
  case "$first" in
    __missing__) echo "${cmd#__missing__ }"; return ;;
  esac
  if ! command -v "$first" >/dev/null 2>&1; then echo "$first not found"; return; fi
  if [ "$first" = "cargo" ] && [ "$second" = "deny" ] && ! command -v cargo-deny >/dev/null 2>&1; then
    echo "cargo-deny not found"; return
  fi
  case "$first" in
    node|bash)
      if [ "$second" != "$cmd" ]; then
        case "$second" in
          -*) ;;
          *) if [ ! -f "$second" ]; then echo "$second not found"; return; fi ;;
        esac
      fi ;;
  esac
  if [ "$cmd" = "pnpm lint" ]; then
    if ! node -e 'process.exit(((require("./package.json").scripts||{}).lint)?0:1)' >/dev/null 2>&1; then
      echo "no lint script in package.json"; return
    fi
  fi
  if [ "$cmd" = "pnpm test:browser" ]; then
    if ! node -e 'process.exit(((require("./package.json").scripts||{})["test:browser"])?0:1)' >/dev/null 2>&1; then
      echo "no test:browser script in package.json"; return
    fi
    if [ ! -x "$CHROME_PATH" ]; then echo "Chrome not found at $CHROME_PATH (set CHROME_PATH or CHROME)"; return; fi
  fi
}

# e2e steps
if [ "$e2e" -eq 1 ]; then
  list="${GATE_E2E_LIST:-tools/e2e/gate-list.txt}"
  if [ ! -f "$list" ]; then
    add e2e-list "__missing__ $list absent"
  else
    entries=0
    while IFS= read -r line || [ -n "$line" ]; do
      line="$(printf '%s' "$line" | tr -d '\r' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
      case "$line" in ''|'#'*) continue ;; esac
      add "e2e:${line%% *}" "node tools/e2e/$line"
      entries=$((entries + 1))
    done < "$list"
    if [ "$entries" -eq 0 ]; then add e2e-list "__missing__ $list empty (no entries)"; fi
  fi
fi

if [ -z "$(printf '%s' "$steps" | tr -d '[:space:]')" ]; then
  add steps "__missing__ no steps to run"
fi

snapshot() {
  git status --porcelain --untracked-files=all 2>/dev/null | while IFS= read -r l; do
    p="${l#???}"
    if [ -e "$p" ]; then h="$(git hash-object -- "$p" 2>/dev/null)"; else h="gone"; fi
    printf '%s\t%s\n' "$l" "$h"
  done
}
before="$(snapshot)"

# Every descendant of a pid (from the ps parent links), one per line.
descendants() {
  ps -A -o pid= -o ppid= 2>/dev/null | awk -v root="$1" '
    { parent[$1] = $2 }
    END {
      found[root] = 1; grew = 1
      while (grew) { grew = 0; for (p in parent) if (!(p in found) && (parent[p] in found)) { found[p] = 1; grew = 1 } }
      for (p in found) if (p != root) print p
    }'
}

# Signal a step: its process group (it leads one, see run_step) plus every listed pid, which
# also reaches children that moved to a group of their own.
signal_step() { # signal, group leader pid, pids...
  local sig="$1" group="$2"; shift 2
  kill -s "$sig" -- "-$group" 2>/dev/null
  for p in "$@"; do kill -s "$sig" "$p" 2>/dev/null; done
}

# Runs in the background next to a step: after the limit, marks the timeout and kills the step
# and its children (SIGTERM, then SIGKILL for anything still alive 3 seconds later).
watchdog() { # step pid, limit in seconds, flag file
  local pid="$1" limit="$2" flag="$3" i=0 tree
  while [ "$i" -lt "$limit" ]; do
    sleep 1
    kill -0 "$pid" 2>/dev/null || exit 0
    i=$((i + 1))
  done
  : > "$flag"
  tree="$pid $(descendants "$pid" | tr '\n' ' ')"
  # shellcheck disable=SC2086 # $tree is one pid per word
  signal_step TERM "$pid" $tree
  local grace="${GATE_KILL_GRACE:-3}"
  i=0
  # shellcheck disable=SC2086
  while [ "$i" -lt "$grace" ] && any_alive $tree; do
    sleep 1; i=$((i + 1))
  done
  # shellcheck disable=SC2086
  signal_step KILL "$pid" $tree
}

any_alive() { # pids...
  local p
  for p in "$@"; do kill -0 "$p" 2>/dev/null && return 0; done
  return 1
}

# Runs one step under the time limit; sets step_rc and step_timed_out. Job control (set -m) puts
# the step and the watchdog each in a process group of its own, so either can be killed whole.
step_pid=""; watch_pid=""
run_step() { # command, log file
  local flag="$log_dir/.timed-out"
  rm -f "$flag"
  set -m
  bash -c "$1" > "$2" 2>&1 < /dev/null &
  step_pid=$!
  watchdog "$step_pid" "$step_timeout" "$flag" > /dev/null 2>&1 < /dev/null &
  watch_pid=$!
  set +m
  wait "$step_pid"; step_rc=$?
  # After a timeout the watchdog is still sending SIGKILL to whatever ignored SIGTERM: let it finish.
  [ -f "$flag" ] || kill -s TERM -- "-$watch_pid" 2>/dev/null
  wait "$watch_pid" 2>/dev/null
  step_pid=""; watch_pid=""
  step_timed_out=0
  if [ -f "$flag" ]; then
    step_timed_out=1; rm -f "$flag"
    echo "gate: timed out after ${step_timeout}s; the step and its child processes were killed" >> "$2"
  fi
}

# shellcheck disable=SC2329 # invoked by the trap below
on_signal() {
  if [ -n "$step_pid" ]; then
    # shellcheck disable=SC2046
    signal_step TERM "$step_pid" "$step_pid" $(descendants "$step_pid")
  fi
  [ -n "$watch_pid" ] && kill -s TERM -- "-$watch_pid" 2>/dev/null
  echo "gate: interrupted" >&2
  exit 130
}
trap on_signal INT TERM

failed=""; missing=""; timedout=""; rc=0
while IFS="$tab" read -r name cmd; do
  [ -z "$name" ] && continue
  start=$SECONDS
  log="$log_dir/$(printf '%s' "$name" | tr -c 'A-Za-z0-9._-' '_').log"
  reason="$(missing_reason "$cmd")"
  note=""
  if [ -n "$reason" ]; then
    echo "$reason" > "$log"
    status=MISSING; missing="$missing $name"; rc=1
  else
    run_step "$cmd" "$log"
    if [ "$step_timed_out" -eq 1 ]; then
      status=FAIL; failed="$failed $name"; timedout="$timedout $name"; rc=1
      note=" (timed out after ${step_timeout}s)"
    elif [ "$step_rc" -eq 0 ]; then
      status=PASS
    else
      status=FAIL; failed="$failed $name"; rc=1
    fi
  fi
  echo "$status $name $((SECONDS - start))s$note"
  if [ "$status" != PASS ]; then
    tail -n 20 "$log" | sed 's/^/    | /'
  fi
done <<EOS
$steps
EOS

after="$(snapshot)"
dirtied="$(printf '%s\n' "$after" | grep -vxF -f <(printf '%s\n' "$before") | cut -f1 | sed 's/^...//')"

echo
echo "SUMMARY"
if [ "$rc" -eq 0 ]; then
  if [ "$override" -eq 1 ]; then
    echo "gate: steps passed under TEST OVERRIDE; this run is not a merge gate"
  else
    echo "all steps passed"
  fi
else
  [ -n "$failed" ] && echo "failed:$failed"
  [ -n "$timedout" ] && echo "timed out:$timedout"
  [ -n "$missing" ] && echo "missing:$missing"
fi
[ -n "$not_run" ] && echo "not run (--fast): $not_run"
if [ -n "$dirtied" ]; then
  echo
  echo "DIRTIED (changed by this run):"
  printf '%s\n' "$dirtied" | sed 's/^/  /'
fi
exit "$rc"
