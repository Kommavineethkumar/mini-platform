#!/usr/bin/env bash
# Make the self-signed code-signing identity that gives every Mini release for macOS the SAME identity.
#
#   tools/make-signing-identity.sh                       writes ./mini-signing/Mini-signing.p12 and prints the password
#   tools/make-signing-identity.sh --upload OWNER/REPO   also stores the two GitHub Actions secrets with `gh`
#
# Why: macOS remembers a granted permission (microphone, camera, screen recording, accessibility) against the app's
# "designated requirement". An ad-hoc signature has none that survives a rebuild (it is pinned to the exact code), so
# after every update macOS asks again, or silently keeps an old grant that no longer works. A certificate gives the
# app a requirement of the form  identifier "dev.mini.Mini" and certificate leaf = H"<hash of the certificate>"
# which stays the same as long as you sign every release with the same certificate. That is all this buys:
#
#   * It does NOT make Gatekeeper trust Mini. Nobody but you trusts a self-signed certificate. People still install
#     with scripts/install.sh (which Gatekeeper never sees) or use System Settings > Privacy & Security > Open Anyway.
#   * It is NOT notarization and not an Apple "Developer ID". Do not describe it as either.
#
# Run it ONCE, on any computer with openssl (a Mac is fine; so is Linux). Then:
#   1. keep the .p12 file somewhere safe (a password manager's attachment). If you lose it you can make a new one,
#      but every user then answers each permission prompt one more time, once.
#   2. give the two values to GitHub (this script prints the commands, or use --upload):
#        MACOS_SELFSIGNED_P12_BASE64     the .p12, base64 encoded
#        MACOS_SELFSIGNED_P12_PASSWORD   the password this script printed
#      The release workflow uses them when they exist and otherwise falls back to an ad-hoc signature.
#   3. never commit the .p12 (the output folder has its own .gitignore).
#
# Options
#   --name TEXT       common name of the certificate (default "Mini Release Signing")
#   --days N          validity in days (default 7300: twenty years; signing stops working when it expires)
#   --out DIR         output folder (default ./mini-signing)
#   --password TEXT   use this password instead of a generated one (it ends up in your shell history; prefer not to)
#   --upload REPO     run `gh secret set` for the two secrets in OWNER/REPO (needs the gh CLI, logged in)
set -euo pipefail

name='Mini Release Signing' days=7300 out=./mini-signing password='' upload=''
while [ $# -gt 0 ]; do
  case "$1" in
    --name) name=${2:?--name needs a value}; shift 2 ;;
    --days) days=${2:?--days needs a value}; shift 2 ;;
    --out) out=${2:?--out needs a folder}; shift 2 ;;
    --password) password=${2:?--password needs a value}; shift 2 ;;
    --upload) upload=${2:?--upload needs OWNER/REPO}; shift 2 ;;
    -h|--help) sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "error: unknown option $1 (try --help)" >&2; exit 2 ;;
  esac
done
case "$days" in ''|*[!0-9]*) echo "error: --days must be a number" >&2; exit 2 ;; esac
case "$name" in *[\"\\/=,+\<\>\;]*|'') echo "error: --name must not contain \" \\ / = , + < > ;" >&2; exit 2 ;; esac

# On a Mac use Apple's own openssl first: the .p12 files it writes are the ones `security import` reads without fuss.
openssl=openssl
if [ "$(uname -s)" = Darwin ] && [ -x /usr/bin/openssl ]; then openssl=/usr/bin/openssl; fi
command -v "$openssl" >/dev/null 2>&1 || { echo "error: openssl is not installed" >&2; exit 1; }
# OpenSSL 3 writes .p12 files with a newer cipher by default that macOS's `security import` rejects ("MAC verification
# failed"). Ask for the older, universally readable one. LibreSSL (macOS) already does that.
p12_flags=()
case "$("$openssl" version)" in
  "OpenSSL 3"*|"OpenSSL 4"*) p12_flags=(-keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1) ;;
esac

if [ -z "$password" ]; then
  # 24 characters from a safe alphabet (no quotes or shell-special characters, so it can be pasted anywhere).
  password=$("$openssl" rand -base64 48 | tr -dc 'A-Za-z0-9' | cut -c1-24)
  [ "${#password}" -eq 24 ] || { echo "error: could not generate a password" >&2; exit 1; }
