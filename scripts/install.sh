#!/bin/sh
# Install Mini on macOS or Linux from a GitHub release, without an installer package and without admin rights.
#
#   curl -fsSL https://github.com/OWNER/REPO/releases/latest/download/install.sh | sh
#   curl -fsSL https://github.com/OWNER/REPO/releases/latest/download/install.sh | sh -s -- --version 0.2.0
#
# What it does
#   1. finds the release (the latest one, or --version X) and downloads SHA256SUMS and the file for this computer
#   2. checks the SHA-256 (and, if the release has SHA256SUMS.minisig and `minisign` is installed, the signature)
#   3. macOS: puts Mini.app in /Applications when you can write there, otherwise in ~/Applications; clears the
#      quarantine flag on Mini's own bundle only, and ad hoc signs it if it carries no signature at all
#      Linux: installs ~/.local/bin/mini, a launcher entry (.desktop) and the icons
#   Running it again updates in place. Nothing outside Mini's own files is touched, and nothing system-wide is
#   switched off. Mini's data (macOS: ~/Library/Application Support/Mini, Linux: ~/.local/share/mini) is never removed.
#
# Options
#   --version X     install Mini X (for example 0.2.0 or v0.2.0-rc.1) instead of the latest release
#   --uninstall     remove what this script installed
#   --dir DIR       macOS: the folder that holds Mini.app (default /Applications if writable, else ~/Applications)
#   --prefix DIR    Linux: install under DIR (default ~/.local)
#   -h, --help      this text
#
# Environment
#   MINI_REPO            GitHub "owner/name" that publishes the releases (filled in when the release is made)
#   MINI_VERSION         same as --version
#   MINI_RELEASE_BASE    a base URL or a local folder that holds SHA256SUMS and the release files, instead of GitHub
#                        (used by tools/test-install.sh; also handy for a mirror or a build you made yourself)
#   MINI_MINISIGN_PUBKEY the minisign public key (the base64 line) to check SHA256SUMS.minisig with
#   MINI_REQUIRE_SIGNATURE=1   stop unless the signature could be checked
set -eu

# release.yml replaces the word between the at-signs with the repository that publishes this file.
default_repo='@MINI_REPO@'
default_pubkey='@MINI_MINISIGN_PUBKEY@'

version=${MINI_VERSION:-}
uninstall=
app_dir=
prefix=

say()  { printf '%s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }

usage() { sed -n '2,/^set -eu/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; }

while [ $# -gt 0 ]; do
  case "$1" in
    --version) [ $# -ge 2 ] || die "--version needs a value"; version=$2; shift 2 ;;
    --version=*) version=${1#--version=}; shift ;;
    --uninstall) uninstall=1; shift ;;
    --dir) [ $# -ge 2 ] || die "--dir needs a folder"; app_dir=$2; shift 2 ;;
    --prefix) [ $# -ge 2 ] || die "--prefix needs a folder"; prefix=$2; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option $1 (try --help)" ;;
  esac
done
version=${version#v}

[ -n "${HOME:-}" ] || die "HOME is not set"

case "$(uname -s)" in
  Darwin) os=macos ;;
  Linux) os=linux ;;
  *) die "this script supports macOS and Linux; on Windows use install.ps1" ;;
esac
case "$(uname -m)" in
  x86_64|amd64) cpu=x64 ;;
  aarch64|arm64) cpu=arm64 ;;
  *) die "unsupported CPU $(uname -m)" ;;
esac

# ------------------------------------------------------------------ uninstall
# remove_mini_app DIR: delete DIR/Mini.app if it is Mini. Returns 0 when something was removed.
remove_mini_app() {
  app=$1/Mini.app
  [ -d "$app" ] || return 1
  # Only remove something that is Mini: the bundle id is in Info.plist.
  if ! grep -q 'dev.mini.Mini' "$app/Contents/Info.plist" 2>/dev/null; then
    warn "$app does not look like Mini, leaving it alone"
    return 1
  fi
  rm -rf "$app" || die "could not remove $app (try again with sudo, or drag it to the Bin)"
  say "Removed $app"
  return 0
}

