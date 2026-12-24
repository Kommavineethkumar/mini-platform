#!/bin/sh
# Install Mini on macOS or Linux from a GitHub release, without an installer package and without admin rights.
#
#   Download install.sh from the release page, then run sh install.sh or sh install.sh --version 0.2.0.
#
# What it does
#   1. finds the release (the latest one, or --version X) and downloads SHA256SUMS and the file for this computer
#   2. checks the SHA-256 and requires a valid minisign signature on SHA256SUMS when a release key is configured
#   3. macOS: verifies the app's existing code signature and bundle identifier, then installs Mini Platform.app
#      (or updates a legacy Mini.app in place). For a Finder install, download the release DMG in a browser,
#      open it and drag Mini Platform.app to Applications. macOS may block this beta at first launch.
#      Linux: checks the staged binary's version, then installs ~/.local/bin/mini, a launcher entry (.desktop) and icons
#   Running it again updates in place. Nothing outside Mini's own files is touched, and nothing system-wide is
#   switched off. Mini's data (macOS: ~/Library/Application Support/Mini, Linux: ~/.local/share/mini) is never removed.
#
# Options
#   --version X     install Mini X (for example 0.2.0 or v0.2.0-rc.1) instead of the latest release
#   --uninstall     remove what this script installed
#   --dir DIR       macOS: the folder that holds the app (default /Applications if writable, else ~/Applications)
#   --prefix DIR    Linux: install under DIR (default ~/.local, or /usr/local with sudo)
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

canonical_name='Mini Platform.app'
legacy_name=Mini.app
while [ "${app_dir%/}" != "$app_dir" ] && [ "$app_dir" != / ]; do app_dir=${app_dir%/}; done

owned_mini_app() {
  plist=$1/Contents/Info.plist
  [ ! -L "$1" ] && [ ! -L "$1/Contents" ] && [ ! -L "$plist" ] && [ -f "$plist" ] || return 1
  if [ -x /usr/bin/plutil ]; then
    # Compare the complete string, including plutil's terminating newline.
    /usr/bin/plutil -extract CFBundleIdentifier raw -expect string -- "$plist" 2>/dev/null |
      cmp -s - /dev/fd/3 3<<'BUNDLE_ID'
dev.mini.Mini
BUNDLE_ID
  else
    # The Linux installer tests simulate Darwin with a real plist fixture.
    python3 -c 'import plistlib, sys
with open(sys.argv[1], "rb") as f:
    sys.exit(plistlib.load(f).get("CFBundleIdentifier") != "dev.mini.Mini")' "$plist" 2>/dev/null
  fi
}

# ---- what a person reads on Linux: the same lines in packaging/linux/install.sh and scripts/install.sh (tested) ----
# A path under the home folder with ~ in front.
short() {
  case $1 in
    "$HOME"/*) printf '~%s' "${1#"$HOME"}" ;;
    *) printf '%s' "$1" ;;
  esac
}

# The command that installs the two libraries Mini's window needs, for the distribution in /etc/os-release.
libraries_command() {
  ids=$(sed -n 's/^ID\(_LIKE\)\{0,1\}=//p' "${MINI_OS_RELEASE:-/etc/os-release}" 2>/dev/null | tr -d "\"'" | tr '\n' ' ') || ids=
  for id in $ids; do
    case $id in
      debian|ubuntu) echo "sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0"; return ;;
      fedora|rhel|centos) echo "sudo dnf install webkit2gtk4.1 gtk3"; return ;;
      arch) echo "sudo pacman -S --needed webkit2gtk-4.1 gtk3"; return ;;
      suse|opensuse*) echo "sudo zypper install libwebkit2gtk-4_1-0 libgtk-3-0"; return ;;
    esac
  done
}

# Says so when a library is missing. $1: the installed program.
check_libraries() {
  if cache=$(PATH="$PATH:/sbin:/usr/sbin" ldconfig -p 2>/dev/null) &&
     printf '%s\n' "$cache" | grep -q 'libwebkit2gtk-4\.1\.so' && printf '%s\n' "$cache" | grep -q 'libgtk-3\.so'; then return 0; fi
  # Without ldconfig (or on a system whose libraries it does not list) the program itself is the check.
  if "$1" --version >/dev/null 2>&1; then return 0; fi
  say ""
  say "Before you open it: Mini's window needs WebKitGTK 4.1 and GTK 3, and this computer does not have them."
  fix=$(libraries_command)
  if [ -n "$fix" ]; then say "  $fix"
  else say "  Install both from your distribution's package manager. The names vary: look for webkit2gtk 4.1 and gtk3."; fi
}

# How to start Mini. $1: the prefix. A desktop only watches the menu folders that were there when the person signed in,
# so $new_menu (this install made the folder) adds a line. The line for the PATH is one to paste, for the shell the person uses.
say_how_to_open() {
  say ""
  case ":$PATH:" in
    *":$1/bin:"*) name=mini ;;
    *) name=$(short "$1/bin/mini") ;;
  esac
  say "Open it from your applications menu, or type: $name"
  [ -z "$new_menu" ] || say "If Mini is not in the menu yet, log out and in once."
  [ "$name" != mini ] || return 0
  case $1 in
    *[!A-Za-z0-9/._+@,:=-]*) return ;;   # quoted differently in every shell: the full path above always works
    "$HOME"/*) dir="\$HOME${1#"$HOME"}/bin" ;;
    *) dir=$1/bin ;;
  esac
  login_shell=${SHELL:-}
  case ${login_shell##*/} in
    fish) line="fish_add_path \"$dir\"" ;;
    zsh) line="echo 'export PATH=\"$dir:\$PATH\"' >> ~/.zshrc" ;;
    bash) line="echo 'export PATH=\"$dir:\$PATH\"' >> ~/.bashrc" ;;
    *) line="echo 'export PATH=\"$dir:\$PATH\"' >> ~/.profile" ;;
  esac
  say "To type just mini, run this once and open a new terminal:"
  say "  $line"
}