fi

mkdir -p "$out"
out=$(cd "$out" && pwd)
p12=$out/Mini-signing.p12
if [ -e "$p12" ]; then
  echo "error: $p12 already exists. Move it away first: making a second identity would change the one your users have granted permissions to." >&2
  exit 1
fi
printf '*\n' > "$out/.gitignore"

work=$(mktemp -d "${TMPDIR:-/tmp}/mini-identity.XXXXXX")
trap 'rm -rf "$work"' EXIT
umask 077
cat > "$work/openssl.cnf" <<EOF
[req]
distinguished_name = dn
prompt = no
x509_extensions = ext
[dn]
CN = $name
O = Mini
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
subjectKeyIdentifier = hash
EOF

"$openssl" req -x509 -newkey rsa:2048 -nodes -sha256 -days "$days" -config "$work/openssl.cnf" \
  -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
# "${p12_flags[@]+...}": an empty array is an unbound variable in old bash 3.2 (macOS /bin/bash) under `set -u`.
# The password goes in through the environment so that it does not show up in the process list.
export MINI_P12_PASSWORD=$password
"$openssl" pkcs12 -export ${p12_flags[@]+"${p12_flags[@]}"} -inkey "$work/key.pem" -in "$work/cert.pem" \
  -name "$name" -passout env:MINI_P12_PASSWORD -out "$p12"
chmod 600 "$p12"
cp "$work/cert.pem" "$out/Mini-signing-certificate.pem"   # public part only: handy for checking, safe to share

# Round trip: the file must open with the password.
"$openssl" pkcs12 -in "$p12" -passin env:MINI_P12_PASSWORD -nokeys -clcerts 2>/dev/null | grep -q 'BEGIN CERTIFICATE' \
  || { echo "error: the .p12 does not open with its password; something is wrong with this openssl" >&2; exit 1; }

fp_sha1=$("$openssl" x509 -in "$work/cert.pem" -noout -fingerprint -sha1 | sed 's/.*=//; s/://g')
fp_sha256=$("$openssl" x509 -in "$work/cert.pem" -noout -fingerprint -sha256 | sed 's/.*=//')
expires=$("$openssl" x509 -in "$work/cert.pem" -noout -enddate | sed 's/notAfter=//')

if [ -n "$upload" ]; then
  command -v gh >/dev/null 2>&1 || { echo "error: --upload needs the gh CLI (https://cli.github.com)" >&2; exit 1; }
  base64 < "$p12" | tr -d '\n' | gh secret set MACOS_SELFSIGNED_P12_BASE64 --repo "$upload"
  printf '%s' "$password" | gh secret set MACOS_SELFSIGNED_P12_PASSWORD --repo "$upload"
  uploaded=1
else
  uploaded=
fi

cat <<EOF

Made the identity "$name".

  file          $p12   (private key inside: keep it safe, never commit it)
  certificate   $out/Mini-signing-certificate.pem   (public)
  SHA-1         $fp_sha1
  SHA-256       $fp_sha256
  expires       $expires
  password      $password      (shown once; store it with the file)

EOF
if [ -n "$uploaded" ]; then
  echo "Stored MACOS_SELFSIGNED_P12_BASE64 and MACOS_SELFSIGNED_P12_PASSWORD in $upload."
else
  cat <<EOF
Give GitHub the two secrets (Settings > Secrets and variables > Actions), either in the web page or with the gh CLI:

  base64 < "$p12" | tr -d '\n' | gh secret set MACOS_SELFSIGNED_P12_BASE64 --repo OWNER/REPO
  printf '%s' '$password' | gh secret set MACOS_SELFSIGNED_P12_PASSWORD --repo OWNER/REPO
EOF
fi
cat <<EOF

The next tagged release is then signed with this identity. To confirm on a Mac after downloading it:

  codesign -d -r- /Applications/Mini.app      # should print: designated => identifier "dev.mini.Mini" and certificate leaf = H"$(printf '%s' "$fp_sha1" | tr 'A-F' 'a-f')"
  # (the hash shown is the SHA-1 of the certificate; the same line in two different releases proves the identity is stable)

This does not make Gatekeeper trust the app and it is not notarization; see docs/DISTRIBUTION.md.
EOF