uninstall_macos() {
  removed=
  if [ -n "$app_dir" ]; then
    if remove_mini_app "$app_dir"; then removed=1; fi
  else
    if remove_mini_app /Applications; then removed=1; fi
    if remove_mini_app "$HOME/Applications"; then removed=1; fi
  fi
  [ -n "$removed" ] || say "Mini.app was not found in ${app_dir:-/Applications or ~/Applications} - nothing to remove."
  say "Your data in ~/Library/Application Support/Mini was not touched."
}

uninstall_linux() {
  p=${prefix:-$HOME/.local}
  removed=
  for f in "$p/bin/mini" "$p/share/applications/mini.desktop" "$p/share/metainfo/dev.mini.Mini.metainfo.xml"; do
    if [ -e "$f" ]; then rm -f "$f"; say "Removed $f"; removed=1; fi
  done
  for f in "$p"/share/icons/hicolor/*/apps/mini.png "$p"/share/icons/hicolor/scalable/apps/mini.svg; do
    if [ -e "$f" ]; then rm -f "$f"; removed=1; fi
  done
  refresh_linux_caches "$p"
  [ -n "$removed" ] || say "Mini was not found under $p - nothing to remove."
  say "Your data in ~/.local/share/mini was not touched."
}

refresh_linux_caches() {
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$1/share/applications" >/dev/null 2>&1 || true
  fi
  if command -v gtk-update-icon-cache >/dev/null 2>&1 && [ -d "$1/share/icons/hicolor" ]; then
    gtk-update-icon-cache -q -t -f "$1/share/icons/hicolor" >/dev/null 2>&1 || true
  fi
}

if [ -n "$uninstall" ]; then
  if [ "$os" = macos ]; then uninstall_macos; else uninstall_linux; fi
  exit 0
fi

# ------------------------------------------------------------------ where the release is
repo=${MINI_REPO:-$default_repo}
base=${MINI_RELEASE_BASE:-}
if [ -z "$base" ]; then
  case $repo in
    ''|@*) die "this copy of install.sh does not know which repository to use. Get it from a release page, or set MINI_REPO=owner/name" ;;
    */*) ;;
    *) die "MINI_REPO must look like owner/name, not '$repo'" ;;
  esac
  if [ -n "$version" ]; then
    base=https://github.com/$repo/releases/download/v$version
  else
    base=https://github.com/$repo/releases/latest/download
  fi
fi
base=${base%/}

# ------------------------------------------------------------------ small tools
tmp=$(mktemp -d "${TMPDIR:-/tmp}/mini-install.XXXXXX") || die "could not create a temporary folder"
cleanup() { rm -rf "$tmp"; }
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

# fetch NAME DEST [optional]: copy or download $base/NAME to DEST. With "optional", a missing file is not an error.
fetch() {
  _name=$1 _dest=$2 _opt=${3:-}
  case $base in
    http://*|https://*)
      if command -v curl >/dev/null 2>&1; then
        curl -fsSL --retry 2 --connect-timeout 20 -o "$_dest" "$base/$_name" 2>/dev/null && return 0
      elif command -v wget >/dev/null 2>&1; then
        wget -q -O "$_dest" "$base/$_name" 2>/dev/null && return 0
      else
        die "neither curl nor wget is installed"
      fi ;;
    file://*)
      [ -f "${base#file://}/$_name" ] && cp "${base#file://}/$_name" "$_dest" && return 0 ;;
    *)
      [ -f "$base/$_name" ] && cp "$base/$_name" "$_dest" && return 0 ;;
  esac
  rm -f "$_dest"
  [ "$_opt" = optional ] && return 1
  die "could not get $base/$_name"
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  elif command -v openssl >/dev/null 2>&1; then openssl dgst -sha256 "$1" | awk '{print $NF}'
  else die "no SHA-256 tool found (sha256sum, shasum or openssl)"; fi
}

