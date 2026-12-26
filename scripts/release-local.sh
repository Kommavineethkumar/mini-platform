#!/usr/bin/env bash
# Release Mini from local machines: build, assemble, sign, draft and publish.
# The same steps as .github/workflows/release.yml, for a release that is built without hosted runners.
# Run scripts/release-local.sh --help, and see "Release with scripts/release-local.sh" in docs/RELEASING.md.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
SELF=scripts/release-local.sh

usage() {
  cat <<'EOF'
Usage: scripts/release-local.sh COMMAND [options]

Commands (in the order a release uses them):
  check            Preflight: tools, version, tag, keys and GitHub access. Changes nothing.
  build-mac        Build, self-sign and package the universal macOS app (needs a Mac).
  build-linux      Add the .deb, tarball and AppImage from --linux-dir (built with scripts/package-linux.sh on Linux).
  build-windows    Add the setup .exe and portable zip from --windows-dir (built with scripts/package-windows.ps1).
  assemble         Installers, notices, SBOM, checksums, minisign signature and release notes, then verify them.
  draft            Upload dist/ as a DRAFT pre-release in the downloads repository. Nothing becomes public.
  publish          Push source/v<version>, publish the draft, then check the public download. Asks first.
  all              check, the three builds, assemble and draft. Never publishes. Linux and Windows need their --*-dir.

Options:
  --version X        Version to release (default: the workspace version at the commit). The tag is v<version>.
  --commit REF       Source revision (default HEAD). Built from `git archive`, so local edits are never included.
  --work DIR         Working folder (default: ~/.mini-release/<version>).
  --build-number N   macOS CFBundleVersion (default: the number of releases in the downloads repository + 1).
  --mac-dir DIR      Use finished macOS files from DIR instead of building them.
  --linux-dir DIR    Use finished Linux files from DIR instead of building them.
  --windows-dir DIR  Use finished Windows files from DIR instead of building them.
  --skip LIST        With "all": comma list of mac, linux, windows to leave out (their files must already be in dist/).
  --title TEXT       Release title (default: from the version, for example "Mini 0.1.1 beta 2").
  --keep-target      Keep the cargo target folder after the macOS build (it is deleted by default to save disk).
  --dry-run          For draft and publish: print the commands that change GitHub or push a tag, and do not run them.
  --yes              Do not ask before "publish".
  -h, --help         This text.

Settings (environment):
  MINI_RELEASE_REPO   owner/name of the downloads repository (default: the repository variable of that name).
  MINISIGN_PUBKEY     minisign public key line (default: the last line of $MINI_KEYS_DIR/mini.pub;
                      it must match the repository variable of that name).
  MINI_KEYS_DIR       Folder with mini.key, mini.pub and macos/{Mini-signing.p12,password}
                      (default: ~/.local/share/mini-release-keys; tools/make-signing-identity.sh makes the macOS one).
  MINI_RELEASE_WORK   Parent of the default working folder (default: ~/.mini-release).
EOF
}

say() { printf '==> %s\n' "$*" >&2; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

# Run a command that changes something outside the working folder, or only print it with --dry-run.
mutate() {
  if [[ $DRY_RUN == 1 ]]; then
    printf '[dry-run]'; printf ' %q' "$@"; printf '\n'
  else
    "$@"
  fi
}

# --- arguments ---------------------------------------------------------------------------------
[[ $# -gt 0 ]] || { usage; exit 2; }
CMD=$1; shift
case $CMD in -h | --help | help) usage; exit 0 ;; esac

VERSION='' COMMIT=HEAD WORK='' BUILD_NUMBER='' MAC_DIR='' LINUX_DIR='' WINDOWS_DIR='' SKIP='' TITLE=''
KEEP_TARGET=0 DRY_RUN=0 YES=0
while [[ $# -gt 0 ]]; do
  opt=$1
  case $opt in
    --keep-target) KEEP_TARGET=1; shift; continue ;;
    --dry-run) DRY_RUN=1; shift; continue ;;
    --yes) YES=1; shift; continue ;;
    -h | --help) usage; exit 0 ;;
    --version | --commit | --work | --build-number | --mac-dir | --linux-dir | --windows-dir | --skip | --title)
      [[ $# -ge 2 ]] || die "$opt needs a value"
      case $opt in
        --version) VERSION=${2#v} ;;
        --commit) COMMIT=$2 ;;
        --work) WORK=$2 ;;
        --build-number) BUILD_NUMBER=$2 ;;
        --mac-dir) MAC_DIR=$2 ;;
        --linux-dir) LINUX_DIR=$2 ;;
        --windows-dir) WINDOWS_DIR=$2 ;;
        --skip) SKIP=$2 ;;
        --title) TITLE=$2 ;;
      esac
      shift 2 ;;
    *) die "unknown option $opt (see --help)" ;;
  esac
