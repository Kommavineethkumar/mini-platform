#!/bin/bash
# Tests for check_pty_host in scripts/package-common.sh. Run: bash scripts/package-common.test.sh
set -u
here="$(cd "$(dirname "$0")" && pwd)"
work=$(mktemp -d "${TMPDIR:-/tmp}/package-common-test.XXXXXX")
trap 'rm -rf "$work"' EXIT
fails=0

# Each case runs in a fresh shell so that die's exit does not end this one.
run() { # exe : sets out and rc
  out=$(ROOT="$here/.." MINI_PTY_HOST_TIMEOUT_TENTHS=3 bash -c 'source "$1/package-common.sh"; check_pty_host "$2"' _ "$here" "$1" 2>&1); rc=$?
}
check() { # name, expected rc, expected substring
  if [ "$rc" -eq "$2" ] && [ -z "$3" ] || printf '%s' "$out" | grep -q -- "$3"; then echo "ok   - $1"; else echo "FAIL - $1 (rc=$rc, out=$out)"; fails=$((fails + 1)); fi
}

printf '#!/bin/bash\n[ "$1" = pty-host ] && [ -d "$2" ]\n' > "$work/good"
printf '#!/bin/bash\necho "unknown command $1" >&2; exit 1\n' > "$work/old"
printf '#!/bin/bash\nsleep 30\n' > "$work/stuck"
chmod +x "$work/good" "$work/old" "$work/stuck"

run "$work/good"; check "a binary that answers pty-host passes" 0 ""
run "$work/old"; check "a binary without pty-host is refused" 1 "does not answer 'pty-host'"
run "$work/stuck"; check "a host that never stops is refused" 1 "did not stop on its own"

[ "$fails" -eq 0 ] || exit 1
