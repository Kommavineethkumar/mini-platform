#!/usr/bin/env bash
# Set up Mini on a fresh machine and run it: installs missing tools, fetches dependencies, builds the
# release binary, then starts the demo. One command; safe to re-run.
#
#   sh scripts/bootstrap.sh              install what is missing, build, open Mini with the demo portal
#   sh scripts/bootstrap.sh --check      report what is present or missing; change nothing
#   sh scripts/bootstrap.sh --no-run     install and build only; do not open Mini
#   sh scripts/bootstrap.sh --debug      debug build (compiles faster, runs slower)
#   sh scripts/bootstrap.sh --headless   build without the window (servers, CI); implies --no-run
#
# The manual steps it automates are in docs/dev/SETUP.md.

# macOS /bin/sh and dash cannot run this script; re-run it under bash.
if [ -z "${BASH_VERSION:-}" ]; then exec bash "$0" "$@"; fi
set -euo pipefail
cd "$(dirname "$0")/.."

CHECK=0; RUN=1; PROFILE=release; HEADLESS=0
for a in "$@"; do
  case "$a" in
    --check) CHECK=1 ;;
    --no-run) RUN=0 ;;
    --debug) PROFILE=debug ;;
    --headless) HEADLESS=1; RUN=0 ;;
    -h|--help) sed -n '2,11p' "$0"; exit 0 ;;
    *) echo "unknown option $a (see --help)" >&2; exit 2 ;;
  esac
done

MISSING=0
say()  { printf '\n==> %s\n' "$*"; }
ok()   { printf '  [ok]      %s\n' "$*"; }
miss() { printf '  [missing] %s\n' "$*"; MISSING=$((MISSING + 1)); }
die()  { printf '\nError: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

# rustup, Homebrew and npm installs are often missing from the PATH of a non-login shell.
for d in "$HOME/.cargo/bin" /opt/homebrew/bin /usr/local/bin "$HOME/.local/bin"; do
  if [ -d "$d" ]; then PATH="$d:$PATH"; fi
done
export PATH

OS=$(uname -s)
PNPM_VER=$(sed -n 's/.*"packageManager": *"pnpm@\([^"]*\)".*/\1/p' package.json | head -n 1)
[ -n "$PNPM_VER" ] || die "package.json has no pnpm packageManager pin"

say "Platform: $OS $(uname -m)"

# ---------------------------------------------------------------- Node.js (20+; CI uses 22)
say "Node.js 20+"
if have node && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ]; then
  ok "node $(node -v)"
elif [ "$CHECK" -eq 1 ]; then
  miss "node 20+ (brew install node, or https://nodejs.org)"
elif [ "$OS" = Darwin ] && have brew; then
  echo "  installing Node.js with Homebrew..."
  brew install node
  hash -r
  ok "node $(node -v)"
else
  die "Node.js 20+ is required. Install it from https://nodejs.org (or with nvm), then rerun."
fi

# ---------------------------------------------------------------- pnpm (version pinned in package.json)
say "pnpm $PNPM_VER"
if have pnpm; then
  ok "pnpm $(pnpm -v)"
elif [ "$CHECK" -eq 1 ]; then
  miss "pnpm $PNPM_VER"
else
  echo "  installing pnpm $PNPM_VER..."
  if have corepack; then corepack enable pnpm >/dev/null 2>&1 || true; fi
  have pnpm || npm install -g "pnpm@$PNPM_VER" >/dev/null 2>&1 || true
  # Last resort when the global npm prefix is not writable (no sudo).
  if ! have pnpm; then
    npm install -g --prefix "$HOME/.local" "pnpm@$PNPM_VER" >/dev/null 2>&1 || true
    PATH="$HOME/.local/bin:$PATH"; export PATH
  fi
  have pnpm || die "could not install pnpm $PNPM_VER (try: npm install -g pnpm@$PNPM_VER)"
  ok "pnpm $(pnpm -v)"
fi

# ---------------------------------------------------------------- Rust (cargo)
say "Rust (cargo)"
if have cargo; then
  ok "$(cargo -V)"
elif [ "$CHECK" -eq 1 ]; then
  miss "cargo (rustup: https://rustup.rs)"
else
  echo "  installing Rust with rustup (stable, minimal profile)..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable
  PATH="$HOME/.cargo/bin:$PATH"; export PATH
  have cargo || die "rustup finished but cargo is not on PATH; open a new shell and rerun"
  ok "$(cargo -V)"
