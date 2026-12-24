#!/usr/bin/env bash
# Package Mini for Linux: a .deb, a tarball and a thin AppImage.
#
#   scripts/package-linux.sh                   build and make all three into dist/
#   scripts/package-linux.sh --skip-build      package target/release/mini as it is
#
# Outputs (version from Cargo, the number `mini --version` prints):
#   mini_<version>-1_<arch>.deb          depends on libwebkit2gtk-4.1-0 and libgtk-3-0 (cargo-deb, [package.metadata.deb])
#   Mini-<version>-linux-<arch>.tar.gz   bin/, share/, install.sh (user or --prefix install)
#   Mini-<version>-linux-<arch>.AppImage the binary only: it uses the WebKitGTK 4.1 of the host (see docs/DISTRIBUTION.md)
#
# Options
#   --skip-ui        the UI is already built (pnpm build)
#   --skip-build     use target/release/mini
#   --no-deb | --no-tarball | --no-appimage
#   --out DIR        output folder, default dist/
#
# Needs: cargo-deb for the .deb (cargo install cargo-deb --locked), curl for the AppImage tool (fetched once into
# target/package-cache and checked against a pinned SHA-256; set MINI_APPIMAGETOOL to use your own).
set -euo pipefail
# shellcheck source=package-common.sh
. "$(dirname "$0")/package-common.sh"

skip_ui='' skip_build='' no_deb='' no_tar='' no_ai=''
while [ $# -gt 0 ]; do
  case "$1" in
    --skip-ui) skip_ui=1; shift ;;
    --skip-build) skip_build=1; shift ;;
    --no-deb) no_deb=1; shift ;;
    --no-tarball) no_tar=1; shift ;;
    --no-appimage) no_ai=1; shift ;;
    --out) mkdir -p "${2:?--out needs a folder}"; OUT=$(cd "$2" && pwd); shift 2 ;;
    -h|--help) sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $1 (try --help)" ;;
  esac
done

[ "$(uname -s)" = Linux ] || die "package-linux.sh runs on Linux"
need_notices
version=$(mini_version)
case "$(uname -m)" in
  x86_64) arch=x64 deb_arch=amd64 ai_arch=x86_64 ;;
  aarch64) arch=arm64 deb_arch=arm64 ai_arch=aarch64 ;;
  *) die "unsupported CPU $(uname -m)" ;;
esac
exe=$(target_dir)/release/mini
stage=$OUT/.stage-linux
pkgdir=$ROOT/packaging/linux
icons=$ROOT/assets/brand/linux/hicolor
mkdir -p "$OUT"
rm -rf "$stage"; mkdir -p "$stage"

# ---------------------------------------------------------------- 1. build
if [ -z "$skip_build" ]; then
  [ -n "$skip_ui" ] || build_ui
  log "cargo build --release -p mini"
  (cd "$ROOT" && cargo build --release --locked -p mini)
fi
[ -f "$exe" ] || die "binary not found: $exe"
exe_version=$("$exe" --version) || die "cannot run $exe --version; check the target architecture and runtime libraries"
[ "$exe_version" = "mini $version" ] || die "binary says '$exe_version' but Cargo says $version"
check_pty_host "$exe"

# Tab completion for the three shells, as this binary prints it (ignored by git, like the changelog below).
mkdir -p "$pkgdir/completions"
"$exe" completions bash > "$pkgdir/completions/mini.bash"
"$exe" completions zsh > "$pkgdir/completions/_mini"
"$exe" completions fish > "$pkgdir/completions/mini.fish"

# One tree of files that the tarball and the AppImage share: <root>/{bin,share}.
install_tree() {
  local d=$1
  mkdir -p "$d/bin" "$d/share/applications" "$d/share/metainfo" "$d/share/icons"
  cp "$exe" "$d/bin/mini"; chmod 755 "$d/bin/mini"
  mkdir -p "$d/share/doc/mini"
  cp "$NOTICES" "$d/share/doc/mini/THIRD_PARTY_NOTICES.md"
  cp "$LICENSE_FILE" "$d/share/doc/mini/LICENSE"
  cp "$NOTICE_FILE" "$d/share/doc/mini/NOTICE"
  cp "$pkgdir/mini.desktop" "$d/share/applications/mini.desktop"
  cp "$pkgdir/dev.mini.Mini.metainfo.xml" "$d/share/metainfo/dev.mini.Mini.metainfo.xml"
  cp -R "$icons" "$d/share/icons/hicolor"
  mkdir -p "$d/share/man/man1" "$d/share/bash-completion/completions" "$d/share/zsh/site-functions" "$d/share/fish/vendor_completions.d"
  cp "$pkgdir/mini.1" "$d/share/man/man1/mini.1"
  cp "$pkgdir/completions/mini.bash" "$d/share/bash-completion/completions/mini"
  cp "$pkgdir/completions/_mini" "$d/share/zsh/site-functions/_mini"
  cp "$pkgdir/completions/mini.fish" "$d/share/fish/vendor_completions.d/mini.fish"
}

