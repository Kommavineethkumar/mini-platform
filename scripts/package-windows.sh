#!/usr/bin/env bash
# Package Mini for Windows from Linux or macOS (cross build), or from Git Bash on Windows:
#   dist/Mini-<version>-windows-x64-portable.zip   mini.exe + launcher, data kept in a folder next to it
#   dist/Mini-<version>-windows-x64-setup.exe      per-user installer (NSIS), needs `makensis`
#
#   scripts/package-windows.sh                     cross build with mingw (x86_64-pc-windows-gnu) and package
#   scripts/package-windows.sh --exe path/mini.exe use a binary you already built
#
# The mingw build links WebView2Loader.dll dynamically, so the DLL travels next to mini.exe in both packages. The
# MSVC build (scripts/package-windows.ps1, what the release workflow ships) links it in and has no DLL.
#
# Options
#   --target TRIPLE   default x86_64-pc-windows-gnu
#   --exe PATH        package this mini.exe (and WebView2Loader.dll from the same folder, if there is one)
#   --skip-ui         the UI is already built (pnpm build)
#   --skip-build      use target/<triple>/release/mini.exe as it is
#   --no-installer    only the portable zip
#   --no-webview2     do not bundle Microsoft's WebView2 bootstrapper (the installer then downloads it with curl.exe)
#   --out DIR         output folder, default dist/
#
# Environment
#   MINI_WINDOWS_SIGN_CMD   optional command that Authenticode-signs one file, with {} standing for its path, e.g.
#                           'osslsigncode sign -pkcs12 cert.pfx -pass "$PW" -h sha256 -t http://timestamp.digicert.com -in {} -out {}.s && mv {}.s {}'
#                           It runs on mini.exe before packaging and on the installer afterwards.
set -euo pipefail
# shellcheck source=package-common.sh
. "$(dirname "$0")/package-common.sh"

triple=x86_64-pc-windows-gnu exe='' skip_ui='' skip_build='' no_installer='' no_wv2=''
while [ $# -gt 0 ]; do
  case "$1" in
    --target) triple=${2:?--target needs a value}; shift 2 ;;
    --exe) exe=${2:?--exe needs a path}; shift 2 ;;
    --skip-ui) skip_ui=1; shift ;;
    --skip-build) skip_build=1; shift ;;
    --no-installer) no_installer=1; shift ;;
    --no-webview2) no_wv2=1; shift ;;
    --out) mkdir -p "${2:?--out needs a folder}"; OUT=$(cd "$2" && pwd); shift 2 ;;
    -h|--help) sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $1 (try --help)" ;;
  esac
done

need_notices
version=$(mini_version)
name=$(meta display-name); name=${name:-Mini}
base=$name-$version-windows-x64
stage=$OUT/.stage-windows
pkgdir=$ROOT/packaging/windows
mkdir -p "$OUT"
rm -rf "$stage"; mkdir -p "$stage/$name"

sign_file() {
  [ -n "${MINI_WINDOWS_SIGN_CMD:-}" ] || return 0
  local f=$1 cmd=$MINI_WINDOWS_SIGN_CMD
  cmd=${cmd//\{\}/\"$f\"}
  log "signing $(basename "$f")"
  eval "$cmd"
}

# ---------------------------------------------------------------- 1. the binary
if [ -z "$exe" ]; then
  if [ -z "$skip_build" ]; then
    [ -n "$skip_ui" ] || build_ui
    rustup target add "$triple" >/dev/null 2>&1 || true
    log "cargo build --release -p mini --target $triple"
    (cd "$ROOT" && cargo build --release --locked -p mini --target "$triple")
  fi
  exe=$(target_dir)/$triple/release/mini.exe
fi
[ -f "$exe" ] || die "binary not found: $exe"

# The mingw build needs WebView2Loader.dll next to the exe (CHANGE_REQUESTS D8b). Look beside the exe, then in the build tree.
loader=$(dirname "$exe")/WebView2Loader.dll
if [ ! -f "$loader" ]; then
  loader=$(find "$(dirname "$exe")/build" -path '*webview2-com-sys-*/out/x64/WebView2Loader.dll' 2>/dev/null | head -n 1 || true)
fi
case "$triple" in
  *-gnu) if [ -z "$loader" ] || [ ! -f "$loader" ]; then die "WebView2Loader.dll not found for the mingw build; build the window (not --no-default-features)"; fi ;;
  *) if [ ! -f "$loader" ]; then loader=''; fi ;;
