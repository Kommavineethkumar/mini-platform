#!/usr/bin/env bash
# Build Mini from a clean checkout: UI, SDK and apps first (they are embedded), then the one binary.
#
#   scripts/build.sh            release build with the desktop window  -> target/release/mini
#   scripts/build.sh --headless release build without the window (servers, CI)
#   scripts/build.sh --debug    faster debug build
set -euo pipefail
cd "$(dirname "$0")/.."

profile=(--release)
features=()
for a in "$@"; do
  case "$a" in
    --headless) features=(--no-default-features) ;;
    --debug) profile=() ;;
    *) echo "unknown option $a" >&2; exit 2 ;;
  esac
done

need() { command -v "$1" >/dev/null 2>&1 || { echo "missing $1: $2" >&2; exit 1; }; }
need cargo "install Rust from https://rustup.rs"
need node "install Node.js 20 or newer"
if ! command -v pnpm >/dev/null 2>&1; then
  need corepack "install Node.js 20 or newer (it ships corepack)"
  corepack enable pnpm
fi

echo "==> JavaScript dependencies"
pnpm install --frozen-lockfile

echo "==> SDK, UI kit, shell and apps"
pnpm build

echo "==> mini binary"
cargo build "${profile[@]}" -p mini "${features[@]}"

out=${CARGO_TARGET_DIR:-target}/$([ ${#profile[@]} -eq 0 ] && echo debug || echo release)/mini
ls -lh "$out"
echo "Done: $out"
