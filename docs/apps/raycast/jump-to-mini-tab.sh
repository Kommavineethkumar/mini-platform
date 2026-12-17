#!/bin/bash
# @raycast.schemaVersion 1
# @raycast.title Jump to Mini tab
# @raycast.mode compact
# @raycast.packageName Mini
# @raycast.icon 🧭
# @raycast.argument1 { "type": "text", "placeholder": "Part of the tab's name or address" }
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
MINI="${MINI_BIN:-$(command -v mini)}"
[ -x "$MINI" ] || { echo "The mini command is not installed"; exit 1; }
QUERY="${1//[[:space:]]/}"
[ -n "$QUERY" ] || { echo "Type part of a tab's name"; exit 1; }
TABS="$("$MINI" call browser.tabs.list.v1 2>/dev/null)" || { echo "Open Mini first (or approve the request in Mini)"; exit 1; }
PICK="$(printf '%s' "$TABS" | /usr/bin/osascript -l JavaScript -e '
ObjC.import("Foundation");
function run(argv) {
  var q = String(argv[0] || "").toLowerCase().trim();
  var raw = $.NSString.alloc.initWithDataEncoding($.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile, $.NSUTF8StringEncoding).js;
  var tabs = (JSON.parse(raw).tabs) || [], best = null, bestScore = 0;
  tabs.forEach(function (t) {
    if (t.agent || t.snoozedUntil) return;
    var title = String(t.title || "").toLowerCase(), url = String(t.url || "").toLowerCase();
    var score = title.indexOf(q) === 0 ? 3 : title.indexOf(q) > 0 ? 2 : url.indexOf(q) >= 0 ? 1 : 0;
    if (score > bestScore || (score && score === bestScore && (t.lastActive || 0) > (best.lastActive || 0))) { best = t; bestScore = score; }
  });
  return best ? best.id + "\t" + (best.title || best.url) : "";
}' "$1")"
[ -n "$PICK" ] || { echo "No open tab matches \"$1\""; exit 1; }
IFS=$'\t' read -r ID TITLE <<<"$PICK"
[[ "$ID" =~ ^[A-Za-z0-9_-]{1,64}$ ]] || { echo "Mini sent back a tab Raycast cannot open"; exit 1; }
open "mini://open?app=dev.mini.browser&view=main&tab=$ID" && echo "Jumped to $TITLE"
