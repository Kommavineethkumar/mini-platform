#!/bin/bash
# Mini merge gate: one command that says whether the tree is healthy.
#
#   tools/gate.sh [--fast] [--e2e] [--binary <path>]
#
#   --fast           check-case, typecheck, lint (Biome + clippy ratchet), JS tests, cargo test
#   (default)        --fast plus pnpm build, cargo build, cargo deny check
#   --e2e            also run each line of tools/e2e/gate-list.txt as
#                    `node tools/e2e/<line>` (blank lines and # comments skipped)
#   --binary <path>  exported to e2e scripts as MINI_E2E_BINARY
#
# Every step runs even after a failure. Output per step: `PASS|FAIL|MISSING <step> <n>s`.
# A step whose tool (or script, or list file) is absent is MISSING and fails the gate.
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
    -h|--help) sed -n '2,29p' "$self"; exit 0 ;;
    *) echo "gate: unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done
[ -n "$binary" ] && export MINI_E2E_BINARY="$binary"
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

override=0
if [ -n "${GATE_ROOT:-}" ]; then echo "gate: TEST OVERRIDE GATE_ROOT=$GATE_ROOT"; override=1; fi
if [ -n "${GATE_E2E_LIST:-}" ]; then echo "gate: TEST OVERRIDE GATE_E2E_LIST=$GATE_E2E_LIST"; override=1; fi
if [ -n "${GATE_STEPS_OVERRIDE:-}" ]; then
  n="$(printf '%s\n' "$GATE_STEPS_OVERRIDE" | grep -c '[^[:space:]]')"
  echo "gate: TEST OVERRIDE GATE_STEPS_OVERRIDE=$n steps"; override=1
fi

steps=""
add() { steps="${steps}$1${tab}$2${nl}"; }

if [ -n "${GATE_STEPS_OVERRIDE:-}" ]; then
  steps="$GATE_STEPS_OVERRIDE"
else
  add check-case "node tools/check-case.mjs"
  add typecheck "pnpm typecheck"
  add lint "pnpm lint"
  add test "pnpm -r --no-bail test"
  add cargo-test "cargo test --workspace --locked"
  if [ "$fast" -eq 0 ]; then
    add build "pnpm build"
    add cargo-build "cargo build --workspace --locked"
    add cargo-deny "cargo deny check"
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

failed=""; missing=""; rc=0
while IFS="$tab" read -r name cmd; do
  [ -z "$name" ] && continue
  start=$SECONDS
  log="$log_dir/$(printf '%s' "$name" | tr -c 'A-Za-z0-9._-' '_').log"
  reason="$(missing_reason "$cmd")"
  if [ -n "$reason" ]; then
    echo "$reason" > "$log"
    status=MISSING; missing="$missing $name"; rc=1
  elif bash -c "$cmd" > "$log" 2>&1 < /dev/null; then
    status=PASS
  else
    status=FAIL; failed="$failed $name"; rc=1
  fi
  echo "$status $name $((SECONDS - start))s"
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
  [ -n "$missing" ] && echo "missing:$missing"
fi
if [ -n "$dirtied" ]; then
  echo
  echo "DIRTIED (changed by this run):"
  printf '%s\n' "$dirtied" | sed 's/^/  /'
fi
exit "$rc"
