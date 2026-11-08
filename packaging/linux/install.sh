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
    cp "$here/$f" "$prefix/$f"
  done
  chmod 755 "$prefix/bin/mini"
  echo "Installed Mini to $prefix (run: $prefix/bin/mini)"
  case ":$PATH:" in *":$prefix/bin:"*) ;; *) echo "Note: $prefix/bin is not on your PATH." ;; esac
  if ! ldconfig -p 2>/dev/null | grep -q 'libwebkit2gtk-4.1'; then
    echo "Note: libwebkit2gtk-4.1 was not found. Install it (Debian/Ubuntu: sudo apt install libwebkit2gtk-4.1-0) or run 'mini serve' and open the address in a browser."
  fi
fi
if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database "$prefix/share/applications" >/dev/null 2>&1 || true; fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then gtk-update-icon-cache -q -t -f "$prefix/share/icons/hicolor" >/dev/null 2>&1 || true; fi
