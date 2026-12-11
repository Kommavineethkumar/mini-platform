#!/bin/bash
# Tests for scripts/macos-signing-preflight.sh. Run: bash scripts/macos-signing-preflight.test.sh
set -u
here="$(cd "$(dirname "$0")" && pwd)"
script="$here/macos-signing-preflight.sh"
fails=0

run() { # VAR=value... : runs the script with only those variables set; sets out and rc
  out=$(env -i PATH="$PATH" "$@" bash "$script" 2>&1); rc=$?
}
check() { # name, expected rc, expected substring
  if [ "$rc" -eq "$2" ] && printf '%s' "$out" | grep -q -- "$3"; then echo "ok   - $1"; else echo "FAIL - $1 (rc=$rc, output: $out)"; fails=$((fails + 1)); fi
}

dev=(CERT_P12=x CERT_PASSWORD=x SIGN_IDENTITY=x)
notary=(NOTARY_KEY=x NOTARY_KEY_ID=x NOTARY_ISSUER=x)

run;                                         check "no secrets means ad hoc" 0 '^adhoc$'
run SELF_P12=x SELF_PASSWORD=x;              check "self-signed pair" 0 '^self-signed$'
run SELF_P12=x;                              check "self-signed without a password fails" 1 'SELF_PASSWORD'
run "${dev[@]}" "${notary[@]}";              check "full Developer ID" 0 '^developer-id$'
run "${dev[@]}";                             check "Developer ID without notarization fails" 1 'NOTARY_KEY NOTARY_KEY_ID NOTARY_ISSUER'
run CERT_P12=x SIGN_IDENTITY=x "${notary[@]}"; check "Developer ID without a password fails" 1 'CERT_PASSWORD'
run "${notary[@]}";                          check "notary key alone fails" 1 'CERT_P12 CERT_PASSWORD SIGN_IDENTITY'
run "${dev[@]}" NOTARY_KEY=x;                check "partial notary key fails" 1 'NOTARY_KEY_ID NOTARY_ISSUER'
run "${dev[@]}" "${notary[@]}" SELF_P12=x;   check "Developer ID wins over a self-signed leftover" 0 '^developer-id$'

[ "$fails" -eq 0 ] || { echo "$fails failed"; exit 1; }
