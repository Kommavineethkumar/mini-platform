#!/usr/bin/env bash
# Package Mini for macOS: Mini Platform.app (signed, notarized, stapled) inside a DMG, plus a zip of the app.
#
#   scripts/package-macos.sh                       arm64, ad-hoc signed (runs on this Mac; Gatekeeper warns elsewhere)
#   scripts/package-macos.sh --arch universal      arm64 + x86_64
#   MINI_SIGN_IDENTITY="Developer ID Application: Name (TEAMID)" \
#     MINI_NOTARY_KEY_FILE=AuthKey_XXXX.p8 MINI_NOTARY_KEY_ID=XXXX MINI_NOTARY_ISSUER=uuid \
#     scripts/package-macos.sh --arch universal    signed, notarized, stapled
#   MINI_SIGN_IDENTITY="Mini Release Signing" MINI_SIGN_KIND=self-signed \
#     scripts/package-macos.sh --arch universal    signed with your own self-signed identity (no Apple account)
#
# Options
#   --arch arm64|x86_64|universal   default arm64 (Apple silicon). universal needs both Rust targets installed.
#   --binary PATH                   package this already built `mini` instead of building (any arch)
#   --skip-ui                       the UI is already built (pnpm build)
#   --skip-build                    use target/<triple>/release/mini as it is
#   --local-app                     keep the signed app in --out for the local launcher
#   --no-dmg                        only package the app as a zip
#   --no-notarize                   sign but do not notarize, even if credentials are set
#   --out DIR                       output folder, default dist/
#
# Environment
#   MINI_SIGN_IDENTITY     signing identity (name or SHA-1 of the certificate). Empty: ad-hoc signature, no notarization.
#   MINI_SIGN_KIND         developer-id (default when an identity is set): Apple timestamp, then notarization if
#                          credentials are set. self-signed: an identity made by tools/make-signing-identity.sh; no
#                          timestamp, no notarization. It gives every release the same designated requirement, so macOS
#                          keeps the microphone (and other) permissions across updates; an ad-hoc build does not.
#                          Gatekeeper treats it like an ad-hoc build: it is not trusted, only stable.
#   MINI_SIGN_KEYCHAIN     keychain that holds the identity (CI creates a temporary one). Optional.
#   Notarization, first set that is complete wins:
#     MINI_NOTARY_PROFILE                                  a profile saved with `xcrun notarytool store-credentials`
#     MINI_NOTARY_KEY_FILE, MINI_NOTARY_KEY_ID, MINI_NOTARY_ISSUER   App Store Connect API key (best for CI)
#     MINI_NOTARY_APPLE_ID, MINI_NOTARY_PASSWORD, MINI_NOTARY_TEAM_ID   Apple ID and an app-specific password
#   MINI_BUILD_NUMBER      CFBundleVersion, default the version
set -euo pipefail
# shellcheck source=package-common.sh
. "$(dirname "$0")/package-common.sh"

local_app=''
arch=arm64 binary='' skip_ui='' skip_build='' no_dmg='' no_notarize=''
while [ $# -gt 0 ]; do
  case "$1" in
    --arch) arch=${2:?--arch needs a value}; shift 2 ;;
    --binary) binary=${2:?--binary needs a path}; shift 2 ;;
    --skip-ui) skip_ui=1; shift ;;
    --skip-build) skip_build=1; shift ;;
    --local-app) local_app=1; shift ;;
    --no-dmg) no_dmg=1; shift ;;
    --no-notarize) no_notarize=1; shift ;;
    --out) mkdir -p "${2:?--out needs a folder}"; OUT=$(cd "$2" && pwd); shift 2 ;;
    -h|--help) sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $1 (try --help)" ;;
  esac
done

[ "$(uname -s)" = Darwin ] || die "package-macos.sh runs on macOS (it needs codesign, hdiutil and notarytool)"
need_notices
case "$arch" in arm64|x86_64|universal) ;; *) die "--arch must be arm64, x86_64 or universal" ;; esac

