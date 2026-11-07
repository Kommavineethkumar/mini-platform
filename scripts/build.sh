#!/usr/bin/env bash
# Build Mini from a clean checkout: UI, SDK and apps first (they are embedded), then the one binary.
#
#   scripts/build.sh            release build with the desktop window  -> target/release/mini
#   scripts/build.sh --headless release build without the window (servers, CI)
#   scripts/build.sh --debug    faster debug build
set -euo pipefail
cd "$(dirname "$0")/.."

# Plain strings, not arrays: macOS bash 3.2 treats an empty array as unset under `set -u`.
profile=--release
features=
for a in "$@"; do
  case "$a" in
    --headless) features=--no-default-features ;;
    --debug) profile= ;;
    *) echo "unknown option $a" >&2; exit 2 ;;
  esac
done

# Rust and Node are often installed without being on PATH in every shell (rustup without its shell
# hook, a Homebrew rustup, a bare toolchain, nvm). Look in the usual places before giving up.
find_tool() {
  local tool=$1; shift
  command -v "$tool" >/dev/null 2>&1 && return 0
  local d
  for d in "$@"; do
    if [ -x "$d/$tool" ]; then export PATH="$d:$PATH"; echo "using $tool from $d"; return 0; fi
  done
  return 1
}
# (macOS ships bash 3.2: no empty-array expansion under `set -u`, so plain word lists here.)
find_tool cargo "$HOME/.cargo/bin" /opt/homebrew/opt/rustup/bin /usr/local/opt/rustup/bin \
  $(ls -1d "$HOME"/.rustup/toolchains/stable-*/bin 2>/dev/null) || true
find_tool node /opt/homebrew/bin /usr/local/bin $(ls -1d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | sort -r) || true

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
# shellcheck disable=SC2086 # empty values must vanish, not become "" arguments
cargo build $profile -p mini $features

out=${CARGO_TARGET_DIR:-target}/$([ -z "$profile" ] && echo debug || echo release)/mini
ls -lh "$out"
echo "Done: $out"
