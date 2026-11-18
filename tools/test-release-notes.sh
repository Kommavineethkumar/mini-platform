#!/usr/bin/env bash
# Offline release-note contract test. All packages and Git history are fixtures.
set -euo pipefail
notes=$(cd "$(dirname "$0")/../scripts" && pwd)/package-notes.sh
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
unset MINI_ATTEST_REPO MINI_RELEASE_REPO
export GITHUB_REPOSITORY=internal/private-source
tag=v0.4.0-beta.2
v=${tag#v}
export MINI_RELEASE_REPO=public/mini-downloads
git init -q
git -c user.name=Test -c user.email=test@example.invalid -c commit.gpgsign=false \
  -c core.hooksPath=/dev/null commit --allow-empty -qm 'Private customer incident'
git -c tag.gpgSign=false tag "$tag"
mkdir dist
assets=("Mini-$v-macos-universal.dmg" "Mini-$v-macos-universal.zip"
        "Mini-$v-windows-x64-setup.exe" "Mini-$v-windows-x64-portable.zip"
        "Mini-$v-linux-x64.AppImage" "Mini-$v-linux-x64.tar.gz"
        "mini_0.4.0~beta.2-1_amd64.deb" "mini-$v.cdx.json" install.sh install.ps1)
for asset in "${assets[@]}"; do printf 'fixture %s\n' "$asset" > "dist/$asset"; done
touch dist/internal-build.log dist/Mini-0.3.0-linux-x64.tar.gz dist/mini_0.4.0~beta.1-1_amd64.deb
(cd dist && shasum -a 256 -- * > SHA256SUMS)
printf 'signature fixture\n' > dist/SHA256SUMS.minisig

contains() { grep -Fq -- "$1" body || { echo "Missing: $1" >&2; exit 1; }; }
excludes() { if grep -Fq -- "$1" body; then echo "Unexpected: $1" >&2; exit 1; fi; }
"$notes" "$tag" dist > body
for asset in "${assets[@]}" SHA256SUMS SHA256SUMS.minisig; do
  contains "[$asset](https://github.com/$MINI_RELEASE_REPO/releases/download/$tag/$asset)"
done
for private in "$GITHUB_REPOSITORY" 'Private customer incident' "$(git rev-parse --short HEAD)" \
  internal-build.log '0.3.0' '~beta.1' 'releases/latest' '/blob/' 'gh attestation'; do
  excludes "$private"
done
contains 'separate channel'
contains 'minisign -Vm SHA256SUMS -p mini.pub'
contains 'shasum -a 256 "FILENAME"'
contains 'Get-FileHash -Algorithm SHA256 -LiteralPath "FILENAME"'
contains 'sha256sum "FILENAME"'
contains "sh ./install.sh --version $v"
contains ".\\install.ps1 -Repo $MINI_RELEASE_REPO -Version $v"
MINI_ATTEST_REPO=builders/mini "$notes" "$tag" > body
contains 'gh attestation verify "FILENAME" --repo builders/mini'
excludes "$GITHUB_REPOSITORY"

unset MINI_RELEASE_REPO
mkdir 'stable packages'
touch 'stable packages/Mini-1.0.0-macos-arm64.zip' 'stable packages/SHA256SUMS'
"$notes" v1.0.0 'stable packages' > body
contains "https://github.com/$GITHUB_REPOSITORY/releases/download/v1.0.0/Mini-1.0.0-macos-arm64.zip"
for absent in 'setup.exe' '.dmg' '.deb' '.minisig' 'minisign' 'attestation' 'cdx.json' 'install.ps1' 'install.sh'; do
  excludes "$absent"
done
if "$notes" v2.0.0 'stable packages' > body 2>/dev/null || [[ -s body ]]; then
  echo 'Expected generation to fail without packages for this version' >&2
  exit 1
fi
echo 'Release notes passed for a downstream beta, explicit attestation source, and minimal same-repository release.'
