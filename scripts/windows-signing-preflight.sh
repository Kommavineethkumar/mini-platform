#!/bin/bash
# Decide how the release workflow signs the Windows build, and stop before the long build if the settings are
# half-configured. Prints the mode on stdout: azure, pfx or unsigned. Exits 1 with a GitHub "::error::" line
# otherwise.
#
# Input, from the environment (empty means "not set"):
#   AZ_SIGN_ENDPOINT AZ_SIGN_ACCOUNT AZ_SIGN_PROFILE          Azure Artifact Signing (repository variables)
#   AZURE_TENANT_ID AZURE_CLIENT_ID AZURE_CLIENT_SECRET       Azure sign-in (secrets)
#   PFX_BASE64 PFX_PASSWORD                                   code-signing certificate (WINDOWS_PFX_*)
#
# Nothing set is fine: the direct beta ships unsigned. A partly set group is a mistake that would otherwise ship
# unsigned files from a release that meant to be signed, so it fails here. Azure wins over a certificate, as in
# scripts/package-windows.ps1.
set -euo pipefail

fail() { echo "::error::$*"; exit 1; }
missing() { # names of the variables in the arguments that are empty
  local out=() n
  for n in "$@"; do [ -n "${!n:-}" ] || out+=("$n"); done
  echo "${out[*]:-}"
}
any_set() { local n; for n in "$@"; do [ -n "${!n:-}" ] && return 0; done; return 1; }

azure=(AZ_SIGN_ENDPOINT AZ_SIGN_ACCOUNT AZ_SIGN_PROFILE AZURE_TENANT_ID AZURE_CLIENT_ID AZURE_CLIENT_SECRET)
pfx=(PFX_BASE64 PFX_PASSWORD)

if any_set "${azure[@]}"; then
  gap=$(missing "${azure[@]}")
  [ -z "$gap" ] || fail "the Azure Artifact Signing settings are incomplete; missing: $gap. Set the variables AZ_SIGN_ENDPOINT, AZ_SIGN_ACCOUNT and AZ_SIGN_PROFILE and the secrets AZURE_TENANT_ID, AZURE_CLIENT_ID and AZURE_CLIENT_SECRET, or none of them (docs/RELEASING.md)."
  echo azure
elif any_set "${pfx[@]}"; then
  gap=$(missing "${pfx[@]}")
  [ -z "$gap" ] || fail "the Windows certificate secrets are incomplete; missing: $gap. Set both WINDOWS_PFX_BASE64 and WINDOWS_PFX_PASSWORD, or neither (docs/RELEASING.md)."
  echo pfx
else
  echo unsigned
fi