fi

# ---------------------------------------------------------------- Native build packages
say "Native build tools"
if [ "$OS" = Darwin ]; then
  if xcode-select -p >/dev/null 2>&1; then
    ok "Xcode command line tools"
  elif [ "$CHECK" -eq 1 ]; then
    miss "Xcode command line tools (xcode-select --install)"
  else
    xcode-select --install >/dev/null 2>&1 || true
    die "Xcode command line tools are installing in a separate dialog. Finish it, then rerun this script."
  fi
elif [ "$OS" = Linux ]; then
  # Unquoted on purpose: an empty value (headless) must vanish, not become an argument.
  GUI_PKGS="libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev"
  if [ "$HEADLESS" -eq 1 ]; then GUI_PKGS=""; fi
  if [ "$CHECK" -eq 1 ]; then
    for t in cc pkg-config curl git; do
      if have "$t"; then ok "$t"; else miss "$t"; fi
    done
    if [ "$HEADLESS" -eq 0 ]; then
      if pkg-config --exists webkit2gtk-4.1 gtk+-3.0 libsoup-3.0 2>/dev/null; then ok "WebKitGTK 4.1 / GTK 3 / libsoup 3"
      else miss "WebKitGTK 4.1, GTK 3, libsoup 3 dev packages"; fi
    fi
  elif have apt-get; then
    echo "  installing packages with apt (sudo may ask for your password)..."
    sudo apt-get update
    # shellcheck disable=SC2086
    sudo apt-get install -y --no-install-recommends build-essential pkg-config curl git $GUI_PKGS
    ok "build packages installed"
  else
    die "no apt-get: install build-essential, pkg-config, curl, git and the WebKitGTK 4.1 dev packages manually (docs/dev/SETUP.md)"
  fi
else
  die "unsupported OS $OS here. On Windows see docs/dev/SETUP.md and scripts/build.ps1."
fi

if [ "$CHECK" -eq 1 ]; then
  say "Check finished: $MISSING item(s) missing"
  if [ "$MISSING" -eq 0 ]; then exit 0; else exit 1; fi
fi

# ---------------------------------------------------------------- Dependencies (Rust crates in parallel with pnpm)
say "Fetching dependencies"
CARGO_LOG=$(mktemp -t mini-cargo-fetch)
cargo fetch --locked >"$CARGO_LOG" 2>&1 &
CARGO_PID=$!
pnpm install --frozen-lockfile
if ! wait "$CARGO_PID"; then
  tail -n 30 "$CARGO_LOG" >&2
  die "cargo fetch failed (full log: $CARGO_LOG)"
fi
rm -f "$CARGO_LOG"
ok "JavaScript and Rust dependencies ready"

# ---------------------------------------------------------------- Build (scripts/build.sh does the real work)
say "Building Mini ($PROFILE$([ "$HEADLESS" -eq 1 ] && echo ', headless'))"
set --
if [ "$PROFILE" = debug ]; then set -- --debug; fi
if [ "$HEADLESS" -eq 1 ]; then set -- "$@" --headless; fi
scripts/build.sh "$@"

# Mark the release build as current so scripts/run-demo.sh does not build it a second time.
if [ "$PROFILE" = release ] && [ "$HEADLESS" -eq 0 ]; then
  current=$(git rev-parse HEAD 2>/dev/null || echo unknown)$(git status --porcelain --untracked-files=no 2>/dev/null | wc -l | tr -d ' ' || true)
  echo "$current" > target/release/.mini-built-from
fi

# ---------------------------------------------------------------- Run
if [ "$RUN" -eq 1 ] && [ "$PROFILE" = release ]; then
  say "Starting Mini with the demo portal"
  exec scripts/run-demo.sh
fi

say "Setup complete"
if [ "$RUN" -eq 0 ] && [ "$HEADLESS" -eq 0 ]; then echo "Start Mini with: scripts/run-demo.sh"; fi
if [ "$HEADLESS" -eq 1 ]; then echo "Headless binary is under target/. Start a portal with: target/$PROFILE/mini portal --data ~/mini-demo-portal --listen 127.0.0.1:7420 --seed-demo"; fi
if [ "$PROFILE" = debug ]; then echo "Debug binary: target/debug/mini. Run scripts/run-demo.sh (no --debug) to open Mini with the demo portal."; fi