# Tells menus and docks about the new files. $1: the prefix.
refresh_desktop() {
  if command -v update-desktop-database >/dev/null 2>&1 && [ -d "$1/share/applications" ]; then
    update-desktop-database "$1/share/applications" >/dev/null 2>&1 || true
  fi
  if [ -d "$1/share/icons/hicolor" ]; then
    for tool in gtk-update-icon-cache gtk4-update-icon-cache; do
      command -v "$tool" >/dev/null 2>&1 || continue
      "$tool" -q -t -f "$1/share/icons/hicolor" >/dev/null 2>&1 || true
      break
    done
  fi
  # KDE keeps its own index of the menu. It belongs to the person, so root leaves it alone.
  if [ "$(id -u)" != 0 ]; then
    for tool in kbuildsycoca6 kbuildsycoca5; do
      command -v "$tool" >/dev/null 2>&1 || continue
      "$tool" >/dev/null 2>&1 || true
      break
    done
  fi
}

# The "Start Mini at login" entry, if Mini wrote it.
remove_login_entry() {
  autostart=${XDG_CONFIG_HOME:-$HOME/.config}/autostart/mini.desktop
  if [ -f "$autostart" ] && grep -q '^X-Mini-Login=1' "$autostart"; then rm -f "$autostart"; fi
}

say_data_kept() {
  say "Your notes, tabs and settings are still in $(short "${MINI_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/mini}"). Delete that folder to remove them too."
}

# sudo without --prefix would install into root's own home folder, where nobody finds it.
default_prefix() {
  if [ "$(id -u)" = 0 ] && [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ]; then echo /usr/local; else echo "$HOME/.local"; fi
}
# ---- end of the shared lines ----

# ------------------------------------------------------------------ uninstall
uninstall_macos() {
  removed=
  if [ -n "$app_dir" ]; then set -- "$app_dir"; else set -- /Applications "$HOME/Applications"; fi
  for dir do
    if [ -L "$dir" ]; then warn "$dir is a symlink, leaving it alone"; continue; fi
    for name in "$canonical_name" "$legacy_name"; do
      app=$dir/$name
      [ -e "$app" ] || [ -L "$app" ] || continue
      if ! owned_mini_app "$app"; then warn "$app does not look like Mini, leaving it alone"; continue; fi
      rm -rf "$app" || die "could not remove $app (try again with sudo, or drag it to the Bin)"
      say "Removed $app"
      removed=1
    done
  done
  [ -n "$removed" ] || say "Mini was not found in ${app_dir:-/Applications or ~/Applications} - nothing to remove."
  say "Your data in ~/Library/Application Support/Mini was not touched."
}

