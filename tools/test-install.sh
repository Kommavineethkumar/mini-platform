#!/usr/bin/env bash
# Offline test of scripts/install.sh. Needs no network and no real release: it builds a fake release folder (a tiny
# fake `mini`, a fake Mini.app, SHA256SUMS), points MINI_RELEASE_BASE at it and runs the installer into a temporary HOME.
#
#   tools/test-install.sh              run everything (bash, then dash if it is installed)
#   tools/test-install.sh --keep       keep the temporary folder and print where it is
#
# Covered: Linux install, install again (idempotent), upgrade, checksum mismatch is refused and leaves the old
# install alone, missing build, uninstall (data stays), http download from a local server, the GitHub URLs the
# script builds (with a stand-in curl), the unreplaced-placeholder error, the signature check (with a stand-in
# minisign), and the macOS path with stand-ins for uname/ditto/xattr/codesign (a simulation: it checks the script's
# logic, not Apple's tools). Then packaging/render.sh (the Homebrew, Scoop and winget templates are syntax-checked),
# and, if PowerShell 7 is installed (or MINI_PWSH points at it), tools/test-install.ps1 for install.ps1.
# shellcheck disable=SC2015 # `cond && ok || bad`: ok and bad never fail, so this is an if/else
# shellcheck disable=SC2086 # $extra_env is a list of NAME=value words on purpose
set -u

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/.." && pwd)
installer=$root/scripts/install.sh
keep=
[ "${1:-}" = --keep ] && keep=1

work=$(mktemp -d "${TMPDIR:-/tmp}/mini-test-install.XXXXXX")
cleanup() {
  [ -n "${server_pid:-}" ] && kill "$server_pid" 2>/dev/null
  if [ -n "$keep" ]; then echo "kept: $work"; else rm -rf "$work"; fi
}
trap cleanup EXIT

pass=0 fail=0
ok()   { pass=$((pass + 1)); printf '  ok    %s\n' "$1"; }
bad()  { fail=$((fail + 1)); printf '  FAIL  %s\n' "$1"; [ -z "${2:-}" ] || printf '%s\n' "$2" | sed 's/^/        /'; }
check() { # check "description" command...
  local what=$1; shift
  if "$@" >/dev/null 2>&1; then ok "$what"; else bad "$what"; fi
}

case "$(uname -m)" in aarch64|arm64) cpu=arm64 ;; *) cpu=x64 ;; esac
sha() { sha256sum "$1" | awk '{print $1}'; }

# ------------------------------------------------------------------ the fake release
# make_release DIR VERSION: Linux tarball for this CPU, macOS zip, SHA256SUMS
make_release() {
  local dir=$1 v=$2 t="$work/build-$2" top
  mkdir -p "$dir"
  top=mini-$v-linux-$cpu
  rm -rf "$t"; mkdir -p "$t/$top/bin" "$t/$top/share/applications" "$t/$top/share/metainfo" "$t/Mini.app/Contents/MacOS"
  printf '#!/bin/sh\necho "mini %s"\n' "$v" > "$t/$top/bin/mini"; chmod 755 "$t/$top/bin/mini"
  cp "$root/packaging/linux/mini.desktop" "$t/$top/share/applications/mini.desktop"
  cp "$root/packaging/linux/dev.mini.Mini.metainfo.xml" "$t/$top/share/metainfo/"
  for s in 16x16 256x256; do
    mkdir -p "$t/$top/share/icons/hicolor/$s/apps"
    cp "$root/assets/brand/linux/hicolor/$s/apps/mini.png" "$t/$top/share/icons/hicolor/$s/apps/mini.png"
  done
  tar -czf "$dir/Mini-$v-linux-$cpu.tar.gz" -C "$t" "$top"
  printf '#!/bin/sh\necho "mini %s"\n' "$v" > "$t/Mini.app/Contents/MacOS/mini"; chmod 755 "$t/Mini.app/Contents/MacOS/mini"
  printf '<plist><dict><key>CFBundleIdentifier</key><string>dev.mini.Mini</string></dict></plist>\n' > "$t/Mini.app/Contents/Info.plist"
  (cd "$t" && zip -qry "$dir/Mini-$v-macos-universal.zip" Mini.app)
  # a file for another platform, to prove the script picks its own
  printf 'x' > "$dir/Mini-$v-windows-x64-portable.zip"
  (cd "$dir" && sha256sum -- Mini-"$v"-* > SHA256SUMS)
}
rel1=$work/rel-1.2.3; rel2=$work/rel-1.2.4
make_release "$rel1" 1.2.3
make_release "$rel2" 1.2.4