done
for part in ${SKIP//,/ }; do
  case $part in mac | linux | windows) ;; *) die "--skip: unknown platform '$part' (mac, linux or windows)" ;; esac
done
[[ -z $BUILD_NUMBER || $BUILD_NUMBER =~ ^[0-9]+$ ]] || die "--build-number must be a whole number"

# --- configuration -----------------------------------------------------------------------------
export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
KEYS=${MINI_KEYS_DIR:-$HOME/.local/share/mini-release-keys}
SEMVER='^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'
REPO_PATTERN='^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$'

workspace_version() {
  git -C "$ROOT" show "$COMMIT_SHA:Cargo.toml" |
    awk '/^\[workspace\.package\]/ { f = 1; next } /^\[/ { f = 0 }
         f && /^version[ ]*=/ { sub(/^version[ ]*=[ ]*"/, ""); sub(/".*$/, ""); print; exit }'
}

init() {
  command -v git >/dev/null 2>&1 || die "git is not installed"
  command -v gh >/dev/null 2>&1 || die "gh is not installed (brew install gh)"
  COMMIT_SHA=$(git -C "$ROOT" rev-parse --verify "$COMMIT^{commit}" 2>/dev/null) || die "unknown commit $COMMIT"
  local at_commit
  at_commit=$(workspace_version)
  [[ -n $at_commit ]] || die "no [workspace.package] version in Cargo.toml at ${COMMIT_SHA:0:8}"
  VERSION=${VERSION:-$at_commit}
  [[ $VERSION =~ $SEMVER ]] || die "version '$VERSION' is not SemVer (for example 0.2.0 or 0.2.0-rc.1)"
  [[ $VERSION == "$at_commit" ]] ||
    die "Cargo.toml at ${COMMIT_SHA:0:8} says $at_commit, not $VERSION. Bump the version and Cargo.lock, commit, and use that commit."
  TAG=v$VERSION
  WORK=${WORK:-${MINI_RELEASE_WORK:-$HOME/.mini-release}/$VERSION}
  SRC=$WORK/src DIST=$WORK/dist NOTES=$WORK/RELEASE_NOTES.md
  mkdir -p "$WORK" "$DIST"

  SOURCE_REPO=$(git -C "$ROOT" remote get-url origin 2>/dev/null | sed -E 's#^(git@github\.com:|https://github\.com/)##; s#\.git$##') || true
  [[ $SOURCE_REPO =~ $REPO_PATTERN ]] || die "cannot read the GitHub owner/name from the origin remote"
  DOWNLOAD_REPO=${MINI_RELEASE_REPO:-$(gh variable get MINI_RELEASE_REPO -R "$SOURCE_REPO" 2>/dev/null || true)}
  [[ $DOWNLOAD_REPO =~ $REPO_PATTERN ]] || die "set MINI_RELEASE_REPO to the downloads owner/name"

  local file_key='' var_key=''
  [[ -f $KEYS/mini.pub ]] && file_key=$(tail -n 1 "$KEYS/mini.pub")
  var_key=$(gh variable get MINISIGN_PUBKEY -R "$SOURCE_REPO" 2>/dev/null || true)
  PUBKEY=${MINISIGN_PUBKEY:-${file_key:-$var_key}}
  [[ $PUBKEY =~ ^[A-Za-z0-9+/]+={0,2}$ ]] || die "no minisign public key (put it in $KEYS/mini.pub or set MINISIGN_PUBKEY)"
  if [[ -n $var_key && $var_key != "$PUBKEY" ]]; then
    die "the public key in use differs from the MINISIGN_PUBKEY variable of $SOURCE_REPO; fix one of them before signing"
  fi
  export VITE_MINI_RELEASE_REPO=$DOWNLOAD_REPO MINI_RELEASE_REPO=$DOWNLOAD_REPO
  export MINI_MINISIGN_PUBKEY=$PUBKEY
}