uninstall_linux() {
  p=${prefix:-$(default_prefix)}
  removed=
  for f in "$p/bin/mini" "$p/share/applications/mini.desktop" "$p/share/metainfo/dev.mini.Mini.metainfo.xml" \
    "$p"/share/icons/hicolor/*/apps/mini.png "$p"/share/icons/hicolor/scalable/apps/mini.svg \
    "$p"/share/icons/hicolor/symbolic/apps/mini-symbolic.svg "$p/share/man/man1/mini.1" \
    "$p/share/bash-completion/completions/mini" "$p/share/zsh/site-functions/_mini" "$p/share/fish/vendor_completions.d/mini.fish"; do
    if [ -e "$f" ]; then
      rm -f "$f" 2>/dev/null || die "could not remove $(short "$f"). Run this again with sudo."
      removed=1
    fi
  done
  remove_login_entry
  refresh_desktop "$p"
  if [ -n "$removed" ]; then say "Mini was removed from $(short "$p")."; else say "Mini is not installed in $(short "$p"). There was nothing to remove."; fi
  say_data_kept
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

# fetch NAME DEST: copy or download $base/NAME to DEST.
fetch() {
  _name=$1 _dest=$2
  case $base in
    http://*|https://*)
      if command -v curl >/dev/null 2>&1; then
        curl -fsSL --retry 2 --connect-timeout 20 -o "$_dest" "$base/$_name" 2>/dev/null && return 0
      elif command -v wget >/dev/null 2>&1; then
        wget -q -O "$_dest" "$base/$_name" 2>/dev/null && return 0
      else
        die "neither curl nor wget is installed"
      fi ;;
    *)
      _src=${base#file://}/$_name
      if [ -f "$_src" ]; then
        if [ "$os" = macos ]; then ditto --extattr "$_src" "$_dest" && return 0
        else cp "$_src" "$_dest" && return 0; fi
      fi ;;
  esac
  rm -f "$_dest"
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

case $default_pubkey in
  ''|@*) pubkey=${MINI_MINISIGN_PUBKEY:-} ;;
  *) pubkey=$default_pubkey ;;
esac
if [ -n "$pubkey" ]; then
  command -v minisign >/dev/null 2>&1 || die "install minisign to verify the signed release manifest"
  fetch SHA256SUMS.minisig "$tmp/SHA256SUMS.minisig"
  minisign -V -q -m "$tmp/SHA256SUMS" -x "$tmp/SHA256SUMS.minisig" -P "$pubkey" ||
    die "the signature of SHA256SUMS does not match the release key. Nothing was installed."
  say "Signature of SHA256SUMS ok (minisign)."
elif [ "${MINI_REQUIRE_SIGNATURE:-}" = 1 ]; then
  die "MINI_REQUIRE_SIGNATURE=1 requires a minisign public key"
else
  warn "no release key configured; the checksum manifest is unauthenticated"
fi

# Which file is ours? The checksum file lists every file in the release, so the name (and with it the version)
# is read from there instead of being guessed.
if [ "$os" = macos ]; then
  # macOS builds are universal; an arm64-only or x64-only one would be named after its CPU.
  if [ "$cpu" = arm64 ]; then mac_cpu=arm64; else mac_cpu=x86_64; fi
  pattern="^Mini-[0-9A-Za-z.+_-]+-macos-(universal|$mac_cpu)\\.zip\$"
else
  pattern="^Mini-[0-9A-Za-z.+_-]+-linux-$cpu\\.tar\\.gz\$"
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

# ------------------------------------------------------------------ macOS
install_macos() {
  dest_dir=$app_dir
  if [ -z "$dest_dir" ]; then
    dest_dir=$HOME/Applications
    [ ! -w /Applications ] || dest_dir=/Applications
    for name in "$canonical_name" "$legacy_name"; do
      for dir in /Applications "$HOME/Applications"; do
        if [ ! -L "$dir" ] && [ -w "$dir" ] && owned_mini_app "$dir/$name"; then dest_dir=$dir; break 2; fi
      done
    done
  fi
  [ ! -L "$dest_dir" ] || die "$dest_dir is a symlink"

  stage=$tmp/unpack
  mkdir -p "$stage"
  case $base in
    http://*|https://*) : ;;   # left without a quarantine flag on purpose: Gatekeeper cannot pass a self-signed
  esac                            # release, and the script's own checks are stronger than the assessment
  ditto --extattr -x -k "$tmp/$asset" "$stage" || die "could not unpack $asset"
  incoming=
  for name in "$canonical_name" "$legacy_name"; do
    [ -e "$stage/$name" ] || [ -L "$stage/$name" ] || continue
    [ -z "$incoming" ] || die "$asset contains both bundle names"
    incoming=$stage/$name
  done
  [ -n "$incoming" ] && owned_mini_app "$incoming" && [ -d "$incoming/Contents/MacOS" ] ||
    die "$asset does not contain the expected Mini bundle"
  links=$(find "$incoming" -type l -print -quit) || die "could not inspect $incoming"
  [ -z "$links" ] || die "$asset contains a symlink in the app bundle"

  if pgrep -x mini >/dev/null 2>&1; then
    warn "Mini is running. After installation, quit Mini and open it again to use the update."
  fi

  mkdir -p "$dest_dir" || die "could not create $dest_dir"
  [ -w "$dest_dir" ] || die "$dest_dir is not writable. Use --dir ~/Applications, or run with sudo."
  # Only one installer may select and swap a bundle in this folder at a time.
  swap=$dest_dir/.mini-platform-install
  mkdir -m 700 "$swap" || die "could not reserve $swap for this installation"
  trap 'cleanup; if [ ! -e "$swap/old" ]; then rm -rf "$swap"; fi' EXIT

  canonical=$dest_dir/$canonical_name
  legacy=$dest_dir/$legacy_name
  app=$canonical
  if ! owned_mini_app "$canonical"; then
    if owned_mini_app "$legacy"; then
      app=$legacy
    elif [ -e "$canonical" ] || [ -L "$canonical" ]; then
      die "$canonical belongs to another installation. Use --dir to install elsewhere."
    elif [ ! -e "$legacy" ] && [ ! -L "$legacy" ] && [ "${incoming##*/}" = "$legacy_name" ]; then
      app=$legacy
    fi
  fi

  # Swap in two renames next to the target so that a failure never leaves half an app behind.
  staged_app=$swap/new.app
  ditto --extattr "$incoming" "$staged_app" || die "could not stage the app in $dest_dir"
  xattr -dr com.apple.quarantine "$staged_app" 2>/dev/null || true   # no Gatekeeper assessment on first launch
  codesign --verify --deep --strict --all-architectures -R='identifier "dev.mini.Mini"' "$staged_app" ||
    die "Mini's existing code signature or signed identifier failed verification. Nothing was replaced."
  if [ -e "$app" ]; then mv "$app" "$swap/old" || die "could not replace $app"; fi
  if ! mv "$staged_app" "$app"; then
    [ ! -e "$swap/old" ] || mv "$swap/old" "$app" || die "could not restore $app; previous bundle is at $swap/old"
    die "could not install $app"
  fi
  rm -rf "$swap/old"

  say ""
  say "Mini $rel_version is installed: $app"
  say ""
  say "Next:"
  say "  open \"$app\""
  say "  - macOS may block this beta. If it does, stop and check the release page for a notarized build."
  say "  - The command line is $app/Contents/MacOS/mini (for example: mini mcp)."
  say "  - Update: run this script again. Remove: re-run it with --uninstall."
}

