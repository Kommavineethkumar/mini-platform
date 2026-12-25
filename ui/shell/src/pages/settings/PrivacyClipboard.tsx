// Settings, Privacy and data: Clipboard history (flow SRC-10). "Keep clipboard history" (on, as Mini has always been) and
// Clear history. Only in the desktop app, the one place Mini keeps a clipboard history. The choice is clipKeepStore.ts.
import { useState } from "preact/hooks";
import { Button, Toggle } from "@mini/kit";
import { clearClipboardHistory, clipboardKeep, shownClipboard } from "../../state/desktopBridge";
import { setKeepClipboard } from "../../state/clipKeepStore";
import { isDesktop } from "../../state/popWindows";
import { Setting, SettingGroup } from "./SettingsUi";

export function ClipboardSection() {
  const [status, setStatus] = useState("");
  if (!isDesktop()) return null;
  const k = clipboardKeep.value; // null until read
  const on = k?.keep !== false;
  const n = shownClipboard.value.length;
  return (
    <SettingGroup id="clipboard-history" title="Clipboard history" sub="Your last 50 copies, in memory on this computer while Mini is in front. Find them in the command bar, under Clipboard.">
      <Setting id="clipboard-keep" title="Keep clipboard history"
        sub={on ? "On. Passwords, one-time codes and keys are never kept." : "Off. Nothing new is kept."}
        help="Mini leaves out copies that look like a password or one-time code beside its cue, a private key, or a known kind of token. It can tell them only by how they look, so it may keep a password that looks like an ordinary word. Turning this off also clears the history and what is copied now."
        control={<Toggle label="Keep clipboard history" on={on} disabled={k === null}
          onChange={(v) => { setStatus(v ? "" : "Off. The history and what was copied are cleared."); void setKeepClipboard(v); }} />} />
      <Setting id="clipboard-clear" title="Clear clipboard history"
        sub={status || (!on ? "Nothing is kept while this is off." : n === 0 ? "Nothing is kept yet." : `${n} ${n === 1 ? "copy" : "copies"} kept.`)}
        help="Also empties what is copied now. This can't be undone."
        control={<Button disabled={!on} onClick={() => { clearClipboardHistory(); setStatus("Cleared. The history and what was copied are empty."); }}>Clear history</Button>} />
    </SettingGroup>
  );
}
