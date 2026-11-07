#!/usr/bin/env bash
# Fill in the package-manager templates (Homebrew formula, Scoop manifest, winget manifests) for one release.
#
#   packaging/render.sh --repo OWNER/REPO --version 0.2.0 --sums dist/SHA256SUMS [--publisher NAME] [--out DIR]
#
# --sums    the SHA256SUMS file of that release (download it from the release page, or use dist/SHA256SUMS)
# --out     where to write (default packaging/out, git-ignored); the layout is the one each repository expects:
#             out/homebrew/Formula/mini.rb                       -> your tap repository  OWNER/homebrew-mini
#             out/scoop/bucket/mini.json                         -> your bucket repository OWNER/scoop-mini
#             out/winget/manifests/<l>/<Publisher>/Mini/<ver>/   -> a pull request to microsoft/winget-pkgs
# --publisher  the winget PackageIdentifier prefix, default the repository owner (one word, letters and digits)
# See the README.md in each folder for how to publish the result.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)

repo='' version='' sums='' out=$here/out publisher=''
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) repo=${2:?--repo needs OWNER/REPO}; shift 2 ;;
    --version) version=${2:?--version needs a value}; shift 2 ;;
    --sums) sums=${2:?--sums needs a file}; shift 2 ;;
    --out) out=${2:?--out needs a folder}; shift 2 ;;
    --publisher) publisher=${2:?--publisher needs a name}; shift 2 ;;
    -h|--help) sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "error: unknown option $1 (try --help)" >&2; exit 2 ;;
  esac
done
version=${version#v}
case $repo in */*) ;; *) echo "error: --repo OWNER/REPO is required" >&2; exit 2 ;; esac
[ -n "$version" ] || { echo "error: --version is required" >&2; exit 2; }
[ -f "$sums" ] || { echo "error: --sums needs the SHA256SUMS file of the release" >&2; exit 2; }
owner=${repo%%/*}
[ -n "$publisher" ] || publisher=$owner
case $publisher in *[!A-Za-z0-9]*|'') echo "error: --publisher must be letters and digits only (winget PackageIdentifier part), got '$publisher'" >&2; exit 2 ;; esac

hash_of() { # file name -> sha256 (lowercase), or fail
  local h
  h=$(awk -v n="$1" '{ f=$2; sub(/^\*/, "", f); if (f == n) { print tolower($1); exit } }' "$sums")
  [ -n "$h" ] || { echo "error: $1 is not in $sums" >&2; exit 1; }
  printf '%s' "$h"
}
sha_macos=$(hash_of "Mini-$version-macos-universal.zip")
sha_linux=$(hash_of "Mini-$version-linux-x64.tar.gz")
sha_winzip=$(hash_of "Mini-$version-windows-x64-portable.zip")
sha_winsetup=$(hash_of "Mini-$version-windows-x64-setup.exe")
upper() { printf '%s' "$1" | tr '[:lower:]' '[:upper:]'; }
date_iso=$(date -u +%Y-%m-%d)

fill() { # template output
  mkdir -p "$(dirname "$2")"
  sed -e "s|@REPO@|$repo|g" -e "s|@OWNER@|$owner|g" -e "s|@VERSION@|$version|g" -e "s|@PUBLISHER@|$publisher|g" \
      -e "s|@SHA_MACOS_ZIP@|$sha_macos|g" -e "s|@SHA_LINUX_X64@|$sha_linux|g" -e "s|@SHA_WIN_ZIP@|$sha_winzip|g" \
      -e "s|@SHA_WIN_SETUP_UPPER@|$(upper "$sha_winsetup")|g" -e "s|@DATE@|$date_iso|g" "$1" > "$2"
  if grep -q '@[A-Z_]*@' "$2"; then echo "error: $2 still has a placeholder" >&2; exit 1; fi
}

lower=$(printf '%s' "${publisher%"${publisher#?}"}" | tr '[:upper:]' '[:lower:]')
mkdir -p "$out"
[ -e "$out/.gitignore" ] || printf '*\n' > "$out/.gitignore"   # generated files are not for the repository
fill "$here/homebrew/mini.rb" "$out/homebrew/Formula/mini.rb"
fill "$here/scoop/mini.json" "$out/scoop/bucket/mini.json"
wdir=$out/winget/manifests/$lower/$publisher/Mini/$version
fill "$here/winget/Mini.Mini.yaml" "$wdir/$publisher.Mini.yaml"
fill "$here/winget/Mini.Mini.locale.en-US.yaml" "$wdir/$publisher.Mini.locale.en-US.yaml"
fill "$here/winget/Mini.Mini.installer.yaml" "$wdir/$publisher.Mini.installer.yaml"

echo "Wrote:"
(cd "$out" && find . -type f | sort | sed 's|^\./|  |')
echo "in $out. Next steps: packaging/homebrew/README.md, packaging/scoop/README.md, packaging/winget/README.md"