# The .deb gets the notices from [package.metadata.deb] assets in crates/mini/Cargo.toml when that lists the file
# (["../../THIRD_PARTY_NOTICES.md", "usr/share/doc/mini/", "644"], and likewise ../../LICENSE and ../../NOTICE). Until it does, add the file to the finished package.
add_notices_to_deb() {
  local deb=$1 tmp
  if dpkg-deb --contents "$deb" | grep -q 'usr/share/doc/mini/THIRD_PARTY_NOTICES\.md$' \
     && dpkg-deb --contents "$deb" | grep -q 'usr/share/doc/mini/LICENSE$' \
     && dpkg-deb --contents "$deb" | grep -q 'usr/share/doc/mini/NOTICE$'; then return 0; fi
  need dpkg-deb "install dpkg (Debian/Ubuntu: it is part of the base system)"
  log "adding LICENSE, NOTICE and THIRD_PARTY_NOTICES.md to $(basename "$deb")"
  tmp=$(mktemp -d)
  dpkg-deb -R "$deb" "$tmp/pkg"
  mkdir -p "$tmp/pkg/usr/share/doc/mini"
  install -m 644 "$NOTICES" "$tmp/pkg/usr/share/doc/mini/THIRD_PARTY_NOTICES.md"
  install -m 644 "$LICENSE_FILE" "$tmp/pkg/usr/share/doc/mini/LICENSE"
  install -m 644 "$NOTICE_FILE" "$tmp/pkg/usr/share/doc/mini/NOTICE"
  (cd "$tmp/pkg" && find . -type f ! -path './DEBIAN/*' | sed 's|^\./||' | LC_ALL=C sort | xargs -d '\n' md5sum > DEBIAN/md5sums)
  dpkg-deb --root-owner-group -Zxz -b "$tmp/pkg" "$tmp/new.deb" >/dev/null
  mv "$tmp/new.deb" "$deb"
  rm -rf "$tmp"
}

# ---------------------------------------------------------------- 2. .deb
if [ -z "$no_deb" ]; then
  if ! command -v cargo-deb >/dev/null 2>&1 && ! cargo deb --version >/dev/null 2>&1; then
    die "cargo-deb is missing: cargo install cargo-deb --locked   (or pass --no-deb)"
  fi
  log "cargo deb"
  rm -f "$OUT"/mini_*.deb
  if [ -f "$OUT/SHA256SUMS" ]; then
    sed '/  mini_.*\.deb$/d' "$OUT/SHA256SUMS" > "$OUT/SHA256SUMS.tmp"
    mv "$OUT/SHA256SUMS.tmp" "$OUT/SHA256SUMS"
  fi
  # Debian wants a changelog; cargo-deb reads packaging/linux/changelog ([package.metadata.deb]). It is generated here
  # (one entry for this version, the maintainer as in Cargo.toml) and ignored by git.
  deb_version=$(printf '%s\n' "$version" | sed 's/-/~/')
  printf 'mini (%s-1) unstable; urgency=medium\n\n  * Release %s.\n\n -- Mini <13811585+Kommavineethkumar@users.noreply.github.com>  %s\n' \
    "$deb_version" "$version" "$(date -R -d "@${SOURCE_DATE_EPOCH:-$(date +%s)}")" > "$pkgdir/changelog"
  deb_out="$OUT/mini_${version}-1_${deb_arch}.deb"
  (cd "$ROOT" && cargo deb -p mini --no-build --no-strip --output "$deb_out")
  add_notices_to_deb "$deb_out"
  record_checksum "$deb_out"
  log "deb: $deb_out ($(human_size "$deb_out"))"
fi