# run_install: sets $out and $rc. Uses $home as HOME and MINI_RELEASE_BASE=$base unless the caller set others.
run_install() {
  out=$(env -i PATH="${stubs:+$stubs:}$PATH" HOME="$home" TMPDIR="$work/tmp" MINI_RELEASE_BASE="${base:-}" \
        ${extra_env:+$extra_env} "$shell" "$installer" "$@" 2>&1)
  rc=$?
}
mkdir -p "$work/tmp"

run_suite() {
  shell=$1
  echo "== install.sh under $shell =="
  home=$work/home-$shell; rm -rf "$home"; mkdir -p "$home"
  base=$rel1; stubs=''; extra_env=''

  # ---- Linux, fresh
  run_install
  [ $rc -eq 0 ] && ok "fresh install exits 0" || bad "fresh install exits 0" "$out"
  check "binary installed and runs" test "$("$home/.local/bin/mini" --version)" = "mini 1.2.3"
  check "desktop entry installed" test -f "$home/.local/share/applications/mini.desktop"
  check "desktop entry points at the installed binary" grep -q "^Exec=$home/.local/bin/mini\$" "$home/.local/share/applications/mini.desktop"
  check "icons installed" test -f "$home/.local/share/icons/hicolor/256x256/apps/mini.png"
  check "SHA-256 was checked" grep -q 'SHA-256 ok' <<<"$out"
  check "next steps are printed" grep -q 'Next:' <<<"$out"
  check "no temporary files left behind" test -z "$(ls -A "$work/tmp")"
  check "no stray .mini.new file" test -z "$(find "$home/.local/bin" -mindepth 1 ! -name mini)"

  # ---- again: idempotent
  before=$(find "$home/.local" -type f -exec sha256sum {} + | sort)
  run_install
  after=$(find "$home/.local" -type f -exec sha256sum {} + | sort)
  [ $rc -eq 0 ] && ok "second run exits 0" || bad "second run exits 0" "$out"
  [ "$before" = "$after" ] && ok "second run changes nothing" || bad "second run changes nothing"

  # ---- data must survive everything
  mkdir -p "$home/.local/share/mini"; echo precious > "$home/.local/share/mini/profile.txt"

  # ---- upgrade
  base=$rel2; run_install
  check "upgrade installs 1.2.4" test "$("$home/.local/bin/mini" --version)" = "mini 1.2.4"
  base=$rel1; run_install --version 1.2.3   # the local base ignores the version for the path but must still work
  [ $rc -eq 0 ] && ok "--version accepted" || bad "--version accepted" "$out"
  base=$rel2; run_install

  # ---- tampered download is refused and the old install is left alone
  bad_rel=$work/rel-bad-$shell; rm -rf "$bad_rel"; cp -R "$rel1" "$bad_rel"
  # a valid archive whose bytes differ from what SHA256SUMS promises (so only the checksum can catch it)
  mkdir -p "$work/evil/mini-9.9.9-linux-$cpu/bin"; printf '#!/bin/sh\necho evil\n' > "$work/evil/mini-9.9.9-linux-$cpu/bin/mini"
  tar -czf "$bad_rel/Mini-1.2.3-linux-$cpu.tar.gz" -C "$work/evil" "mini-9.9.9-linux-$cpu"
  base=$bad_rel; run_install
  [ $rc -ne 0 ] && ok "checksum mismatch exits non-zero" || bad "checksum mismatch exits non-zero" "$out"
  check "mismatch message says nothing was installed" grep -q 'does not match' <<<"$out"
  check "old version still installed after a refused install" test "$("$home/.local/bin/mini" --version)" = "mini 1.2.4"

  # ---- no build for this platform
  none_rel=$work/rel-none-$shell; rm -rf "$none_rel"; mkdir -p "$none_rel"
  cp "$rel1/Mini-1.2.3-windows-x64-portable.zip" "$none_rel/"
  (cd "$none_rel" && sha256sum Mini-1.2.3-windows-x64-portable.zip > SHA256SUMS)
  base=$none_rel; run_install
  [ $rc -ne 0 ] && grep -q 'has no linux build' <<<"$out" && ok "release without a Linux build gives a clear error" || bad "release without a Linux build gives a clear error" "$out"

  # ---- missing checksum file
  empty_rel=$work/rel-empty-$shell; rm -rf "$empty_rel"; mkdir -p "$empty_rel"
  base=$empty_rel; run_install
  [ $rc -ne 0 ] && ok "missing SHA256SUMS is an error" || bad "missing SHA256SUMS is an error" "$out"

  # ---- http download from a local server
  if command -v python3 >/dev/null 2>&1; then
    port=$((20000 + RANDOM % 20000))
    (cd "$rel2" && exec python3 -I -m http.server "$port" --bind 127.0.0.1 >/dev/null 2>&1) &
    server_pid=$!
    for _ in 1 2 3 4 5 6 7 8 9 10; do curl -fs "http://127.0.0.1:$port/SHA256SUMS" >/dev/null 2>&1 && break; sleep 0.3; done
    home2=$work/home-http-$shell; rm -rf "$home2"; mkdir -p "$home2"
    h=$home; home=$home2; base=http://127.0.0.1:$port; run_install
    [ $rc -eq 0 ] && ok "install over http" || bad "install over http" "$out"
    check "http install produced 1.2.4" test "$("$home2/.local/bin/mini" --version)" = "mini 1.2.4"
    kill "$server_pid" 2>/dev/null; server_pid=
    home=$h
  else
    echo "  skip  http test (python3 missing)"
  fi

  # ---- GitHub URLs, with a stand-in curl that records the URL and serves files from the fake release
  stubs=$work/stubs-curl-$shell; rm -rf "$stubs"; mkdir -p "$stubs"
  cat > "$stubs/curl" <<STUB
#!/bin/sh
# stand-in curl: serves \$FAKE_RELEASE/<last path part> and logs the URL
out=''; url=''
while [ \$# -gt 0 ]; do case "\$1" in -o) out=\$2; shift 2 ;; -*) shift ;; *) url=\$1; shift ;; esac; done
echo "\$url" >> "\$CURL_LOG"
name=\${url##*/}
[ -f "\$FAKE_RELEASE/\$name" ] || exit 22
cp "\$FAKE_RELEASE/\$name" "\$out"
STUB
  chmod +x "$stubs/curl"
  home3=$work/home-gh-$shell; rm -rf "$home3"; mkdir -p "$home3"
  h=$home; home=$home3; base=''
  export CURL_LOG=$work/curl.log FAKE_RELEASE=$rel2
  : > "$CURL_LOG"; extra_env="MINI_REPO=acme/mini CURL_LOG=$CURL_LOG FAKE_RELEASE=$rel2"
  run_install
  [ $rc -eq 0 ] && ok "install from MINI_REPO (latest)" || bad "install from MINI_REPO (latest)" "$out"
  check "latest uses releases/latest/download" grep -q '^https://github.com/acme/mini/releases/latest/download/SHA256SUMS$' "$CURL_LOG"
  check "asset URL is under the same base" grep -q "^https://github.com/acme/mini/releases/latest/download/Mini-1.2.4-linux-$cpu.tar.gz\$" "$CURL_LOG"
  : > "$CURL_LOG"; run_install --version v1.2.4
  check "--version uses releases/download/v1.2.4" grep -q '^https://github.com/acme/mini/releases/download/v1.2.4/SHA256SUMS$' "$CURL_LOG"
  # the placeholder is replaced by release.yml with sed; do the same here and run without MINI_REPO
  sed "s|@MINI_REPO@|octo/hello|" "$installer" > "$work/install-filled.sh"
  : > "$CURL_LOG"; extra_env="CURL_LOG=$CURL_LOG FAKE_RELEASE=$rel2"
  out=$(env -i PATH="$stubs:$PATH" HOME="$home" TMPDIR="$work/tmp" $extra_env "$shell" "$work/install-filled.sh" 2>&1); rc=$?
  check "a filled-in script uses its own repo" grep -q '^https://github.com/octo/hello/releases/latest/download/SHA256SUMS$' "$CURL_LOG"
  # the unfilled script must say what is wrong instead of downloading from nowhere
  extra_env=''; stubs=''; base=''
  run_install
  [ $rc -ne 0 ] && grep -q 'does not know which repository' <<<"$out" && ok "unfilled placeholder is a clear error" || bad "unfilled placeholder is a clear error" "$out"
  run_install --bogus
  [ $rc -ne 0 ] && ok "unknown option is an error" || bad "unknown option is an error" "$out"
  home=$h

  # ---- signature check with a stand-in minisign
  sigrel=$work/rel-sig-$shell; rm -rf "$sigrel"; cp -R "$rel2" "$sigrel"
  stubs=$work/stubs-minisign-$shell; rm -rf "$stubs"; mkdir -p "$stubs"
  cat > "$stubs/minisign" <<'STUB'
#!/bin/sh
# stand-in: valid when the key is TESTKEY and the signature file says GOOD
key=''; sig=''
while [ $# -gt 0 ]; do case "$1" in -P) key=$2; shift 2 ;; -x) sig=$2; shift 2 ;; *) shift ;; esac; done
[ "$key" = TESTKEY ] && grep -q GOOD "$sig"
STUB
  chmod +x "$stubs/minisign"
  home4=$work/home-sig-$shell; h=$home; home=$home4; rm -rf "$home"; mkdir -p "$home"
  echo GOOD > "$sigrel/SHA256SUMS.minisig"; base=$sigrel; extra_env='MINI_MINISIGN_PUBKEY=TESTKEY'
  run_install
  [ $rc -eq 0 ] && grep -q 'Signature of SHA256SUMS ok' <<<"$out" && ok "good signature is accepted and reported" || bad "good signature is accepted and reported" "$out"
  echo BROKEN > "$sigrel/SHA256SUMS.minisig"
  rm -rf "$home"; mkdir -p "$home"; run_install
  [ $rc -ne 0 ] && [ ! -e "$home/.local/bin/mini" ] && ok "bad signature is refused before anything is installed" || bad "bad signature is refused before anything is installed" "$out"
  stubs=''; extra_env='MINI_MINISIGN_PUBKEY=TESTKEY MINI_REQUIRE_SIGNATURE=1'
  minimal_path=$work/stubs-nominisign; mkdir -p "$minimal_path"
  run_install
  [ $rc -ne 0 ] && ok "MINI_REQUIRE_SIGNATURE=1 refuses when the signature cannot be checked" || bad "MINI_REQUIRE_SIGNATURE=1 refuses when the signature cannot be checked" "$out"
  extra_env=''; home=$h

  # ---- uninstall
  base=$rel2; run_install --uninstall
  [ $rc -eq 0 ] && ok "uninstall exits 0" || bad "uninstall exits 0" "$out"
  check "binary removed" test ! -e "$home/.local/bin/mini"
  check "desktop entry removed" test ! -e "$home/.local/share/applications/mini.desktop"
  check "icons removed" test -z "$(find "$home/.local/share/icons" -name 'mini.png' 2>/dev/null)"
  check "user data kept" test -f "$home/.local/share/mini/profile.txt"
  run_install --uninstall
  [ $rc -eq 0 ] && ok "uninstall twice is fine" || bad "uninstall twice is fine" "$out"
  run_install
  check "install after uninstall works" test "$("$home/.local/bin/mini" --version)" = "mini 1.2.4"
  # custom prefix
  run_install --prefix "$work/pfx with space"
  check "--prefix with a space installs there" test -x "$work/pfx with space/bin/mini"
  check "space in the path is quoted in the desktop entry" grep -q "^Exec=\"$work/pfx with space/bin/mini\"\$" "$work/pfx with space/share/applications/mini.desktop"
  run_install --prefix "$work/pfx with space" --uninstall
  check "--prefix uninstall" test ! -e "$work/pfx with space/bin/mini"

  macos_suite "$shell"
}

# ------------------------------------------------------------------ macOS, simulated
macos_suite() {
  shell=$1
  echo "-- macOS path under $shell (stand-ins for uname, ditto, xattr, codesign, pgrep) --"
  stubs=$work/stubs-mac-$shell; rm -rf "$stubs"; mkdir -p "$stubs"
  cat > "$stubs/uname" <<'STUB'
#!/bin/sh
case "$1" in -s) echo Darwin ;; -m) echo arm64 ;; *) exec /usr/bin/uname "$@" ;; esac
STUB
  # ditto -x -k ZIP DEST
  cat > "$stubs/ditto" <<'STUB'
#!/bin/sh
[ "$1" = -x ] && exec unzip -q "$3" -d "$4"
exit 1
STUB
  # The fake bundle is "quarantined" when it has a file named .quarantined and "unsigned" when it has _unsigned.
  cat > "$stubs/xattr" <<'STUB'
#!/bin/sh
case "$1" in
  -p) [ -f "$3/.quarantined" ] ;;
  -dr) rm -f "$3/.quarantined"; echo "xattr $*" >> "$MAC_LOG" ;;
