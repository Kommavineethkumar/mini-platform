#!/usr/bin/env bash
# Print public Markdown for the files staged for a tagged release. No checkout needed.
set -euo pipefail

usage='Usage: package-notes.sh vX.Y.Z[-prerelease] [dist-folder]'
die() { echo "$*" >&2; exit 1; }
if [[ ${1:-} == --help || ${1:-} == -h ]]; then echo "$usage"; exit 0; fi
[[ $# -ge 1 && $# -le 2 ]] || die "$usage"
tag=$1
dist=${2:-dist}
version=${tag#v}
repo=${MINI_RELEASE_REPO:-${GITHUB_REPOSITORY:-}}
attest_repo=${MINI_ATTEST_REPO:-}
repo_pattern='^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$'
[[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$ ]] || die "$usage"
[[ $repo =~ $repo_pattern ]] || die 'Set MINI_RELEASE_REPO or GITHUB_REPOSITORY to the download owner/repository.'
[[ -z $attest_repo || $attest_repo =~ $repo_pattern ]] || die 'Expected MINI_ATTEST_REPO in owner/repository form.'
cd -- "$dist" || exit 1
[[ -f SHA256SUMS ]] || die 'Missing SHA256SUMS in the release directory.'
base="https://github.com/$repo/releases/download/$tag"
link() { printf '[%s](%s/%s)' "$1" "$base" "$1"; }

# Use only package names the packagers produce. Other files in staging can be private.
rows=()
package() {
  [[ -f $2 ]] || return 0
  rows+=("| $1 | $(link "$2") | $3 |")
}
for arch in universal arm64 x86_64; do
  package "macOS 13+ ($arch)" "Mini-$version-macos-$arch.dmg" 'Open the disk image and drag Mini Platform.app to Applications.'
  package "macOS 13+ ($arch)" "Mini-$version-macos-$arch.zip" 'Extract Mini Platform.app and move it to Applications.'
done
package 'Windows 10/11 (x64)' "Mini-$version-windows-x64-setup.exe" 'Run the per-user installer.'
package 'Windows 10/11 (x64)' "Mini-$version-windows-x64-portable.zip" 'Extract the archive and open the portable launcher.'

for arch in amd64 arm64; do
  # cargo-deb can use Debian prerelease ordering (~) and append a Debian revision.
  for file in mini_*_"$arch".deb; do
    deb_version=${file#mini_}
    deb_version=${deb_version%_"$arch".deb}
    deb_version=${deb_version/\~/-}
    if [[ $deb_version == "$version" ||
          ( ${deb_version%-*} == "$version" && ${deb_version##*-} =~ ^[0-9]+$ ) ]]; then
      package "Debian / Ubuntu ($arch)" "$file" "Install with \`sudo apt install ./$file\`."
    fi
  done
done
for arch in x64 arm64; do
  package "Linux ($arch)" "Mini-$version-linux-$arch.AppImage" 'Requires WebKitGTK 4.1.'
  package "Linux ($arch)" "Mini-$version-linux-$arch.tar.gz" 'Extract the archive and run the included install.sh.'
done
[[ ${#rows[@]} -gt 0 ]] || die "No Mini packages for $tag in $dist."

cat <<END
# Mini $version

Download the package for your system and verify it before opening it.

| System | Download | Installation |
| --- | --- | --- |
END
printf '%s\n' "${rows[@]}"
if [[ -f install.sh && -f Mini-$version-macos-universal.zip ]]; then
  printf '\n%s\n' 'Upgrading an earlier Mini Platform installation named Mini.app? The command-line installer below updates that copy in place. Dragging Mini Platform.app into Applications creates a second copy.'
fi
printf '\n## Verify your download\n\nSave %s beside the downloaded file.\n' "$(link SHA256SUMS)"
if [[ -f SHA256SUMS.minisig ]]; then
  cat <<END

Download the checksum signature $(link SHA256SUMS.minisig) into the same folder. Get Mini's trusted minisign public key file from the release maintainer through a separate channel. Save it as \`mini.pub\` and verify the manifest before using its hashes.

\`\`\`sh
minisign -Vm SHA256SUMS -p mini.pub
\`\`\`
END
fi
cat <<'END'

In the download folder, replace FILENAME with the exact name of your download. Compare the result with the SHA-256 beside that filename in `SHA256SUMS`. Open the package only if the hashes match and any supplied signature verifies.

| System | Command |
| --- | --- |
| macOS | `shasum -a 256 "FILENAME"` |
| Windows (PowerShell) | `Get-FileHash -Algorithm SHA256 -LiteralPath "FILENAME"` |
| Linux | `sha256sum "FILENAME"` |
END
if [[ -n $attest_repo ]]; then
  printf '\n%s\n' "Verify the build attestation with \`gh attestation verify \"FILENAME\" --repo $attest_repo\`."
fi
if [[ -f mini-$version.cdx.json ]]; then
  printf '\nSoftware bill of materials (CycloneDX): %s\n' "$(link "mini-$version.cdx.json")"
fi
if [[ -f install.sh || -f install.ps1 ]]; then
  printf '\n## Command-line install\n\nDownload the installer and verify its checksum as above before running it.\n'
  if [[ -f install.sh ]]; then
    printf '\n%s\n' "For macOS or Linux, download $(link install.sh) and run \`MINI_REPO=$repo sh ./install.sh --version $version\`."
  fi
  if [[ -f install.ps1 ]]; then
    printf '\n%s\n' "For Windows PowerShell, download $(link install.ps1) and run \`.\\install.ps1 -Repo $repo -Version $version\`."
  fi
fi