pre_release() { [[ $VERSION == *-* ]]; }
skipped() { case ",$SKIP," in *",$1,"*) return 0 ;; *) return 1 ;; esac; }

release_title() {
  if [[ -n $TITLE ]]; then printf '%s' "$TITLE"; return; fi
  local base=${VERSION%%-*} pre=''
  [[ $VERSION == *-* ]] && pre=${VERSION#*-}
  printf 'Mini %s%s' "$base" "${pre:+ ${pre//./ }}"
}

# The file names each platform contributes to dist/ (one pattern per line).
patterns_for() {
  case $1 in
    mac) printf '%s\n' "Mini-$VERSION-macos-universal.dmg" "Mini-$VERSION-macos-universal.zip" ;;
    linux) printf '%s\n' 'mini_*_amd64.deb' "Mini-$VERSION-linux-x64.tar.gz" "Mini-$VERSION-linux-x64.AppImage" ;;
    windows) printf '%s\n' "Mini-$VERSION-windows-x64-setup.exe" "Mini-$VERSION-windows-x64-portable.zip" ;;
  esac
}

# --- source ------------------------------------------------------------------------------------
# The exact commit, without local edits or untracked files.
prepare() {
  if [[ -f $WORK/COMMIT && $(cat "$WORK/COMMIT") == "$COMMIT_SHA" && -f $SRC/Cargo.toml ]]; then return; fi
  say "Exporting ${COMMIT_SHA:0:8} to $SRC"
  rm -rf "$SRC"; mkdir -p "$SRC"
  git -C "$ROOT" archive "$COMMIT_SHA" | tar -x -C "$SRC"
  printf '%s\n' "$COMMIT_SHA" >"$WORK/COMMIT"
}

# --- check -------------------------------------------------------------------------------------
do_check() {
  local t bad=0 tools='git gh node pnpm cargo rustup minisign syft shasum python3'
  if [[ $(uname) == Darwin ]]; then tools="$tools security codesign lipo hdiutil"; fi
  for t in $tools; do
    command -v "$t" >/dev/null 2>&1 || { warn "missing tool: $t"; bad=1; }
  done
  [[ $bad == 0 ]] || die "install the missing tools"
  gh auth status >/dev/null 2>&1 || die "gh is not logged in (gh auth login)"
  [[ -f $KEYS/mini.key ]] || die "no minisign secret key at $KEYS/mini.key"
  say "Version $VERSION (tag $TAG), commit ${COMMIT_SHA:0:8}, downloads in $DOWNLOAD_REPO"

  local tags
  tags=$(gh api --paginate "repos/$DOWNLOAD_REPO/releases?per_page=100" --jq '.[].tag_name') || die "cannot list the releases of $DOWNLOAD_REPO"
  if grep -Fxq -- "$TAG" <<<"$tags"; then die "$DOWNLOAD_REPO already has a release (or draft) for $TAG"; fi
  if gh api "repos/$DOWNLOAD_REPO/git/ref/tags/$TAG" >/dev/null 2>&1; then die "$DOWNLOAD_REPO already has the tag $TAG"; fi
  if git -C "$ROOT" ls-remote --exit-code --tags origin "refs/tags/source/$TAG" >/dev/null 2>&1; then
    die "origin already has the tag source/$TAG"
  fi
  if [[ -z $(git -C "$ROOT" branch -r --contains "$COMMIT_SHA" 2>/dev/null) ]]; then
    warn "${COMMIT_SHA:0:8} is not on any remote branch. Push it before 'publish', which pushes source/$TAG."
  fi

  prepare
  say "Checking that the third-party notices match the lockfiles"
  (cd "$SRC" && node tools/third-party-notices.mjs --check) ||
    die "run node tools/third-party-notices.mjs, commit the result, and use that commit"
  say "Checking how old the pinned Chromium is"
  (cd "$SRC" && node tools/chromium-pack.mjs check) ||
    die "run pnpm chromium:update (docs/dev/chromium-update.md), commit the result, and use that commit"
  say "Preflight passed"
}

