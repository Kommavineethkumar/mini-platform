#!/usr/bin/env bash
# Produce a server tarball independently of the desktop packages. Run from any directory.
set -euo pipefail
. "$(dirname "$0")/package-common.sh"
cd "$ROOT"
[ "$(uname -s)" = Linux ] || die "build the headless Linux package on Linux"
case "$(uname -m)" in
  x86_64) arch=x64 ;;
  aarch64) arch=arm64 ;;
  *) die "unsupported CPU" ;;
esac
case "${1:-}" in
  --skip-ui) shift; skip=1 ;;
  *) skip=0 ;;
esac
[ "$#" -eq 0 ] || die "usage: scripts/package-linux-headless.sh [--skip-ui]"
need_notices
need ldd "install libc-bin"
[ "$skip" = 1 ] || build_ui
[ -s ui/shell/dist/index.html ] || die "missing shell assets, run pnpm build"
need python3 "install python3 for the package catalog check"
export MINI_SHELL_DIST="$ROOT/ui/shell/dist" MINI_LOCAL_PACKAGES="$ROOT/packages/.local"
python3 - <<'CHECK'
from pathlib import Path
import hashlib, json, os
packages = Path(os.environ["MINI_LOCAL_PACKAGES"])
catalog = json.loads((packages / "catalog.json").read_bytes())
if not catalog:
    raise SystemExit("empty app catalog")
for entry in catalog:
    path = packages / (entry["packageId"] + ".minipkg")
    if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != entry["sha256"]:
        raise SystemExit(f"missing or stale {path}, run pnpm build")
CHECK
version=$(mini_version)
# Keep the desktop binary intact, even if both packages build concurrently.
target="$(target_dir)/mini-headless"
OUT=${MINI_HEADLESS_OUT:-$ROOT/dist/headless}
cargo build --release --locked --no-default-features -p mini --target-dir "$target"
exe="$target/release/mini"
[ "$("$exe" --version)" = "mini $version" ] || die "headless binary version check failed"
libs=$(ldd "$exe") || die "cannot inspect runtime dependencies"
if grep -Ei 'not found|lib(gtk|gdk-|webkit|javascriptcoregtk|wayland-client|X11\.)' <<<"$libs"; then
  die "headless package has missing or graphical dependencies"
fi
check_pty_host "$exe"
mkdir -p "$OUT"
stage=$(mktemp -d "$OUT/.headless.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
name=mini-headless-$version-linux-$arch
mkdir -p "$stage/$name/bin" "$stage/$name/systemd"
install -m 755 "$exe" "$stage/$name/bin/mini"
cp packaging/systemd/{mini-host.service,mini-portal.service,mini-portal.env.example} "$stage/$name/systemd/"
cp "$LICENSE_FILE" "$NOTICE_FILE" "$NOTICES" "$stage/$name/"
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="@${SOURCE_DATE_EPOCH:-$(date +%s)}" \
  -C "$stage" -cf - "$name" | gzip -9n > "$stage/$name.tar.gz"
mv "$stage/$name.tar.gz" "$OUT/"
record_checksum "$OUT/$name.tar.gz"
log "Headless archive: $OUT/$name.tar.gz"
