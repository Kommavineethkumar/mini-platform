#!/bin/sh
# Install or remove Mini from the tarball.
#
#   ./install.sh                  install for you:   ~/.local/bin/mini, ~/.local/share/{applications,icons,metainfo}
#   sudo ./install.sh --prefix /usr/local         install for everyone
#   ./install.sh --uninstall [--prefix DIR]       remove what this script installed
#
# Mini's window needs WebKitGTK 4.1 and GTK 3 (Debian/Ubuntu: libwebkit2gtk-4.1-0 libgtk-3-0).
set -eu

prefix=${HOME:?HOME is not set}/.local
uninstall=
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) prefix=${2:?--prefix needs a folder}; shift 2 ;;
    --uninstall) uninstall=1; shift ;;
    -h|--help) sed -n '2,/^set -eu/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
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
  for f in $files; do rm -f "$prefix/$f"; done
  # Background Mini (AK20): the "Start Mini at login" entry, if it is ours.
  autostart=${XDG_CONFIG_HOME:-$HOME/.config}/autostart/mini.desktop
  if [ -f "$autostart" ] && grep -q '^X-Mini-Login=1' "$autostart"; then rm -f "$autostart"; fi
  echo "Removed Mini from $prefix. Your data in ~/.local/share/mini was not touched."
else
  for f in $files; do
    mkdir -p "$prefix/$(dirname "$f")"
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
      *%*) echo "Note: GNOME may not launch Mini from a path containing %. Choose another --prefix for menu and link support." ;;
    esac
  done
  chmod 755 "$prefix/bin/mini"
  echo "Installed Mini to $prefix (run: $prefix/bin/mini)"
  case ":$PATH:" in *":$prefix/bin:"*) ;; *) echo "Note: $prefix/bin is not on your PATH." ;; esac
  if cache=$(PATH="$PATH:/sbin:/usr/sbin" ldconfig -p 2>/dev/null) && ! printf '%s\n' "$cache" | grep -q 'libwebkit2gtk-4.1'; then
    echo "Note: libwebkit2gtk-4.1 was not found. Install it (Debian/Ubuntu: sudo apt install libwebkit2gtk-4.1-0)."
  fi
fi
if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database "$prefix/share/applications" >/dev/null 2>&1 || true; fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then gtk-update-icon-cache -q -t -f "$prefix/share/icons/hicolor" >/dev/null 2>&1 || true; fi