# ---------------------------------------------------------------- 3. tarball
if [ -z "$no_tar" ]; then
  top=mini-$version-linux-$arch
  install_tree "$stage/$top"
  cp "$pkgdir/install.sh" "$stage/$top/install.sh"; chmod 755 "$stage/$top/install.sh"
  cp "$pkgdir/README.md" "$stage/$top/README.md"
  cp "$NOTICES" "$stage/$top/THIRD_PARTY_NOTICES.md"
  cp "$LICENSE_FILE" "$stage/$top/LICENSE"
  cp "$NOTICE_FILE" "$stage/$top/NOTICE"
  tar_out=$OUT/Mini-$version-linux-$arch.tar.gz
  # Sorted names and no owner; set SOURCE_DATE_EPOCH for a reproducible mtime.
  mtime=@${SOURCE_DATE_EPOCH:-$(date +%s)}
  tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="$mtime" -C "$stage" -cf - "$top" | gzip -9n > "$tar_out"
  record_checksum "$tar_out"
  log "tarball: $tar_out ($(human_size "$tar_out"))"
fi

# ---------------------------------------------------------------- 4. AppImage (thin: no bundled WebKitGTK)
if [ -z "$no_ai" ]; then
  tool=${MINI_APPIMAGETOOL:-}
  if [ -z "$tool" ]; then
    cache=$(target_dir)/package-cache; mkdir -p "$cache"
    tool=$cache/appimagetool-1.9.1-$ai_arch.AppImage
    want=''
    [ "$ai_arch" != x86_64 ] || want=ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0
    if [ ! -x "$tool" ]; then
      need curl "install curl"
      log "downloading appimagetool 1.9.1"
      curl -fsSL "https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool-$ai_arch.AppImage" -o "$tool.part"
      if [ -n "$want" ] && [ "$(sha256_of "$tool.part")" != "$want" ]; then rm -f "$tool.part"; die "appimagetool checksum mismatch"; fi
      mv "$tool.part" "$tool"; chmod +x "$tool"
    fi
  fi
  appdir=$stage/Mini.AppDir
  mkdir -p "$appdir/usr"
  install_tree "$appdir/usr"
  cp "$pkgdir/mini.desktop" "$appdir/mini.desktop"
  cp "$icons/256x256/apps/mini.png" "$appdir/mini.png"
  cp "$icons/256x256/apps/mini.png" "$appdir/.DirIcon"
  cat > "$appdir/AppRun" <<'APPRUN'
#!/bin/sh
# Thin AppImage: Mini plus its icons. The window uses the WebKitGTK 4.1 and GTK 3 of this computer.
HERE=$(dirname "$(readlink -f "$0")")
# Let the dynamic loader resolve dependencies. Desktop PATH may omit ldconfig,
# and its cache does not cover all valid library search paths. With LD_TRACE_LOADED_OBJECTS it only lists what it
# finds, so a missing library is a sentence (in a window too: a double click has no terminal), not a loader error.
if LD_TRACE_LOADED_OBJECTS=1 "$HERE/usr/bin/mini" 2>/dev/null | grep -E 'lib(webkit2gtk|javascriptcoregtk|gtk-3)[^ ]* => not found' >/dev/null; then
  text='Mini needs WebKitGTK 4.1 and GTK 3, and this computer does not have them.

Ubuntu, Debian: sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0
Fedora: sudo dnf install webkit2gtk4.1 gtk3
Arch: sudo pacman -S webkit2gtk-4.1 gtk3
openSUSE: sudo zypper install libwebkit2gtk-4_1-0 libgtk-3-0

Then open Mini again.'
  printf '%s\n' "$text" >&2
  if [ -t 2 ]; then exit 127; fi
  if command -v zenity >/dev/null 2>&1; then zenity --error --title=Mini --no-markup --width=480 --text="$text"
  elif command -v kdialog >/dev/null 2>&1; then kdialog --title Mini --error "$text"
  elif command -v notify-send >/dev/null 2>&1; then notify-send Mini "$text"
  fi
  exit 127
fi
exec "$HERE/usr/bin/mini" "$@"
APPRUN
  chmod 755 "$appdir/AppRun"
  ai_out=$OUT/Mini-$version-linux-$arch.AppImage
  rm -f "$ai_out"
  # --appimage-extract-and-run: appimagetool is itself an AppImage, and CI or containers have no FUSE.
  ARCH=$ai_arch "$tool" --appimage-extract-and-run --no-appstream "$appdir" "$ai_out"
  record_checksum "$ai_out"
  log "AppImage: $ai_out ($(human_size "$ai_out"))"
fi

rm -rf "$stage"
ls -lh "$OUT"