# ------------------------------------------------------------------ SHA256SUMS, and its signature if there is one
say "Looking for Mini ${version:-(latest release)} for $os-$cpu ..."
fetch SHA256SUMS "$tmp/SHA256SUMS"
tr -d '\r' < "$tmp/SHA256SUMS" > "$tmp/SHA256SUMS.lf"

pubkey=${MINI_MINISIGN_PUBKEY:-}
if [ -z "$pubkey" ]; then
  case $default_pubkey in @*) ;; *) pubkey=$default_pubkey ;; esac
fi
sig_state=none
if fetch SHA256SUMS.minisig "$tmp/SHA256SUMS.minisig" optional; then
  if [ -z "$pubkey" ]; then
    sig_state="the release has a signature but this script has no public key to check it with"
  elif ! command -v minisign >/dev/null 2>&1; then
    sig_state="the release is signed; install minisign (brew install minisign, apt install minisign) to check it"
  elif minisign -V -q -m "$tmp/SHA256SUMS" -x "$tmp/SHA256SUMS.minisig" -P "$pubkey" >/dev/null 2>&1; then
    sig_state=ok
  else
    die "the signature of SHA256SUMS does not match the release key. Nothing was installed."
  fi
fi
if [ "${MINI_REQUIRE_SIGNATURE:-}" = 1 ] && [ "$sig_state" != ok ]; then
  die "MINI_REQUIRE_SIGNATURE=1 but the signature could not be checked (${sig_state})"
fi

# Which file is ours? The checksum file lists every file in the release, so the name (and with it the version)
# is read from there instead of being guessed.
if [ "$os" = macos ]; then
  # macOS builds are universal; an arm64-only or x64-only one would be named after its CPU.
  if [ "$cpu" = arm64 ]; then mac_cpu=arm64; else mac_cpu=x86_64; fi
  pattern="^Mini-.*-macos-(universal|$mac_cpu)\\.zip\$"
else
  pattern="^Mini-.*-linux-$cpu\\.tar\\.gz\$"
fi
sums=$tmp/SHA256SUMS.lf
asset=$(awk '{ n=$2; sub(/^\*/, "", n); print n }' "$sums" | grep -E "$pattern" | sort | tail -n 1 || true)
[ -n "$asset" ] || die "this release has no $os build for $cpu (SHA256SUMS lists: $(awk '{print $2}' "$sums" | tr '\n' ' '))"
want=$(awk -v n="$asset" '{ f=$2; sub(/^\*/, "", f); if (f == n) { print tolower($1); exit } }' "$sums")
[ -n "$want" ] || die "no checksum for $asset in SHA256SUMS"
rel_version=$(printf '%s' "$asset" | sed -E 's/^Mini-(.*)-(macos|linux)-[^-]*(\.zip|\.tar\.gz)$/\1/')

say "Downloading $asset ..."
fetch "$asset" "$tmp/$asset"
got=$(sha256_of "$tmp/$asset")
if [ "$got" != "$want" ]; then
  die "SHA-256 of $asset does not match SHA256SUMS (expected $want, got $got). Nothing was installed."
fi
say "SHA-256 ok."
case $sig_state in
  ok) say "Signature of SHA256SUMS ok (minisign)." ;;
  none) ;;
  *) warn "signature not checked: $sig_state" ;;
esac

