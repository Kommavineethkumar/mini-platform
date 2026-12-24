#!/bin/sh
# Install or remove Mini from this folder. Run it again with a newer download to update.
#
#   ./install.sh                  install for you, in ~/.local
#   sudo ./install.sh             install for everyone, in /usr/local
#   ./install.sh --prefix DIR     install in another folder
#   ./install.sh --uninstall      remove Mini (add the same sudo or --prefix you installed with)
#
# Mini's window needs WebKitGTK 4.1 and GTK 3. The script tells you how to get them if they are missing.
set -eu

: "${HOME:?HOME is not set}"
say() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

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

prefix=$(default_prefix)
uninstall=
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) prefix=${2:?--prefix needs a folder}; shift 2 ;;
    --uninstall) uninstall=1; shift ;;
    -h|--help) sed -n '2,/^set -eu/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option $1 (try --help)" >&2; exit 2 ;;
  esac
done

case "$prefix" in
  /*) ;;
  *) prefix=$PWD/$prefix ;;
esac
case "$prefix" in
  *"
"*|*"$(printf '\r')"*) echo "invalid newline in installation path" >&2; exit 2 ;;
esac

here=$(cd "$(dirname "$0")" && pwd)
files=$(cd "$here" && find bin share -type f | sort)

if [ -n "$uninstall" ]; then
  removed=
  for f in $files; do
    if [ -e "$prefix/$f" ]; then
      rm -f "$prefix/$f" 2>/dev/null || die "could not remove $(short "$prefix/$f"). Run this again with sudo."
      removed=1
    fi
  done
  rmdir "$prefix/share/doc/mini" 2>/dev/null || true
  remove_login_entry
  refresh_desktop "$prefix"
  if [ -n "$removed" ]; then say "Mini was removed from $(short "$prefix")."; else say "Mini is not installed in $(short "$prefix"). There was nothing to remove."; fi
  say_data_kept
else
  mkdir -p "$prefix/bin" 2>/dev/null && [ -w "$prefix/bin" ] || die "$(short "$prefix") cannot be written to. Use sudo, or pick another folder with --prefix."
  before=
  [ ! -e "$prefix/bin/mini" ] || before=1
  new_menu=
  [ -d "$prefix/share/applications" ] || new_menu=1
  for f in $files; do
    mkdir -p "$prefix/$(dirname "$f")"
    if [ "$f" = bin/mini ]; then
      # A running program cannot be written over, but a new file can take its name.
      cp "$here/$f" "$prefix/bin/.mini.new"
      chmod 755 "$prefix/bin/.mini.new"
      mv -f "$prefix/bin/.mini.new" "$prefix/bin/mini"
      continue
    fi
    if [ "$f" != share/applications/mini.desktop ]; then
      cp "$here/$f" "$prefix/$f"
      continue
    fi
    # Desktop sessions may not inherit the terminal PATH. Keep in sync with scripts/install.sh.
    # The two keys are written differently (Desktop Entry Specification, "The Exec key"):
    #   TryExec is a plain path: no quotes (a quoted one names a file that does not exist, and the launcher then
    #           treats Mini as not installed: no menu entry, and mini:// links have no handler);
    #   Exec    is a command line: a path with anything but plain characters goes in double quotes, with " ` $ \
    #           escaped inside them and a literal % doubled (a single % starts a field code such as %u).
    # In both, a backslash is doubled once more, because every value in the file is read with \\ meaning \.
    exe_path=$prefix/bin/mini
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
    ' "$here/share/applications/mini.desktop" > "$prefix/share/applications/mini.desktop"
    chmod 644 "$prefix/share/applications/mini.desktop"
    case $exe_path in
      *%*) say "Note: GNOME may not open Mini from a folder with % in its name. Use another --prefix if you want it in the menu." ;;
    esac
  done
  refresh_desktop "$prefix"
  if [ -n "$before" ]; then say "Mini was updated in $(short "$prefix"). If it is open, quit it and open it again."
  else say "Mini is installed in $(short "$prefix")."; fi
  check_libraries "$prefix/bin/mini"
  say_how_to_open "$prefix"
  say ""
  say "To remove Mini, run this script with --uninstall. Keep this folder for that."
fi