esac
STUB
  cat > "$stubs/codesign" <<'STUB'
#!/bin/sh
for last; do :; done
case "$1" in
  --verify) [ ! -f "$last/_unsigned" ] ;;
  -dv) [ -f "$last/_unsigned" ] && echo "$last: code object is not signed at all" >&2; exit 1 ;;
  --force) rm -f "$last/_unsigned"; echo "codesign $*" >> "$MAC_LOG" ;;
esac
STUB
  printf '#!/bin/sh\nexit 1\n' > "$stubs/pgrep"
  chmod +x "$stubs"/*
  export MAC_LOG=$work/mac.log
  extra_env="MAC_LOG=$MAC_LOG"

  # a release whose app is quarantined and unsigned
  macrel=$work/rel-mac-$shell; rm -rf "$macrel"; mkdir -p "$macrel"
  mt=$work/mac-build-$shell; rm -rf "$mt"; mkdir -p "$mt/Mini.app/Contents/MacOS"
  cp "$work/build-1.2.4/Mini.app/Contents/Info.plist" "$mt/Mini.app/Contents/"
  cp "$work/build-1.2.4/Mini.app/Contents/MacOS/mini" "$mt/Mini.app/Contents/MacOS/"
  : > "$mt/Mini.app/.quarantined"; : > "$mt/Mini.app/_unsigned"
  (cd "$mt" && zip -qry "$macrel/Mini-1.2.4-macos-universal.zip" Mini.app)
  (cd "$macrel" && sha256sum Mini-1.2.4-macos-universal.zip > SHA256SUMS)

  mhome=$work/home-mac-$shell; rm -rf "$mhome"; mkdir -p "$mhome"; h=$home; home=$mhome; base=$macrel
  : > "$MAC_LOG"
  run_install
  [ $rc -eq 0 ] && ok "macOS install exits 0" || bad "macOS install exits 0" "$out"
  check "Mini.app is in ~/Applications when /Applications is not writable" test -x "$home/Applications/Mini.app/Contents/MacOS/mini"
  check "quarantine flag was cleared on Mini's bundle" grep -q 'xattr -dr com.apple.quarantine' "$MAC_LOG"
  check "an unsigned bundle was ad hoc signed" grep -q 'codesign --force --sign -' "$MAC_LOG"
  check "output explains Open Anyway" grep -q 'Open Anyway' <<<"$out"
  check "no hidden swap folders left" test -z "$(find "$home/Applications" -maxdepth 1 -name '.Mini.app.*')"
  # a signed, unquarantined bundle is left alone
  rm -rf "$home/Applications"; base=$rel2; : > "$MAC_LOG"
  run_install
  [ $rc -eq 0 ] && ok "macOS install of a signed app exits 0" || bad "macOS install of a signed app exits 0" "$out"
  check "signed app: nothing was cleared or re-signed" test ! -s "$MAC_LOG"
  # update in place
  run_install
  [ $rc -eq 0 ] && ok "macOS reinstall exits 0" || bad "macOS reinstall exits 0" "$out"
  check "still exactly one Mini.app" test "$(find "$home/Applications" -maxdepth 1 -name '*.app' | wc -l)" -eq 1
  # --dir
  run_install --dir "$work/Apps Folder"
  check "--dir installs into that folder" test -x "$work/Apps Folder/Mini.app/Contents/MacOS/mini"
  # uninstall: removes Mini, refuses to touch something that is not Mini
  mkdir -p "$work/other/Mini.app/Contents"; echo '<plist/>' > "$work/other/Mini.app/Contents/Info.plist"
  run_install --uninstall --dir "$work/other"
  check "uninstall leaves a Mini.app that is not Mini" test -d "$work/other/Mini.app"
  run_install --uninstall
  check "uninstall removes ~/Applications/Mini.app" test ! -e "$home/Applications/Mini.app"
  run_install --uninstall --dir "$work/Apps Folder"
  check "uninstall --dir" test ! -e "$work/Apps Folder/Mini.app"
  home=$h; stubs=''; extra_env=''
}

# ------------------------------------------------------------------ the package-manager templates
manifest_suite() {
  echo "== packaging/render.sh (Homebrew, Scoop, winget templates) =="
  local sums=$work/render-sums out=$work/render-out v=0.2.0
  : > "$sums"
  for f in "Mini-$v-macos-universal.zip" "Mini-$v-linux-x64.tar.gz" "Mini-$v-windows-x64-portable.zip" "Mini-$v-windows-x64-setup.exe"; do
    printf '%s  %s\n' "$(printf '%s' "$f" | sha256sum | awk '{print $1}')" "$f" >> "$sums"
  done
  if "$root/packaging/render.sh" --repo acme/mini --version "v$v" --sums "$sums" --out "$out" --publisher Acme >/dev/null 2>&1; then ok "render.sh runs"; else bad "render.sh runs"; return; fi
  check "no placeholder is left in any output" test -z "$(grep -rl '@[A-Z_]*@' "$out" || true)"
  check "formula has the macOS hash" grep -q "$(grep macos-universal "$sums" | awk '{print $1}')" "$out/homebrew/Formula/mini.rb"
  check "winget hash is upper case and from the setup exe" grep -q "InstallerSha256: $(grep setup.exe "$sums" | awk '{print toupper($1)}')" "$out/winget/manifests/a/Acme/Mini/$v/Acme.Mini.installer.yaml"
  if command -v ruby >/dev/null 2>&1; then check "formula is valid Ruby" ruby -c "$out/homebrew/Formula/mini.rb"; else echo "  skip  ruby -c (ruby missing)"; fi
  check "scoop manifest is valid JSON with the right version" python3 -I -c "import json,sys; d=json.load(open(sys.argv[1])); assert d['version']=='$v' and d['autoupdate'] and d['checkver']=='github'" "$out/scoop/bucket/mini.json"
  if python3 -I -c "import yaml" 2>/dev/null; then
    check "winget manifests are valid YAML of the three types" python3 -I -c "
import yaml,glob,sys
t=sorted(yaml.safe_load(open(f))['ManifestType'] for f in glob.glob(sys.argv[1]+'/*.yaml'))
assert t==['defaultLocale','installer','version'], t" "$out/winget/manifests/a/Acme/Mini/$v"
  else echo "  skip  winget YAML check (PyYAML missing)"; fi
  if "$root/packaging/render.sh" --repo acme/mini --version 9.9.9 --sums "$sums" --out "$work/render-bad" >/dev/null 2>&1; then bad "render.sh refuses a version missing from SHA256SUMS"; else ok "render.sh refuses a version missing from SHA256SUMS"; fi
}

# ------------------------------------------------------------------ install.ps1, where PowerShell 7 exists
ps_suite() {
  local pwsh=${MINI_PWSH:-}
  [ -n "$pwsh" ] || pwsh=$(command -v pwsh || true)
  if [ -z "$pwsh" ]; then echo "(pwsh not found: install.ps1 was not run; set MINI_PWSH=/path/to/pwsh to test it)"; return; fi
  echo "== install.ps1 via $pwsh =="
  if "$pwsh" -NoProfile -File "$root/tools/test-install.ps1"; then ok "tools/test-install.ps1 passed"; else bad "tools/test-install.ps1 failed"; fi
}

run_suite bash
if command -v dash >/dev/null 2>&1; then run_suite dash; else echo "(dash not installed: only bash was tried)"; fi
if command -v sh >/dev/null 2>&1 && [ "$(readlink -f "$(command -v sh)")" != "$(readlink -f "$(command -v dash 2>/dev/null || echo /nonexistent)")" ]; then run_suite sh; fi

manifest_suite
ps_suite

echo
echo "passed: $pass, failed: $fail"
[ "$fail" -eq 0 ]