esac

# ---------------------------------------------------------------- 2. portable zip
cp "$exe" "$stage/$name/mini.exe"
sign_file "$stage/$name/mini.exe"
[ -z "$loader" ] || cp "$loader" "$stage/$name/WebView2Loader.dll"
cp "$pkgdir/Mini (portable).cmd" "$stage/$name/"
cp "$pkgdir/README.txt" "$stage/$name/README.txt"
cp "$NOTICES" "$stage/$name/THIRD_PARTY_NOTICES.md"
cp "$LICENSE_FILE" "$stage/$name/LICENSE.txt"
cp "$NOTICE_FILE" "$stage/$name/NOTICE.txt"
need zip "install zip"
zip_out=$OUT/$base-portable.zip
rm -f "$zip_out"
(cd "$stage" && zip -q -r -9 "$zip_out" "$name")
record_checksum "$zip_out"
log "portable zip: $zip_out ($(human_size "$zip_out"))"

# ---------------------------------------------------------------- 3. installer
if [ -z "$no_installer" ]; then
  if ! command -v makensis >/dev/null 2>&1; then
    warn "makensis not found (apt install nsis / brew install makensis): skipping the installer"
  else
    wv2_define=()
    if [ -z "$no_wv2" ]; then
      cache=$(target_dir)/package-cache; mkdir -p "$cache"
      wv2=$cache/MicrosoftEdgeWebview2Setup.exe
      if [ ! -s "$wv2" ]; then
        log "downloading Microsoft's WebView2 Evergreen bootstrapper"
        if command -v curl >/dev/null 2>&1 && curl -fsSL "https://go.microsoft.com/fwlink/p/?LinkId=2124703" -o "$wv2.part"; then
          mv "$wv2.part" "$wv2"
        else
          rm -f "$wv2.part"; warn "could not download the bootstrapper; the installer will download it when it runs"
        fi
      fi
      [ ! -s "$wv2" ] || wv2_define=(-DWEBVIEW2="$wv2")
    fi
    # NSIS wants digits only: 0.2.0-rc.1 -> 0.2.0.0
    numeric=$(printf '%s' "$version" | sed -E 's/^([0-9]+)\.([0-9]+)\.([0-9]+).*/\1.\2.\3.0/')
    setup=$OUT/$base-setup.exe
    rm -f "$setup"
    nsis_args=(-V2 -DVERSION="$version" -DVERSION_NUMERIC="$numeric" -DEXE="$stage/$name/mini.exe" -DOUTFILE="$setup"
               -DICON="$ROOT/assets/brand/mini.ico" -DWELCOME_BMP="$pkgdir/welcome.bmp" -DHEADER_BMP="$pkgdir/header.bmp")
    [ -z "$loader" ] || nsis_args+=(-DLOADER_DLL="$loader")
    nsis_args+=(-DNOTICES="$stage/$name/THIRD_PARTY_NOTICES.md" -DLICENSE_TXT="$stage/$name/LICENSE.txt" -DNOTICE_TXT="$stage/$name/NOTICE.txt")
    [ ${#wv2_define[@]} -eq 0 ] || nsis_args+=("${wv2_define[@]}")
    log "makensis"
    makensis "${nsis_args[@]}" "$pkgdir/mini.nsi"
    sign_file "$setup"
    record_checksum "$setup"
    log "installer: $setup ($(human_size "$setup"))"
  fi
fi

rm -rf "$stage"
ls -lh "$OUT/$base"*
