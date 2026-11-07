# shellcheck shell=bash
# Helpers shared by scripts/package-*.sh. Source this file; do not run it.
#
# Conventions: every packager writes into $OUT (default dist/), names files
#   Mini-<version>-<os>-<arch>.<ext>   and appends their SHA-256 to $OUT/SHA256SUMS.
# The version is read from Cargo (the same number `mini --version` prints), never typed by hand.

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
OUT=${OUT:-$ROOT/dist}

log()  { printf '==> %s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "missing $1: $2"; }

# Rust and Node are often installed without being on PATH in every shell (same lookup as scripts/build.sh).
find_tool() {
  local tool=$1; shift
  command -v "$tool" >/dev/null 2>&1 && return 0
  local d
  for d in "$@"; do
    if [ -x "$d/$tool" ]; then export PATH="$d:$PATH"; return 0; fi
  done
  return 1
}
find_tool cargo "$HOME/.cargo/bin" /opt/homebrew/opt/rustup/bin /usr/local/opt/rustup/bin || true
# shellcheck disable=SC2046,SC2012 # a word list of directories is intended
find_tool node /opt/homebrew/bin /usr/local/bin $(ls -1d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | sort -r) || true

# The crate version: `cargo pkgid` prints path+file:///...#0.1.0 or ...#mini@0.1.0.
mini_version() {
  need cargo "install Rust from https://rustup.rs"
  (cd "$ROOT" && cargo pkgid -p mini) | sed 's/.*[#@]//'
}

# A key from [package.metadata.mini-release] in crates/mini/Cargo.toml (single-line string values).
meta() {
  awk -v key="$1" '
    /^\[/ { sect = ($0 == "[package.metadata.mini-release]") }
    sect && $1 == key { sub(/^[^=]*= *"/, ""); sub(/"[ \t]*$/, ""); print; exit }
  ' "$ROOT/crates/mini/Cargo.toml"
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  else shasum -a 256 "$1" | awk '{print $1}'; fi
}

# Append "<sha256>  <name>" for a file in $OUT to $OUT/SHA256SUMS (replacing an older line for the same name).
record_checksum() {
  local f=$1 name sums="$OUT/SHA256SUMS"
  name=$(basename "$f")
  touch "$sums"
  grep -v "  $name\$" "$sums" > "$sums.tmp" || true
  mv "$sums.tmp" "$sums"
  printf '%s  %s\n' "$(sha256_of "$f")" "$name" >> "$sums"
}

# JavaScript side: the UI kit, SDK, shell and apps are embedded in the binary, so they are built first.
build_ui() {
  need node "install Node.js 20 or newer"
  if ! command -v pnpm >/dev/null 2>&1; then
    need corepack "install Node.js 20 or newer (it ships corepack)"
    corepack enable pnpm
  fi
  log "JavaScript dependencies"
  (cd "$ROOT" && pnpm install --frozen-lockfile)
  log "SDK, UI kit, shell and apps"
  (cd "$ROOT" && pnpm build)
}

target_dir() { printf '%s' "${CARGO_TARGET_DIR:-$ROOT/target}"; }

human_size() { du -h "$1" | awk '{print $1}'; }