version=$(mini_version)
name='Mini Platform'
bundle_id=$(meta bundle-id); bundle_id=${bundle_id:-dev.mini.Mini}
publisher=$(meta publisher); publisher=${publisher:-Mini}
category=$(meta category-macos); category=${category:-public.app-category.productivity}
min_macos=$(meta min-macos); min_macos=${min_macos:-13.0}
short_version=${version%%[-+]*}
build_number=${MINI_BUILD_NUMBER:-$short_version}
identity=${MINI_SIGN_IDENTITY:-}
if [ -n "$local_app" ]; then
  # Preserve the designated requirement used by Mini's local Keychain helper.
  local_hash=$(cd "$ROOT" && node --input-type=module -e 'import { localIdentity } from "./tools/local-sign.mjs"; console.log(localIdentity(process.cwd()) ?? "")')
  if [ -n "$local_hash" ]; then
    identity=$local_hash
    bundle_id=dev.mini.Mini.local.v2
    MINI_SIGN_KIND=self-signed
  fi
fi
pkgdir=$ROOT/packaging/macos
stage=$OUT/.stage-macos
app=$stage/$name.app
base=Mini-$version-macos-$arch

mkdir -p "$OUT"
rm -rf "$stage"; mkdir -p "$stage"

# ---------------------------------------------------------------- 1. the binary
triples() {
  case "$arch" in
    arm64) echo aarch64-apple-darwin ;;
    x86_64) echo x86_64-apple-darwin ;;
    universal) echo "aarch64-apple-darwin x86_64-apple-darwin" ;;
  esac
}
if [ -n "$binary" ]; then
  [ -f "$binary" ] || die "no such file: $binary"
  exe=$binary
else
  if [ -z "$skip_build" ]; then
    [ -n "$skip_ui" ] || build_ui
    for t in $(triples); do
      rustup target add "$t" >/dev/null 2>&1 || true
      log "cargo build --release -p mini --target $t"
      (cd "$ROOT" && cargo build --release --locked -p mini --target "$t")
    done
  fi
  if [ "$arch" = universal ]; then
    need lipo "install the Xcode command line tools"
    exe=$stage/mini-universal
    lipo -create -output "$exe" \
      "$(target_dir)/aarch64-apple-darwin/release/mini" "$(target_dir)/x86_64-apple-darwin/release/mini"
  else
    # shellcheck disable=SC2046 # one triple
    exe=$(target_dir)/$(triples)/release/mini
  fi
fi
[ -f "$exe" ] || die "binary not found: $exe"

# ---------------------------------------------------------------- 2. app bundle
log "$name.app $version ($arch)"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$exe" "$app/Contents/MacOS/mini"
chmod 755 "$app/Contents/MacOS/mini"
cp "$ROOT/assets/brand/mini.icns" "$app/Contents/Resources/Mini.icns"
# The layered glass icon (Icon Composer), compiled by `node tools/app-icons/build.mjs --brand` and kept in the
# repository, so packaging needs no Apple tools. A macOS that knows glass icons draws it (CFBundleIconName); an older
# one, and anything that asks for a file, uses Mini.icns above (CFBundleIconFile).
cp "$ROOT/assets/brand/Assets.car" "$app/Contents/Resources/Assets.car"
cp "$NOTICES" "$app/Contents/Resources/THIRD_PARTY_NOTICES.md"   # inside the bundle, so the signature covers it
cp "$LICENSE_FILE" "$app/Contents/Resources/LICENSE"
cp "$NOTICE_FILE" "$app/Contents/Resources/NOTICE"
printf 'APPL????' > "$app/Contents/PkgInfo"
year=$(date +%Y)
sed -e "s|@NAME@|$name|g" -e "s|@BUNDLE_ID@|$bundle_id|g" -e "s|@VERSION@|$short_version|g" \
    -e "s|@BUILD@|$build_number|g" -e "s|@MIN_MACOS@|$min_macos|g" -e "s|@CATEGORY@|$category|g" \
    -e "s|@YEAR@|$year|g" -e "s|@PUBLISHER@|$publisher|g" \
    "$pkgdir/Info.plist.in" > "$app/Contents/Info.plist"
plutil -lint "$app/Contents/Info.plist" >/dev/null

# The binary's own version must match the bundle, or an update check would disagree with About.
if exe_version=$("$app/Contents/MacOS/mini" --version 2>/dev/null); then
  [ "$exe_version" = "mini $version" ] || die "binary says '$exe_version' but Cargo says $version"
  check_pty_host "$app/Contents/MacOS/mini"
fi

# ---------------------------------------------------------------- 3. sign
sign_kind=adhoc
if [ -n "$identity" ]; then
  sign_kind=${MINI_SIGN_KIND:-developer-id}
  case "$sign_kind" in developer-id|self-signed) ;; *) die "MINI_SIGN_KIND must be developer-id or self-signed, not '$sign_kind'" ;; esac
