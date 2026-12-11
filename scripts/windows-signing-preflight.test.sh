#!/bin/bash
# Tests for scripts/windows-signing-preflight.sh. Run: bash scripts/windows-signing-preflight.test.sh
set -u
here="$(cd "$(dirname "$0")" && pwd)"
script="$here/windows-signing-preflight.sh"
fails=0

run() { # VAR=value... : runs the script with only those variables set; sets out and rc
  out=$(env -i PATH="$PATH" "$@" bash "$script" 2>&1); rc=$?
}
check() { # name, expected rc, expected substring
  if [ "$rc" -eq "$2" ] && printf '%s' "$out" | grep -q -- "$3"; then echo "ok   - $1"; else echo "FAIL - $1 (rc=$rc, output: $out)"; fails=$((fails + 1)); fi
}

azure=(AZ_SIGN_ENDPOINT=x AZ_SIGN_ACCOUNT=x AZ_SIGN_PROFILE=x AZURE_TENANT_ID=x AZURE_CLIENT_ID=x AZURE_CLIENT_SECRET=x)

run;                                          check "no settings means unsigned" 0 '^unsigned$'
run PFX_BASE64=x PFX_PASSWORD=x;              check "certificate pair" 0 '^pfx$'
run PFX_BASE64=x;                             check "certificate without a password fails" 1 'PFX_PASSWORD'
run PFX_PASSWORD=x;                           check "password without a certificate fails" 1 'PFX_BASE64'
run "${azure[@]}";                            check "full Azure group" 0 '^azure$'
run AZ_SIGN_ENDPOINT=x;                       check "endpoint alone fails" 1 'AZ_SIGN_ACCOUNT AZ_SIGN_PROFILE AZURE_TENANT_ID'
run AZURE_CLIENT_ID=x AZURE_TENANT_ID=x AZ_SIGN_ENDPOINT=x AZ_SIGN_ACCOUNT=x AZ_SIGN_PROFILE=x; check "missing client secret fails" 1 'AZURE_CLIENT_SECRET'
run "${azure[@]}" PFX_BASE64=x PFX_PASSWORD=x; check "Azure wins over a certificate" 0 '^azure$'
run "${azure[@]:1}" PFX_BASE64=x PFX_PASSWORD=x; check "partial Azure fails even with a certificate" 1 'AZ_SIGN_ENDPOINT'

[ "$fails" -eq 0 ] || { echo "$fails failed"; exit 1; }
