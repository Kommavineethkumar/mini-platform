// The shell's run keys from inside an app frame: Workspace 1..9, Make a stack and (on Windows and Linux) F11 for full screen.
// Keyboard focus in an app frame keeps every key from the shell's window, so the shell's own handler (frame/Frame.tsx, state/
// shortcuts.ts) never sees them there. As for the lab keys (frame/labKeys.ts) the shell tells each frame which of them it keeps
// (`shell.runkeys {keys}`, right behind `init` and again when the list changes) and the frame's SDK runtime forwards only those
// (`shell.run {key}`, its name only; sdk/js/src/shellKeys.ts `installRunKeys`).
//
// Only this platform's default keys travel. A key the person moved in Settings › Shortcuts is not forwarded (it is the shell's
// only while the shell's own window has the keyboard), and neither is one an app uses for itself (RUN_KEYS_KEEP).
// A forwarded key runs the same command the key runs in the shell, under the same rules.
import { computed, effect } from "@preact/signals";
import { RUN_KEYS, isRunKey, type RunKey } from "@mini/types/shellKeys";
import { f11IsFullScreen, fullScreen, fullScreenAvailable } from "../state/fullScreen";
import { launcherOpen } from "../state/launcher";
import { phase as layoutEditPhase } from "../state/layoutEdit";
import { activeBindings, recordingChord, shortcutOs, tapKeyRun } from "../state/shortcuts";
import { WORKSPACE_JUMPS, canonical, dispatchFor, workspaceGoCommand } from "../state/shortcutsModel";
import { shellStageMode } from "../state/stageMode";
import { paletteOpen } from "../state/store";
import { allFrames, handleCentrally, onFrameReady, post, type FrameCtx } from "./bridge";
import { runCommandSoon } from "./commandsLoader";

/** The command a run key runs (state/shortcutsModel.ts `platformKeys`; frame/fullScreenCommands.ts), or null for a name that is none. */
export function runKeyCommand(key: RunKey): string | null {
  if (key === "F11") return "toggleFullScreen";
  if (key === "Ctrl+Mod+N" || key === "Mod+Shift+S") return "makeStack";
  const n = Number(key.slice(key.indexOf("+") + 1));
  return n >= 1 && n <= WORKSPACE_JUMPS ? workspaceGoCommand(n) : null;
}

const MAC_KEYS = RUN_KEYS.filter((k) => k.startsWith("Ctrl+"));
const OTHER_KEYS = RUN_KEYS.filter((k) => k.startsWith("Alt+") || k === "Mod+Shift+S");
const DIGIT_KEYS = RUN_KEYS.filter((k) => /\d$/.test(k));

/**
 * Apps that use a run key for themselves keep it: the shell never asks their frames to forward it. Found by reading every
 * app's own keys (apps/*): the Terminal hands Ctrl+digit and Alt+digit to the program it runs, and Capital switches section
 * with Alt+1..9 (apps/capital/src/shortcuts.ts).
 */
export const RUN_KEYS_KEEP: Readonly<Record<string, readonly RunKey[]>> = {
  "dev.mini.terminal": DIGIT_KEYS,
  "dev.mini.capital": RUN_KEYS.filter((k) => k.startsWith("Alt+")),
};

/** This platform's run keys the shell keeps now: each still runs its command (not moved in Settings › Shortcuts). F11 is added per frame. */
export const runKeysOn = computed<RunKey[]>(() => {
  const list = activeBindings.value;
  const mine = shortcutOs === "mac" ? [...MAC_KEYS, "Ctrl+Mod+N" as const] : OTHER_KEYS;
  return mine.filter((k) => {
    const d = dispatchFor(canonical(k, shortcutOs), list, shortcutOs);
    return d.kind === "run" && d.cmd === runKeyCommand(k);
  });
});

/** The run keys a frame of `appId` forwards: those kept now (and F11 where it is the key), less the ones that app keeps for itself. */
export function runKeysFor(appId: string, on: readonly RunKey[] = runKeysOn.peek()): RunKey[] {
  const keep = RUN_KEYS_KEEP[appId] ?? [];
  const all: RunKey[] = f11IsFullScreen() ? [...on, "F11"] : [...on];
  return all.filter((k) => !keep.includes(k));
}

/** Tell a frame that just got its `init` (every new document) which run keys to forward. */
export function postRunKeysTo(ctx: FrameCtx): void {
  const keys = runKeysFor(ctx.appId);
  if (keys.length) post(ctx, { type: "shell.runkeys", keys });
}

/** A forwarded run key: run its command, as the shell's own handler does for the same press. False when it waits or is not ours to run. */
export function runRunKey(key: RunKey): boolean {
  if (recordingChord.peek() || paletteOpen.peek() || launcherOpen.peek() || layoutEditPhase.peek() !== "off") return false;
  if (key === "F11") {
    // F11 is also the way out, so it is never refused for the launcher strip while the window is full screen.
    if (!f11IsFullScreen() || !(fullScreen.peek() || fullScreenAvailable(shellStageMode.peek() === "launcher-strip"))) return false;
  } else if (!runKeysOn.peek().includes(key)) return false;
  const cmd = runKeyCommand(key);
  if (!cmd) return false;
  runCommandSoon(cmd);
  tapKeyRun(cmd);
  return true;
}

let dispose: (() => void) | null = null;
/** Hear forwarded run keys and keep every frame told which ones to forward. Idempotent; called once by Frame.tsx. */
export function wireRunKeys(): () => void {
  if (dispose) return dispose;
  // Only from an app the shell asked: a frame of an app that keeps the key never forwards it, and one that sends it anyway is ignored.
  handleCentrally("shell.run", (ctx, msg) => { if (isRunKey(msg.key) && runKeysFor(ctx.appId).includes(msg.key)) runRunKey(msg.key); });
  const offReady = onFrameReady(postRunKeysTo);
  let before: readonly RunKey[] = [];
  const off = effect(() => {
    const now = runKeysOn.value;
    const prev = before;
    before = now;
    for (const c of allFrames()) {
      if (!c.ready) continue;
      const was = runKeysFor(c.appId, prev);
      const keys = runKeysFor(c.appId, now);
      if (keys.length !== was.length || keys.some((k, i) => k !== was[i])) post(c, { type: "shell.runkeys", keys });
    }
  });
  dispose = () => { off(); offReady(); dispose = null; };
  return dispose;
}