fi
sign_flags=(--force --options runtime --entitlements "$pkgdir/Mini.entitlements")
case "$sign_kind" in
  developer-id)
    log "codesign with Developer ID"
    sign_flags+=(--timestamp --sign "$identity")
    [ -z "${MINI_SIGN_KEYCHAIN:-}" ] || sign_flags+=(--keychain "$MINI_SIGN_KEYCHAIN") ;;
  self-signed)
    log "codesign with the self-signed identity (stable designated requirement; not notarized, not trusted by Gatekeeper)"
    sign_flags+=(--timestamp=none --sign "$identity")
    [ -z "${MINI_SIGN_KEYCHAIN:-}" ] || sign_flags+=(--keychain "$MINI_SIGN_KEYCHAIN") ;;
  adhoc)
    warn "MINI_SIGN_IDENTITY is not set: signing ad hoc. It runs, but other Macs show a Gatekeeper warning, it is not notarized, and macOS asks for the microphone again after every update (an ad-hoc signature has no stable identity). See tools/make-signing-identity.sh."
    sign_flags+=(--timestamp=none --sign -) ;;
esac
codesign "${sign_flags[@]}" "$app"
codesign --verify --strict --verbose=2 "$app"
codesign --display --verbose=2 --entitlements - "$app" 2>&1 | sed 's/^/    /' | head -30
# The designated requirement is what macOS records for privacy permissions. Show it, and refuse a "signed" build that
# ended up ad hoc (a wrong identity name can do that silently in some setups).
log "designated requirement:"
codesign -d -r- "$app" 2>&1 | sed -n 's/^designated => /    /p'
sig_info=$(codesign -dv "$app" 2>&1 || true)
if [ "$sign_kind" != adhoc ] && printf '%s\n' "$sig_info" | grep -q 'Signature=adhoc'; then
  die "the identity '$identity' was set but the app came out ad hoc signed"
fi

if [ -n "$local_app" ]; then
  [ ! -e "$OUT/$name.app" ] || die "App already exists in $OUT"
  mv "$app" "$OUT/$name.app"
  rmdir "$stage"
  exit 0
fi

# ---------------------------------------------------------------- 4. notarize
notary_args=()
if [ -n "${MINI_NOTARY_PROFILE:-}" ]; then
  notary_args=(--keychain-profile "$MINI_NOTARY_PROFILE")
elif [ -n "${MINI_NOTARY_KEY_FILE:-}" ] && [ -n "${MINI_NOTARY_KEY_ID:-}" ] && [ -n "${MINI_NOTARY_ISSUER:-}" ]; then
  notary_args=(--key "$MINI_NOTARY_KEY_FILE" --key-id "$MINI_NOTARY_KEY_ID" --issuer "$MINI_NOTARY_ISSUER")
elif [ -n "${MINI_NOTARY_APPLE_ID:-}" ] && [ -n "${MINI_NOTARY_PASSWORD:-}" ] && [ -n "${MINI_NOTARY_TEAM_ID:-}" ]; then
  notary_args=(--apple-id "$MINI_NOTARY_APPLE_ID" --password "$MINI_NOTARY_PASSWORD" --team-id "$MINI_NOTARY_TEAM_ID")
fi
notarize=
if [ "$sign_kind" != developer-id ]; then
  :   # ad hoc and self-signed builds cannot be notarized
elif [ -n "$no_notarize" ]; then
  warn "--no-notarize: signed with Developer ID but not notarized"
