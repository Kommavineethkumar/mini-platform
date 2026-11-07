#!/usr/bin/env bash
# Linux check (not a cargo test): native pages stay glued to their iframe, and pop-ups get above them.
#
# Runs examples/align.rs under Xvfb with the real shell (ui/shell/dist): drags the sidebar, collapses it,
# splits and resizes panes, and asserts after each step that the native page's frame matches the iframe
# rect within 1 px; then opens the palette and a pane menu over the page and checks the snapshot swap.
# Last it pops the view out into its own native window and checks that the page follows (placed in that
# window and aligned with its iframe, hidden by that window's occlusion only), that "Move back to main
# window" and Ctrl+W close the window with its page, and that the main window's page is never touched.
# Screenshots (ImageMagick `import`) and the log go to the output dir.
#
# Usage: crates/mini-desktop/scripts/align-linux.sh [output-dir]      (default: a temp dir, printed at the end)
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
out="${1:-$(mktemp -d)}"
mkdir -p "$out"
command -v xvfb-run >/dev/null || { echo "xvfb-run is not installed (apt install xvfb)"; exit 2; }
[ -f "$repo/ui/shell/dist/index.html" ] || (cd "$repo" && pnpm --filter @mini/shell build)

echo "== building the align example"
(cd "$repo" && cargo build -p mini-desktop --example align)
export WEBKIT_DISABLE_COMPOSITING_MODE=1 MINI_ALIGN_OUT="$out"
log="$out/align.log"
echo "== running under xvfb (log: $log)"
xvfb-run -a -s "-screen 0 1440x900x24" "$repo/target/debug/examples/align" >"$log" 2>&1 || true
grep '^ALIGN' "$log" || cat "$log"
if grep -q "ALIGN RESULT OK" "$log"; then echo "ALIGN PASSED"; else echo "ALIGN FAILED"; exit 1; fi
echo "artifacts in: $out"