# ------------------------------------------------------------------ macOS
install_macos() {
  need_cmd=unzip
  command -v ditto >/dev/null 2>&1 && need_cmd=ditto
  command -v "$need_cmd" >/dev/null 2>&1 || die "neither ditto nor unzip is available to unpack $asset"

  dest_dir=$app_dir
  if [ -z "$dest_dir" ]; then
    if [ -d /Applications/Mini.app ] && [ -w /Applications ]; then dest_dir=/Applications
    elif [ -d "$HOME/Applications/Mini.app" ]; then dest_dir=$HOME/Applications
    elif [ -d /Applications ] && [ -w /Applications ]; then dest_dir=/Applications
    else dest_dir=$HOME/Applications; fi
  fi
  mkdir -p "$dest_dir" || die "could not create $dest_dir"
  [ -w "$dest_dir" ] || die "$dest_dir is not writable. Use --dir ~/Applications, or run with sudo."

  stage=$tmp/unpack
  mkdir -p "$stage"
  if [ "$need_cmd" = ditto ]; then ditto -x -k "$tmp/$asset" "$stage" || die "could not unpack $asset"
  else unzip -q "$tmp/$asset" -d "$stage" || die "could not unpack $asset"; fi
  [ -d "$stage/Mini.app/Contents/MacOS" ] || die "$asset does not contain Mini.app"

  if pgrep -x mini >/dev/null 2>&1; then
    warn "Mini is running. The new version is installed now; quit Mini and open it again to use it."
  fi

  # Never replace another product that happens to be called Mini.app.
  if [ -e "$dest_dir/Mini.app" ] && ! grep -q 'dev.mini.Mini' "$dest_dir/Mini.app/Contents/Info.plist" 2>/dev/null; then
    die "$dest_dir/Mini.app is a different app. Move it away or use --dir to install elsewhere. Nothing was changed."
  fi

  # Swap in two renames next to the target so that a failure never leaves half an app behind.
  new=$dest_dir/.Mini.app.new.$$
  old=$dest_dir/.Mini.app.old.$$
  rm -rf "$new" "$old"
  mv "$stage/Mini.app" "$new" || die "could not move Mini.app into $dest_dir"
  if [ -e "$dest_dir/Mini.app" ]; then mv "$dest_dir/Mini.app" "$old" || { rm -rf "$new"; die "could not replace $dest_dir/Mini.app"; }; fi
  if ! mv "$new" "$dest_dir/Mini.app"; then
    [ ! -e "$old" ] || mv "$old" "$dest_dir/Mini.app"
    die "could not install Mini.app into $dest_dir"
  fi
  rm -rf "$old"
  app=$dest_dir/Mini.app

  # Mini's own bundle only: files fetched with curl normally carry no quarantine flag, but a copy that came through
  # a browser or AirDrop does, and we have just checked this one against the release checksum.
  if command -v xattr >/dev/null 2>&1 && xattr -p com.apple.quarantine "$app" >/dev/null 2>&1; then
    xattr -dr com.apple.quarantine "$app" 2>/dev/null || warn "could not clear the quarantine flag on $app"
    say "Cleared the download-quarantine flag on $app (only on Mini's own bundle)."
  fi

  # Apple silicon refuses code with no signature at all. Release builds are signed (ad hoc or with a stable
  # self-signed identity); sign ad hoc only if somebody handed us an unsigned bundle.
  if command -v codesign >/dev/null 2>&1; then
    if codesign --verify "$app" >/dev/null 2>&1; then
      :
    elif codesign -dv "$app" 2>&1 | grep -q 'not signed at all'; then
      say "Mini.app carries no signature; signing it ad hoc (required on Apple silicon) ..."
      codesign --force --sign - "$app" >/dev/null 2>&1 || warn "ad hoc signing failed"
    else
      warn "codesign does not accept the signature on $app; Mini may not start. Download the release again."
    fi
  fi

  say ""
  say "Mini $rel_version is installed: $app"
  say ""
  say "Next:"
  say "  open \"$app\""
  say "  - Mini was fetched by this script, so macOS does not show the 'unidentified developer' dialog."
  say "    If it does appear anyway: System Settings > Privacy & Security > scroll down > Open Anyway."
  say "  - macOS asks for the microphone the first time you use Voice. Allow it once."
  say "  - The command line is $app/Contents/MacOS/mini (for example: mini mcp)."
  say "  - Update: run this script again. Remove: re-run it with --uninstall."
  say "  - This build is not notarized by Apple (see docs/DISTRIBUTION.md for what that means)."
}