elif [ ${#notary_args[@]} -eq 0 ]; then
  warn "no notarization credentials in the environment (MINI_NOTARY_PROFILE, MINI_NOTARY_KEY_*, or MINI_NOTARY_APPLE_ID/PASSWORD/TEAM_ID): signed but not notarized"
else
  notarize=1
fi

# notarize FILE: submit, wait, and stop with Apple's log if the result is not Accepted.
notarize_file() {
  local file=$1 result="$stage/notary-result.json" status id
  log "notarytool submit $(basename "$file") (this waits for Apple, usually 2 to 10 minutes)"
  xcrun notarytool submit "$file" "${notary_args[@]}" --wait --output-format json > "$result" || true
  status=$(plutil -extract status raw -o - "$result" 2>/dev/null || echo unknown)
  id=$(plutil -extract id raw -o - "$result" 2>/dev/null || echo unknown)
  if [ "$status" != "Accepted" ]; then
    warn "notarization status: $status (submission $id)"
    xcrun notarytool log "$id" "${notary_args[@]}" 2>&1 | head -60 >&2 || true
    die "notarization failed"
  fi
  log "notarization accepted ($id)"
}

if [ -n "$notarize" ]; then
  ditto -c -k --keepParent "$app" "$stage/notarize-app.zip"
  notarize_file "$stage/notarize-app.zip"
  xcrun stapler staple "$app"
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose=2 "$app" || die "Gatekeeper (spctl --assess) rejected the notarized app"
fi

# ---------------------------------------------------------------- 5. zip of the (stapled) app
zip_out=$OUT/$base.zip
rm -f "$zip_out"
ditto -c -k --keepParent "$app" "$zip_out"
record_checksum "$zip_out"

# ---------------------------------------------------------------- 6. DMG
make_dmg() (
  local dmg_rw="$stage/rw.dmg" dmg_out=$OUT/$base.dmg
  local src=$stage/dmg-src bg mount_root mount
  need hdiutil "this runs on macOS"
  rm -rf "$src"; mkdir -p "$src/.background"
  cp -R "$app" "$src/"
  ln -s /Applications "$src/Applications"
  # Retina-aware background: tiffutil joins the 1x and 2x drawings into one multi-resolution TIFF.
  if tiffutil -cathidpicheck "$pkgdir/dmg-background.png" "$pkgdir/dmg-background@2x.png" -out "$src/.background/background.tiff" >/dev/null 2>&1; then
    bg=background.tiff
  else
    cp "$pkgdir/dmg-background.png" "$src/.background/background.png"; bg=background.png
  fi
  cp "$ROOT/assets/brand/mini.icns" "$src/.VolumeIcon.icns"

  rm -f "$dmg_rw"
  hdiutil create -srcfolder "$src" -volname "$name" -fs HFS+ -format UDRW -ov "$dmg_rw" >/dev/null
  mount_root=$(mktemp -d "${TMPDIR:-/tmp}/mini-dmg.XXXXXXXX")
  mount=$mount_root/$name
  trap 'if [ -d "$mount" ]; then hdiutil detach "$mount" >/dev/null; fi; rmdir "$mount_root"' EXIT
  hdiutil attach -readwrite -noverify -noautoopen -mountroot "$mount_root" "$dmg_rw" >/dev/null
  [ -d "$mount" ] || die "could not mount the disk image at $mount"

  if command -v SetFile >/dev/null 2>&1; then SetFile -a C "$mount" || true; fi
  # Window size, icon positions and background through Finder. This needs a logged-in GUI session (CI macOS runners have
  # one); if it fails the DMG still works, it just opens with Finder's default layout.
  if ! osascript - "$mount" >/dev/null 2>&1 <<OSA
on run argv
set mountedVolume to POSIX file (item 1 of argv) as alias
tell application "Finder"
  tell item mountedVolume
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    set the bounds of container window to {200, 120, 860, 520}
    set viewOptions to the icon view options of container window
    set arrangement of viewOptions to not arranged
    set icon size of viewOptions to 128
    set text size of viewOptions to 13
    set background picture of viewOptions to file ".background:$bg"
    set position of item "$name.app" of container window to {180, 190}
    set position of item "Applications" of container window to {480, 190}
    close
    open
    update without registering applications
    delay 2
    close
  end tell
end tell
end run
OSA
  then
    warn "Finder could not lay out the DMG window (no GUI session?); it will open with the default layout"
  fi
  sync
  local i
  for i in 1 2 3 4 5; do
    hdiutil detach "$mount" >/dev/null 2>&1 && break
    [ "$i" -lt 5 ] || die "could not detach the disk image at $mount"
    sleep 2
  done
  rm -f "$dmg_out"
  hdiutil convert "$dmg_rw" -format UDZO -imagekey zlib-level=9 -o "$dmg_out" >/dev/null

  if [ "$sign_kind" = developer-id ]; then
    local dmg_sign=(--force --timestamp --sign "$identity")
    [ -z "${MINI_SIGN_KEYCHAIN:-}" ] || dmg_sign+=(--keychain "$MINI_SIGN_KEYCHAIN")
    codesign "${dmg_sign[@]}" "$dmg_out"
  fi
  if [ -n "$notarize" ]; then
    notarize_file "$dmg_out"
    xcrun stapler staple "$dmg_out"
    xcrun stapler validate "$dmg_out"
  fi
  record_checksum "$dmg_out"
)
[ -n "$no_dmg" ] || make_dmg

rm -rf "$stage"
log "done"
ls -lh "$OUT/$base".*
