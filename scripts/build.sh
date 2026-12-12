#!/usr/bin/env bash
# Fast, worktree-safe build for Mini (uvx-style output, incremental JS + Rust, CoW/hardlink cache, bundled rust-lld).
#
#   scripts/build.sh            fast local release build              -> target/release/mini
#   scripts/build.sh --debug    fast debug build (shares cargo test)  -> target/debug/mini
#   scripts/build.sh --dist     shipping fat-LTO release (<=25 MiB)   -> target/release/mini
#   scripts/build.sh --headless build without the desktop window
#   scripts/build.sh --prune    reclaim stale incremental sessions and build caches
set -euo pipefail
cd "$(dirname "$0")/.."

# Rust and Node are often installed without being on PATH in every shell (rustup without its shell
# hook, a Homebrew rustup, a bare toolchain, nvm). Look in the usual places before giving up.
find_tool() {
  local tool=$1; shift
  command -v "$tool" >/dev/null 2>&1 && return 0
  local d
  for d in "$@"; do
    if [ -x "$d/$tool" ]; then export PATH="$d:$PATH"; return 0; fi
  done
  return 1
}

node_major() {
  "$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0
}

find_node20() {
  if command -v node >/dev/null 2>&1 && [ "$(node_major "$(command -v node)")" -ge 20 ]; then
    return 0
  fi
  local d
  for d in \
    "$HOME/.local/bin" \
    /opt/homebrew/bin \
    /usr/local/bin \
    $(ls -1d "$HOME"/.local/mini-lane/node-*/bin 2>/dev/null | sort -r) \
    $(ls -1d "$HOME"/.nvm/versions/node/v*/bin 2>/dev/null | sort -r); do
    if [ -x "$d/node" ] && [ "$(node_major "$d/node")" -ge 20 ]; then
      export PATH="$d:$PATH"
      return 0
    fi
  done
  return 1
}

# (macOS ships bash 3.2: no empty-array expansion under `set -u`, so plain word lists here.)
find_tool cargo "$HOME/.cargo/bin" /opt/homebrew/opt/rustup/bin /usr/local/opt/rustup/bin \
  $(ls -1d "$HOME"/.rustup/toolchains/stable-*/bin 2>/dev/null) || true
find_node20 || true
find_tool pnpm "$HOME/.local/bin" "$HOME/.local/share/pnpm" /opt/homebrew/bin /usr/local/bin || true

need() { command -v "$1" >/dev/null 2>&1 || { echo "missing $1: $2" >&2; exit 1; }; }
need cargo "install Rust from https://rustup.rs"
need node "install Node.js 20 or newer"
if [ "$(node_major "$(command -v node)")" -lt 20 ]; then
  echo "node $(node -v) is too old: install Node.js 20 or newer" >&2
  exit 1
fi
if ! command -v pnpm >/dev/null 2>&1; then
  need corepack "install Node.js 20 or newer (it ships corepack)"
  corepack enable pnpm
fi

exec node tools/build.mjs "$@"
