// The shell's lab keys from inside an app frame: the cue sheet's ⌘⇧G (labs.cuesheet), the Commons' ⌘⇧H (labs.commons) and Zoom out to
// the desk's ⌘⇧D (labs.zoomout), Ctrl+Shift elsewhere. Keyboard focus in an app frame keeps every key from the shell's window, so the
// shell's own handler (frame/Frame.tsx) never sees them there. As for Glide's chord, the shell tells each frame which of these keys it
// keeps right now (`shell.keys {keys}`, sent right behind `init` and again whenever the list changes), and the frame's SDK runtime
// forwards only those (`shell.labkey {combo}`, its name only; sdk/js/src/shellKeys.ts `installLabKeys`). A key is kept only while its
// lab is on and it still runs its lab's command (Settings › Shortcuts may move it), and never in an app that uses it for itself
// (APPS_KEEP): there it stays the app's own.
//
// Nothing here sends anything off the device or lets anything do more: a forwarded key runs the same command the key runs in the
// shell, under the same rules.
import { computed, effect } from "@preact/signals";
import { LAB_KEYS, type LabKey } from "@mini/types/shellKeys";
import { labCommons, labCueSheet, labZoomOut } from "../state/labSignals";
import { launcherOpen } from "../state/launcher";
import { phase as layoutEditPhase } from "../state/layoutEdit";
import { activeBindings, shortcutOs } from "../state/shortcuts";
import { canonical, dispatchFor } from "../state/shortcutsModel";
import { paletteOpen } from "../state/store";
import { allFrames, handleCentrally, onFrameReady, post, type FrameCtx } from "./bridge";
import { runCommandSoon } from "./commandsLoader";

/** The command each lab key runs (state/shortcutsModel.ts DEFAULT_KEYS; frame/cueSheetCommands.ts CUE_GO, frame/commonsCommands.ts
 *  COMMONS_TOGGLE, frame/zoomCommands.ts ZOOM_TOGGLE), spelled out so the frame's module does not load any lab's store. */
export const LAB_KEY_COMMAND: Readonly<Record<LabKey, string>> = { "Mod+Shift+G": "cuesheet.go", "Mod+Shift+H": "commons.toggle", "Mod+Shift+D": "zoomout.toggle" };

/**
 * Apps that already use a lab key for themselves keep it: the shell never asks their frames to forward it. Found by reading every
 * app's own keys (apps/*): ⌘⇧G (Ctrl+Shift+G) is Find previous in the Terminal on a Mac and Find next elsewhere
 * (apps/terminal/src/keys.ts), and Find previous in the Editor (CodeMirror's search keymap, apps/editor/src/cm.ts). No app uses ⌘⇧H.
 * ⌘⇧D (Ctrl+Shift+D) splits the pane in the Terminal and opens the changes in the Agent (apps/agent/src/ui/shortcuts.ts). The Browser and
 * the Canvas read their ⌘D (bookmark, duplicate) without looking at Shift (apps/browser/src/ui/Main.tsx, apps/canvas/src/keymap.ts), so
 * there it is theirs too. The Editor has only ⌘D.
 */
export const APPS_KEEP: Readonly<Record<LabKey, readonly string[]>> = {
  "Mod+Shift+G": ["dev.mini.terminal", "dev.mini.editor"],
  "Mod+Shift+H": [],
  "Mod+Shift+D": ["dev.mini.terminal", "dev.mini.agent", "dev.mini.browser", "dev.mini.canvas"],
};

/** The lab each key belongs to. */
const LAB_OF: Readonly<Record<LabKey, typeof labCueSheet>> = { "Mod+Shift+G": labCueSheet, "Mod+Shift+H": labCommons, "Mod+Shift+D": labZoomOut };

/** The lab keys the shell keeps now: each one's lab is on and the key still runs its lab's command (not moved in Settings › Shortcuts). */
export const labKeysOn = computed<LabKey[]>(() => {
  const list = activeBindings.value;
  return LAB_KEYS.filter((k) => LAB_OF[k].value && dispatchFor(canonical(k, shortcutOs), list, shortcutOs).kind === "default");
});

/** The lab keys a frame of `appId` forwards: those kept now, less the ones that app keeps for itself. */
export function labKeysFor(appId: string, on: readonly LabKey[] = labKeysOn.peek()): LabKey[] {
  return on.filter((k) => !APPS_KEEP[k].includes(appId));
}

/** Tell a frame that just got its `init` (every new document) which lab keys to forward; nothing is sent when there are none. */
export function postLabKeysTo(ctx: FrameCtx): void {
  const keys = labKeysFor(ctx.appId);
  if (keys.length) post(ctx, { type: "shell.keys", keys });
}

/** A forwarded lab key: run its lab's command, as the shell's own handler does for the same press (frame/Frame.tsx). */
export function runLabKey(combo: LabKey): boolean {
  if (!labKeysOn.peek().includes(combo)) return false;
  if (paletteOpen.peek() || launcherOpen.peek() || layoutEditPhase.peek() !== "off") return false;
  runCommandSoon(LAB_KEY_COMMAND[combo]);
  return true;
}

let dispose: (() => void) | null = null;
/** Hear forwarded lab keys and keep every frame told which ones to forward. Idempotent; called once by Frame.tsx. */
export function wireLabKeys(): () => void {
  if (dispose) return dispose;
  // Only from an app the shell asked: a frame of an app that keeps the key never forwards it, and one that sends it anyway is ignored.
  handleCentrally("shell.labkey", (ctx, msg) => { if (labKeysFor(ctx.appId).includes(msg.combo)) runLabKey(msg.combo); });
  // Every new document starts with no listener: it hears the list right behind its `init`.
  const offReady = onFrameReady(postLabKeysTo);
  let before: readonly LabKey[] = [];
  const off = effect(() => {
    const now = labKeysOn.value;
    const prev = before;
    before = now;
    for (const c of allFrames()) {
      if (!c.ready) continue;
      const was = labKeysFor(c.appId, prev);
      const keys = labKeysFor(c.appId, now);
      // A frame hears only a change of its own list: told the new list, or an empty one when it had some and now has none.
      if (keys.length !== was.length || keys.some((k, i) => k !== was[i])) post(c, { type: "shell.keys", keys });
    }
  });
  dispose = () => { off(); offReady(); dispose = null; };
  return dispose;
}