# --- builds ------------------------------------------------------------------------------------
# Copy exactly one file per pattern of a platform from a folder of finished builds into dist/.
import_files() {
  local from=$1 group=$2 pat found n
  [[ -d $from ]] || die "$from is not a folder"
  while IFS= read -r pat; do
    found=$(find "$from" -maxdepth 2 -type f -name "$pat")
    n=$(printf '%s' "$found" | grep -c . || true)
    [[ $n -eq 1 ]] || die "expected exactly one $pat in $from (found $n)"
    cp "$found" "$DIST/"
    say "Added $(basename "$found")"
  done < <(patterns_for "$group")
}

default_build_number() {
  local n
  n=$(gh api --paginate "repos/$DOWNLOAD_REPO/releases?per_page=100" --jq '.[].tag_name' | wc -l | tr -d ' ')
  echo $((n + 1))
}

do_build_mac() {
  if [[ -n $MAC_DIR ]]; then import_files "$MAC_DIR" mac; return; fi
  [[ $(uname) == Darwin ]] || die "build-mac needs a Mac (or pass --mac-dir)"
  [[ -f $KEYS/macos/Mini-signing.p12 && -f $KEYS/macos/password ]] ||
    die "no signing identity in $KEYS/macos (tools/make-signing-identity.sh makes one)"
  prepare
  local out=$WORK/out/mac target=$WORK/mac-target
  : "${BUILD_NUMBER:=$(default_build_number)}"
  rm -rf "$out"; mkdir -p "$out"
  say "Building the universal macOS app (build number $BUILD_NUMBER)"
  # errexit is switched off around the subshell and on again inside it: "( ... ) || x" would ignore it there.
  local status=0
  set +e
  (
    set -e
    # A temporary keychain, so that the login keychain is never changed and nothing is left behind.
    kc=$WORK/mini-build.keychain-db kp=$(uuidgen)
    original=()
    while IFS= read -r line; do line=${line#*\"}; original+=("${line%\"*}"); done < <(security list-keychains -d user)
    # shellcheck disable=SC2329 # called by the EXIT trap
    cleanup() {
      if [[ ${#original[@]} -gt 0 ]]; then security list-keychains -d user -s "${original[@]}"; fi
      security delete-keychain "$kc" 2>/dev/null || true
    }
    security delete-keychain "$kc" 2>/dev/null || true
    security create-keychain -p "$kp" "$kc"
    trap cleanup EXIT
    security set-keychain-settings -lut 21600 "$kc"
    security unlock-keychain -p "$kp" "$kc"
    security import "$KEYS/macos/Mini-signing.p12" -P "$(cat "$KEYS/macos/password")" -A -t cert -f pkcs12 -k "$kc" >/dev/null
    security set-key-partition-list -S apple-tool:,apple: -s -k "$kp" "$kc" >/dev/null
    security list-keychains -d user -s "$kc" "${original[@]}"
    identity=$(security find-identity -p codesigning "$kc" | awk '/[0-9A-F]{40}/ { print $2; exit }')
    [[ -n $identity ]] || { echo "error: no signing identity in the p12 file" >&2; exit 1; }
    export MINI_SIGN_IDENTITY=$identity MINI_SIGN_KIND=self-signed MINI_SIGN_KEYCHAIN=$kc
    export CARGO_INCREMENTAL=0 CARGO_TARGET_DIR=$target MINI_BUILD_NUMBER=$BUILD_NUMBER
    cd "$SRC"
    pnpm install --frozen-lockfile
    scripts/package-macos.sh --arch universal --out "$out"
  )
  status=$?
  set -e
  if [[ $KEEP_TARGET == 0 ]]; then say "Removing $target"; rm -rf "$target"; fi
  [[ $status == 0 ]] || die "the macOS build failed (exit $status)"
  import_files "$out" mac
}

# Linux and Windows are built on those systems (a VM, a PC or CI) from the exported source: this script takes the
# finished files. Build from "$WORK/src" with VITE_MINI_RELEASE_REPO set to the downloads repository.
do_build_vm() {
  local os=$1 dir=$2
  [[ -n $dir ]] || die "pass --$os-dir with the finished $os files, built from $SRC (run '$SELF check' to export it)"
  import_files "$dir" "$os"
}

# --- assemble ----------------------------------------------------------------------------------
check_payload() {
  local group pat n
  for group in mac linux windows; do
    while IFS= read -r pat; do
      n=$(find "$DIST" -maxdepth 1 -type f -name "$pat" | wc -l | tr -d ' ')
      [[ $n -eq 1 ]] || die "dist/ needs exactly one $pat (it has $n): run the $group build, or pass --${group}-dir"
    done < <(patterns_for "$group")
  done
}

# Compress-Archive in Windows PowerShell 5.1 writes backslashes in the entry names. Other unzip tools and
# the installers expect forward slashes, so an archive like that is rewritten with the same contents.
normalize_zip() {
  python3 - "$1" <<'PY'
import os, sys, zipfile

path = sys.argv[1]
src = zipfile.ZipFile(path)
if not any("\\" in i.filename for i in src.infolist()):
    sys.exit(0)
tmp = path + ".tmp"
with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as out:
    for i in src.infolist():
        info = zipfile.ZipInfo(i.filename.replace("\\", "/"), i.date_time)
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = i.external_attr
        info.create_system = i.create_system
        out.writestr(info, src.read(i.filename))
os.replace(tmp, path)
print("repacked " + os.path.basename(path) + " with forward-slash entry names", file=sys.stderr)
PY
}

verify_dist() {
  [[ -f $DIST/SHA256SUMS && -f $DIST/SHA256SUMS.minisig ]] || die "dist/ has no signed SHA256SUMS"
  (cd "$DIST" && shasum -a 256 -c SHA256SUMS >/dev/null 2>&1) || die "a file in dist/ does not match SHA256SUMS"
  local listed present
  listed=$(wc -l <"$DIST/SHA256SUMS" | tr -d ' ')
  present=$(find "$DIST" -maxdepth 1 -type f ! -name 'SHA256SUMS*' | wc -l | tr -d ' ')
  [[ $listed -eq $present ]] || die "SHA256SUMS lists $listed files but dist/ has $present"
  minisign -V -q -P "$PUBKEY" -m "$DIST/SHA256SUMS" -x "$DIST/SHA256SUMS.minisig" ||
    die "the signature on SHA256SUMS does not verify with the public key"
}

# The installer for this Mac, as a user runs it, into a throwaway home and with the signature required.
smoke_install_mac() {
  if [[ $(uname) != Darwin ]]; then warn "skipping the install test (not a Mac)"; return; fi
  local home apps status=0
  home=$(mktemp -d "${TMPDIR:-/tmp}/mini-install.XXXXXX"); apps=$home/Applications; mkdir -p "$apps"
  say "Testing install.sh from dist/ (signature required)"
  set +e
  (
    set -e
    export HOME=$home MINI_RELEASE_BASE=$DIST MINI_REQUIRE_SIGNATURE=1
    sh "$DIST/install.sh" --dir "$apps" >/dev/null
    reported=$("$apps/Mini Platform.app/Contents/MacOS/mini" --version)
    [[ $reported == "mini $VERSION" ]] || { echo "error: the installed app says '$reported', expected 'mini $VERSION'" >&2; exit 1; }
    sh "$DIST/install.sh" --dir "$apps" >/dev/null
    sh "$DIST/install.sh" --uninstall --dir "$apps" >/dev/null
    [[ ! -e "$apps/Mini Platform.app" ]] || { echo "error: the uninstall left the app behind" >&2; exit 1; }
  )
  status=$?
  set -e
  rm -rf "$home"
  [[ $status == 0 ]] || die "install.sh failed against dist/ (exit $status)"
}

do_assemble() {
  prepare
  check_payload
  normalize_zip "$DIST/Mini-$VERSION-windows-x64-portable.zip"

  say "Dependency SBOM"
  local tmp f
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/mini-sbom.XXXXXX")
  tar -czf "$tmp/mini-lockfiles.tar.gz" -C "$SRC" Cargo.lock pnpm-lock.yaml
  syft scan "file:$tmp/mini-lockfiles.tar.gz" --source-name Mini --source-version "$VERSION" \
    --override-default-catalogers javascript-lock-cataloger,rust-cargo-lock-cataloger \
    -o "cyclonedx-json=$DIST/mini-$VERSION.cdx.json" >/dev/null
  rm -rf "$tmp"

  say "Installers (downloads in $DOWNLOAD_REPO)"
  for f in install.sh install.ps1; do
    sed -e "s|@MINI_REPO@|$DOWNLOAD_REPO|g" -e "s|@MINI_MINISIGN_PUBKEY@|$PUBKEY|g" "$SRC/scripts/$f" >"$DIST/$f"
    if grep -qF '@MINI_REPO@' "$DIST/$f"; then die "$f still has the repository placeholder"; fi
  done
  sh -n "$DIST/install.sh"
  chmod 755 "$DIST/install.sh"

  cp "$SRC/THIRD_PARTY_NOTICES.md" "$SRC/third-party-licenses.json" "$SRC/LICENSE" "$SRC/NOTICE" "$DIST/"

  say "Checksums and signature"
  rm -f "$DIST/SHA256SUMS" "$DIST/SHA256SUMS.minisig"
  find "$DIST" -name .DS_Store -delete
  (cd "$DIST" && export LC_ALL=C && shasum -a 256 -- * >"$WORK/SHA256SUMS.tmp")
  mv "$WORK/SHA256SUMS.tmp" "$DIST/SHA256SUMS"
  minisign -S -s "$KEYS/mini.key" -m "$DIST/SHA256SUMS" -x "$DIST/SHA256SUMS.minisig" -t "Mini $TAG" >/dev/null
  verify_dist

  say "Release notes"
  (cd "$SRC" && MINI_ATTEST_REPO='' scripts/package-notes.sh "$TAG" "$DIST") >"$NOTES"

  smoke_install_mac
  say "Assembled and verified: $DIST ($(find "$DIST" -maxdepth 1 -type f | wc -l | tr -d ' ') files). Notes: $NOTES"
  say "This script does not install the Linux or Windows packages. Test them on those systems before you publish."
}

# --- draft and publish -------------------------------------------------------------------------
do_draft() {
  [[ -f $NOTES ]] || die "no release notes: run assemble first"
  check_payload
  verify_dist
  local branch flags=()
  branch=$(gh api "repos/$DOWNLOAD_REPO" --jq .default_branch)
  [[ -n $branch ]] || die "$DOWNLOAD_REPO has no default branch"
  flags+=(--target "$branch")
  if pre_release; then flags+=(--prerelease); fi
  if gh release view "$TAG" -R "$DOWNLOAD_REPO" >/dev/null 2>&1; then die "$DOWNLOAD_REPO already has a release for $TAG"; fi
  say "Creating the draft $TAG in $DOWNLOAD_REPO"
  mutate gh release create "$TAG" "$DIST"/* --repo "$DOWNLOAD_REPO" --draft --title "$(release_title)" --notes-file "$NOTES" "${flags[@]}"
  if [[ $DRY_RUN == 0 ]]; then
    say "Draft: $(gh release view "$TAG" -R "$DOWNLOAD_REPO" --json url --jq .url)"
    say "Review the notes and files there. Then: $SELF publish --version $VERSION"
  fi
}

# An anonymous download of the signature and checksums, checked with the public key.
verify_public() {
  local tmp base=https://github.com/$DOWNLOAD_REPO/releases/download/$TAG
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/mini-public.XXXXXX")
  if ! { curl -fsSL -o "$tmp/SHA256SUMS" "$base/SHA256SUMS" && curl -fsSL -o "$tmp/SHA256SUMS.minisig" "$base/SHA256SUMS.minisig"; }; then
    rm -rf "$tmp"; die "cannot download the published checksums from $base"
  fi
  minisign -V -q -P "$PUBKEY" -m "$tmp/SHA256SUMS" -x "$tmp/SHA256SUMS.minisig" || { rm -rf "$tmp"; die "the published signature does not verify"; }
  cmp -s "$tmp/SHA256SUMS" "$DIST/SHA256SUMS" || { rm -rf "$tmp"; die "the published SHA256SUMS differs from dist/SHA256SUMS"; }
  rm -rf "$tmp"
  say "Public download verified: the signature is good and SHA256SUMS is identical to dist/"
}

do_publish() {
  [[ -f $WORK/COMMIT && $(cat "$WORK/COMMIT") == "$COMMIT_SHA" ]] ||
    die "$WORK was assembled from a different commit: pass the same --commit or --version"
  verify_dist
  local state
  state=$(gh release view "$TAG" -R "$DOWNLOAD_REPO" --json isDraft --jq .isDraft 2>/dev/null) || die "no draft $TAG in $DOWNLOAD_REPO: run draft first"
  [[ $state == true ]] || die "$TAG in $DOWNLOAD_REPO is already published"
  git -C "$ROOT" fetch -q origin
  [[ -n $(git -C "$ROOT" branch -r --contains "$COMMIT_SHA") ]] ||
    die "${COMMIT_SHA:0:8} is not on origin: push it, so that source/$TAG points at something others can fetch"

  if [[ $YES == 0 && $DRY_RUN == 0 ]]; then
    [[ -t 0 ]] || die "publish cannot be undone for downloaders: run it in a terminal, or pass --yes"
    printf 'Publish %s in %s and push source/%s at %s? Type the tag to confirm: ' "$TAG" "$DOWNLOAD_REPO" "$TAG" "${COMMIT_SHA:0:8}" >&2
    read -r answer
    [[ $answer == "$TAG" ]] || die "not confirmed"
  fi

  # A retry after a failed publish finds the tag already there. That is fine when it is the same commit.
  local pushed
  pushed=$(git -C "$ROOT" ls-remote origin "refs/tags/source/$TAG^{}" | cut -f1)
  if [[ -z $pushed ]]; then
    say "Recording the source revision as source/$TAG"
    mutate git -C "$ROOT" tag -a "source/$TAG" "$COMMIT_SHA" -m "Mini $VERSION"
    mutate git -C "$ROOT" push origin "refs/tags/source/$TAG"
  elif [[ $pushed == "$COMMIT_SHA" ]]; then
    say "source/$TAG is already on origin at ${COMMIT_SHA:0:8}"
  else
    die "origin has source/$TAG at ${pushed:0:8}, not ${COMMIT_SHA:0:8}"
  fi

  say "Publishing $TAG"
  if pre_release; then
    mutate gh release edit "$TAG" -R "$DOWNLOAD_REPO" --draft=false --prerelease --latest=false
  else
    mutate gh release edit "$TAG" -R "$DOWNLOAD_REPO" --draft=false --prerelease=false --latest
  fi
  if [[ $DRY_RUN == 0 ]]; then
    verify_public
    say "Published: $(gh release view "$TAG" -R "$DOWNLOAD_REPO" --json url --jq .url)"
  fi
}

# --- main --------------------------------------------------------------------------------------
init

case $CMD in
  check) do_check ;;
  build-mac) do_build_mac ;;
  build-linux) do_build_vm linux "$LINUX_DIR" ;;
  build-windows) do_build_vm windows "$WINDOWS_DIR" ;;
  assemble) do_assemble ;;
  draft) do_draft ;;
  publish) do_publish ;;
  all)
    do_check
    skipped mac || do_build_mac
    skipped linux || do_build_vm linux "$LINUX_DIR"
    skipped windows || do_build_vm windows "$WINDOWS_DIR"
    do_assemble
    do_draft
    ;;
  *) die "unknown command $CMD (see --help)" ;;
esac