# ------------------------------------------------------------------ Linux
install_linux() {
  command -v tar >/dev/null 2>&1 || die "tar is not installed"
  p=${prefix:-$HOME/.local}
  stage=$tmp/unpack
  mkdir -p "$stage"
  tar -xzf "$tmp/$asset" -C "$stage" || die "could not unpack $asset"
  tree=$(find "$stage" -mindepth 1 -maxdepth 1 -type d | head -n 1)
  [ -n "$tree" ] && [ -f "$tree/bin/mini" ] || die "$asset does not contain bin/mini"

  mkdir -p "$p/bin" "$p/share/applications" || die "could not create folders under $p"
  # Replace the binary by renaming, so a running Mini keeps working and the swap is atomic.
  newbin=$p/bin/.mini.new.$$
  cp "$tree/bin/mini" "$newbin" || die "could not write $p/bin/mini"
  chmod 755 "$newbin"
  mv -f "$newbin" "$p/bin/mini" || { rm -f "$newbin"; die "could not write $p/bin/mini"; }

  # Launcher entry. GUI launchers often do not have ~/.local/bin on their PATH, so the entry names the binary in full.
  if [ -f "$tree/share/applications/mini.desktop" ]; then
    exe_path=$p/bin/mini
    case $exe_path in *" "*) exe_path="\"$exe_path\"" ;; esac   # a space in the path needs quotes in a .desktop file
    esc=$(printf '%s' "$exe_path" | sed 's/[&|\\]/\\&/g')
    sed -e "s|^Exec=mini\\(.*\\)|Exec=$esc\\1|" -e "s|^TryExec=mini\$|TryExec=$esc|" \
      "$tree/share/applications/mini.desktop" > "$p/share/applications/mini.desktop"
    chmod 644 "$p/share/applications/mini.desktop"
  fi
  # Icons and metadata: every file the release carries under share/icons and share/metainfo.
  if [ -d "$tree/share" ]; then
    (cd "$tree/share" && find icons metainfo -type f 2>/dev/null) | while IFS= read -r f; do
      mkdir -p "$p/share/$(dirname "$f")"
      cp "$tree/share/$f" "$p/share/$f"
    done
  fi
  refresh_linux_caches "$p"

  if bin_version=$("$p/bin/mini" --version 2>/dev/null); then :; else
    warn "$p/bin/mini did not run (--version failed). Mini needs glibc 2.39+ and, for its window, WebKitGTK 4.1 (see below)."
    bin_version=
  fi

  say ""
  say "Mini ${bin_version:-$rel_version} is installed: $p/bin/mini"
  say ""
  say "Next:"
  case ":$PATH:" in
    *":$p/bin:"*) say "  mini" ;;
    *) say "  $p/bin/mini      ($p/bin is not on your PATH; add it to ~/.profile to type just 'mini')" ;;
  esac
  say "  - Mini is also in your application menu (log out and in if it does not show up at once)."
  if ! (PATH="$PATH:/sbin:/usr/sbin"; ldconfig -p 2>/dev/null) | grep -q 'libwebkit2gtk-4.1'; then
    say "  - The window needs WebKitGTK 4.1 and GTK 3 and they were not found."
    say "    Debian/Ubuntu: sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0     Fedora: sudo dnf install webkit2gtk4.1 gtk3"
    say "    Without them 'mini serve' still works and prints an address to open in a browser."
  fi
  say "  - Update: run this script again. Remove: re-run it with --uninstall."
  say "  - Linux does not block unsigned programs; the SHA-256 check above is what protects this download."
}

if [ "$os" = macos ]; then install_macos; else install_linux; fi