# ------------------------------------------------------------------ Linux
install_linux() {
  command -v tar >/dev/null 2>&1 || die "tar is not installed"
  p=${prefix:-$(default_prefix)}
  stage=$tmp/unpack
  mkdir -p "$stage"
  tar -xzf "$tmp/$asset" -C "$stage" || die "could not unpack $asset"
  tree=$(find "$stage" -mindepth 1 -maxdepth 1 -type d | head -n 1)
  [ -n "$tree" ] && [ -f "$tree/bin/mini" ] || die "$asset does not contain bin/mini"

  before=
  [ ! -e "$p/bin/mini" ] || before=1
  new_menu=
  [ -d "$p/share/applications" ] || new_menu=1
  mkdir -p "$p/bin" "$p/share/applications" 2>/dev/null && [ -w "$p/bin" ] ||
    die "$(short "$p") cannot be written to. Use sudo, or pick another folder with --prefix. Nothing was installed."
  # Stage next to the installed binary so the verified executable can replace it atomically.
  newbin=$(mktemp "$p/bin/.mini.new.XXXXXX") || die "could not stage the binary in $p/bin"
  trap 'rm -f "$newbin"; cleanup' EXIT
  cp "$tree/bin/mini" "$newbin" || die "could not copy the staged binary"
  chmod 755 "$newbin" || die "could not make the staged binary executable"
  if ! bin_version=$("$newbin" --version 2>"$tmp/run-error"); then
    if grep -q 'GLIBC_' "$tmp/run-error"; then
      die "Mini $rel_version needs a newer system: glibc 2.39, as in Ubuntu 24.04 or Fedora 40. Nothing was installed."
    fi
    fix=$(libraries_command)
    die "Mini $rel_version could not run (--version failed). It needs WebKitGTK 4.1 and GTK 3${fix:+: $fix}. Nothing was installed."
  fi
  [ "$bin_version" = "mini $rel_version" ] ||
    die "The staged executable reports '$bin_version', expected 'mini $rel_version'. Nothing was installed."
  mv -f "$newbin" "$p/bin/mini" || die "could not write $p/bin/mini"
  trap cleanup EXIT

  # Launcher entry. GUI launchers often do not have ~/.local/bin on their PATH, so the entry names the binary in full.
  if [ -f "$tree/share/applications/mini.desktop" ]; then
    # The two keys are written differently (Desktop Entry Specification, "The Exec key"):
    #   TryExec is a plain path: no quotes (a quoted one names a file that does not exist, and the launcher then
    #           treats Mini as not installed: no menu entry, and mini:// links have no handler);
    #   Exec    is a command line: a path with anything but plain characters goes in double quotes, with " ` $ \
    #           escaped inside them and a literal % doubled (a single % starts a field code such as %u).
    # In both, a backslash is doubled once more, because every value in the file is read with \\ meaning \.
    exe_path=$p/bin/mini
    try_exec=$(printf '%s' "$exe_path" | sed 's/\\/\\\\/g')
    case $exe_path in
      *[!A-Za-z0-9/._+@,:=-]*)
        exec_arg=$(printf '%s' "$exe_path" |
          sed -e 's/%/%%/g' -e 's/["`$\\]/\\&/g' -e 's/\\/\\\\/g' -e 's/^/"/' -e 's/$/"/') ;;
      *) exec_arg=$exe_path ;;
    esac
    # awk reads the two values from the environment, so nothing in the path is taken as a pattern or an escape.
    MINI_DESKTOP_EXEC=$exec_arg MINI_DESKTOP_TRYEXEC=$try_exec awk '
      /^Exec=mini( |$)/    { print "Exec=" ENVIRON["MINI_DESKTOP_EXEC"] substr($0, 10); next }
      $0 == "TryExec=mini" { print "TryExec=" ENVIRON["MINI_DESKTOP_TRYEXEC"]; next }
      { print }
    ' "$tree/share/applications/mini.desktop" > "$p/share/applications/mini.desktop" ||
      die "could not write $p/share/applications/mini.desktop"
    chmod 644 "$p/share/applications/mini.desktop"
    # GLib (GNOME, and `gio open` behind xdg-open) looks for the program under the text as written, %% and all, so
    # it finds nothing. The entry is still the correct one, and other launchers read it properly.
    case $exe_path in
      *%*) warn "$p has a % in it: GNOME-based desktops cannot start Mini from the menu or from a mini:// link there. Install under a folder without one (--prefix DIR) if you need that." ;;
    esac
  fi
  # Icons, metadata, the manual page and tab completion: every file the release carries under these folders.
  if [ -d "$tree/share" ]; then
    (cd "$tree/share" && find icons metainfo man bash-completion zsh fish -type f 2>/dev/null) | while IFS= read -r f; do
      mkdir -p "$p/share/$(dirname "$f")"
      cp "$tree/share/$f" "$p/share/$f"
    done
  fi
  refresh_desktop "$p"

  say ""
  if [ -n "$before" ]; then say "Mini was updated to $rel_version in $(short "$p"). If it is open, quit it and open it again."
  else say "Mini $rel_version is installed in $(short "$p")."; fi
  check_libraries "$p/bin/mini"
  say_how_to_open "$p"
  say ""
  say "To update Mini, run this script again. To remove it, add --uninstall."
}

if [ "$os" = macos ]; then install_macos; else install_linux; fi
