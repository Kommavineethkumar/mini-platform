#!/usr/bin/env bash
# Print the Markdown release notes for a tag: the commits since the previous tag, plus how to install.
#
#   scripts/package-notes.sh v0.2.0 [dist-folder] > RELEASE_NOTES.md
#
# Needs a checkout with history and tags (actions/checkout with fetch-depth: 0). The release workflow calls this.
set -euo pipefail
tag=${1:?usage: package-notes.sh vX.Y.Z [dist-folder]}
dist=${2:-}
version=${tag#v}

prev=$(git describe --tags --abbrev=0 --match 'v*' "${tag}^" 2>/dev/null || true)
if [ -n "$prev" ]; then range="$prev..$tag"; else range=$tag; fi

echo "# Mini $version"
echo
repo=${GITHUB_REPOSITORY:-OWNER/REPO}
echo "## Install"
echo
echo "The one-line installers check the SHA-256 of what they download, install for you only (no administrator rights), and avoid the macOS and Windows warnings that an unsigned browser download triggers. Run them in a terminal."
echo
echo "**macOS or Linux**"
echo
echo '```sh'
echo "curl -fsSL https://github.com/$repo/releases/download/$tag/install.sh | sh"
echo '```'
echo
echo "**Windows 10 or 11 (PowerShell)**"
echo
echo '```powershell'
echo "& ([scriptblock]::Create((irm https://github.com/$repo/releases/download/$tag/install.ps1))) -Version $version"
echo '```'
echo
echo "Prefer to download by hand? These builds are **not notarized by Apple and not signed with a Windows code-signing certificate**, so a browser download shows a warning: on macOS open System Settings > Privacy & Security and choose Open Anyway; on Windows choose More info > Run anyway. [docs/DISTRIBUTION.md](https://github.com/$repo/blob/$tag/docs/DISTRIBUTION.md) has the details."
echo
echo "| System | Download | Notes |"
echo "| --- | --- | --- |"
echo "| macOS 13 or newer | \`Mini-$version-macos-universal.dmg\` or \`.zip\` | Apple silicon and Intel. Open the disk image and drag Mini to Applications. |"
echo "| Windows 10 or 11 (64-bit) | \`Mini-$version-windows-x64-setup.exe\` | Per-user installer, no administrator prompt. \`Mini-$version-windows-x64-portable.zip\` runs from any folder. |"
echo "| Linux (Debian, Ubuntu) | \`mini_${version}-1_amd64.deb\` | \`sudo apt install ./mini_${version}-1_amd64.deb\`. Needs WebKitGTK 4.1. |"
echo "| Linux (other) | \`Mini-$version-linux-x64.tar.gz\` or \`Mini-$version-linux-x64.AppImage\` | The AppImage uses the WebKitGTK 4.1 of your distribution. |"
echo
echo "Check a download with \`sha256sum -c SHA256SUMS --ignore-missing\`. Files are also covered by GitHub build attestations (\`gh attestation verify <file> --repo $repo\`), and \`mini-$version.cdx.json\` is the software bill of materials."
echo
echo "## Changes"
echo
if ! git log --no-merges --pretty='* %s (%h)' "$range" | sed -e 's/^\* \(feat\|fix\|docs\|chore\|refactor\|test\|perf\|build\|ci\)\((.*)\)\{0,1\}: /* /' | head -200; then
  echo "* (no commits found)"
fi
if [ -n "$dist" ] && [ -f "$dist/SHA256SUMS" ]; then
  echo
  echo "<details><summary>SHA-256</summary>"
  echo
  echo '```'
  cat "$dist/SHA256SUMS"
  echo '```'
  echo "</details>"
fi
