#!/bin/bash
# Decide how the release workflow signs the macOS build, and stop before the long build if the secrets are
# half-configured. Prints the mode on stdout: developer-id, self-signed or adhoc. Exits 1 with a GitHub
# "::error::" line otherwise.
#
# Input, from the environment (empty means "not set"):
#   CERT_P12 CERT_PASSWORD SIGN_IDENTITY                  Developer ID certificate (MACOS_CERTIFICATE*, MACOS_SIGN_IDENTITY)
#   NOTARY_KEY NOTARY_KEY_ID NOTARY_ISSUER                App Store Connect API key (MACOS_NOTARY_*)
#   SELF_P12 SELF_PASSWORD                                self-signed identity (MACOS_SELFSIGNED_P12_*)
#
# Nothing set is fine: the build is ad hoc signed. A partly set group is a mistake that would otherwise ship an
# unnotarized or ad hoc build from a release that meant to be notarized, so it fails here.
set -euo pipefail

fail() { echo "::error::$*"; exit 1; }
missing() { # names of the variables in the arguments that are empty
  local out=() n
  for n in "$@"; do [ -n "${!n:-}" ] || out+=("$n"); done
  echo "${out[*]:-}"
}
any_set() { local n; for n in "$@"; do [ -n "${!n:-}" ] && return 0; done; return 1; }

developer=(CERT_P12 CERT_PASSWORD SIGN_IDENTITY)
notary=(NOTARY_KEY NOTARY_KEY_ID NOTARY_ISSUER)
selfsigned=(SELF_P12 SELF_PASSWORD)

if any_set "${developer[@]}" "${notary[@]}"; then
  gap=$(missing "${developer[@]}")
  [ -z "$gap" ] || fail "the Developer ID secrets are incomplete; missing: $gap. Set all of MACOS_CERTIFICATE, MACOS_CERTIFICATE_PASSWORD and MACOS_SIGN_IDENTITY, or none of them (docs/RELEASING.md)."
  gap=$(missing "${notary[@]}")
  [ -z "$gap" ] || fail "a Developer ID build must be notarized, and the notarization secrets are incomplete; missing: $gap. Set MACOS_NOTARY_KEY, MACOS_NOTARY_KEY_ID and MACOS_NOTARY_ISSUER (docs/RELEASING.md)."
  echo developer-id
elif any_set "${selfsigned[@]}"; then
  gap=$(missing "${selfsigned[@]}")
  [ -z "$gap" ] || fail "the self-signed identity secrets are incomplete; missing: $gap. Set both MACOS_SELFSIGNED_P12_BASE64 and MACOS_SELFSIGNED_P12_PASSWORD, or neither."
  echo self-signed
else
  echo adhoc
fi
