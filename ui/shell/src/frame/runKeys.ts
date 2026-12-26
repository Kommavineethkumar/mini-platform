// The shell's run keys from inside an app frame: Workspace 1..9, Make a stack and (on Windows and Linux) F11 for full screen.
// Keyboard focus in an app frame keeps every key from the shell's window, so the shell's own handler (frame/Frame.tsx, state/
// shortcuts.ts) never sees them there. As for the lab keys (frame/labKeys.ts) the shell tells each frame which of them it keeps
// (`shell.runkeys {keys}`, right behind `init` and again when the list changes) and the frame's SDK runtime forwards only those
// (`shell.run {key}`, its name only; sdk/js/src/shellKeys.ts `installRunKeys`).
//
// The keys that travel are the ones the person has now. A key still on its default goes by name (`keys`); one the person moved in
// Settings › Shortcuts goes as a chord (`chords`: the physical key and the four modifiers, `runChordOf`), and the list is sent
// again whenever a binding changes, to the frames that are open. An app's own keys are never taken (RUN_KEYS_KEEP, RUN_CHORDS_KEEP).
// A forwarded key runs the same command the key runs in the shell, under the same rules, and only when the frame that sent it is
// the one the person is using: on screen, with the keyboard in it, in a window that is in use (`frameHasKeyboard`).
import { markActed } from "@mini/kit";
import { computed, effect } from "@preact/signals";
import * as MINI from "@mini/types/appIds";
import { RUN_KEYS, type RunChord, type RunKey } from "@mini/types/shellKeys";
import { f11IsFullScreen, fullScreen, fullScreenAvailable } from "../state/fullScreen";
import { launcherOpen } from "../state/launcher";
import { phase as layoutEditPhase } from "../state/layoutEdit";
import { activeBindings, isReopenKey, recordingChord, runBinding, shortcutOs, shortcutPrefs, tapKeyRun } from "../state/shortcuts";
import { BARS_PICKER, CALM_VIEW, LAST_APP, NEXT_APP, NEXT_SPACE, PREV_APP, PREV_SPACE, REOPEN_PANE, SAY_COMMAND_KEY, SIDEBAR_GO, SWITCH_APPS, TOAST_GO, TRAIL_BACK, TRAIL_FORWARD, WIDGET_GLANCE, WORKSPACE_JUMPS, canonical, dispatchFor, isAppKey, platformKeys, runChordOf, spaceGoCommand, workspaceGoCommand } from "../state/shortcutsModel";
import { SPACE_JUMPS } from "../state/spacesModel";
import { shellStageMode } from "../state/stageMode";
import { visibleFrames } from "../state/frames";
import { postDesktop } from "../state/occlusion";
import { desktopWindowId } from "../state/popWindows";
import { isRuntimeWindow, paletteOpen, windowAttended, windowMode } from "../state/store";
import { allFrames, handleCentrally, onFrameReady, post, type FrameCtx } from "./bridge";
import { pageKeyed } from "./pageBack";

/** The names a native web page gives the default keys of Back to the last app and Go to the sidebar. App frames are told them as chords (CHORD_COMMANDS). */
const PAGE_NAMES: Readonly<Partial<Record<RunKey, string>>> = { "Ctrl+`": LAST_APP, "Ctrl+Shift+`": SIDEBAR_GO };

/** The command a run key runs (state/shortcutsModel.ts `platformKeys`; frame/fullScreenCommands.ts), or null for a name that is none. */
export function runKeyCommand(key: RunKey): string | null {
  if (key === "F11") return "toggleFullScreen";
  if (PAGE_NAMES[key]) return PAGE_NAMES[key];
  if (key === "Ctrl+Mod+N" || key === "Mod+Shift+S") return "makeStack";
  const n = Number(key.slice(key.indexOf("+") + 1));
  return n >= 1 && n <= WORKSPACE_JUMPS ? workspaceGoCommand(n) : null;
}

const MAC_KEYS = RUN_KEYS.filter((k) => k.startsWith("Ctrl+") && !PAGE_NAMES[k]);
const OTHER_KEYS = RUN_KEYS.filter((k) => k.startsWith("Alt+") || k === "Mod+Shift+S");
const DIGIT_KEYS = RUN_KEYS.filter((k) => /\d$/.test(k));

/**
 * Apps that use a run key for themselves keep it: the shell never asks their frames to forward it. Found by reading every
 * app's own keys (apps/*): the Terminal hands Ctrl+digit and Alt+digit to the program it runs, and Capital switches section
 * with Alt+1..9 (apps/capital/src/shortcuts.ts).
 */
export const RUN_KEYS_KEEP: Readonly<Record<string, readonly RunKey[]>> = {
  [MINI.terminal]: DIGIT_KEYS,
  [MINI.capital]: RUN_KEYS.filter((k) => k.startsWith("Alt+")),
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

/**
 * Moving between the open apps and into the sidebar, to a notification, and Widgets at a glance: to an app frame they always travel as a chord, on their default key too. An app built with an
 * older SDK knows no name for them, and a chord needs none.
 */
const CHORD_COMMANDS: readonly string[] = [LAST_APP, NEXT_APP, PREV_APP, BARS_PICKER, CALM_VIEW, SWITCH_APPS, TRAIL_BACK, TRAIL_FORWARD, SAY_COMMAND_KEY, SIDEBAR_GO, TOAST_GO, WIDGET_GLANCE, REOPEN_PANE, PREV_SPACE, NEXT_SPACE, ...Array.from({ length: SPACE_JUMPS }, (_, i) => spaceGoCommand(i + 1))];

/** The commands a run key may run: the jumps to workspace 1..9, Make a stack, the open apps, the sidebar, a notification and Widgets at a glance (F11 is not a binding). */
const RUN_COMMANDS: ReadonlySet<string> = new Set(["makeStack", ...CHORD_COMMANDS, ...Array.from({ length: WORKSPACE_JUMPS }, (_, i) => workspaceGoCommand(i + 1))]);

/**
 * May this command's key travel from an app frame? The ones above on any key, and every key the person gave by hand: to one of their own
 * commands or any other row of the bar, to an app, or to a command they moved. A key they chose works wherever they type, or it is no
 * shortcut; the app still has first claim to it (its runtime forwards only what the app left alone).
 */
const travels = (cmd: string): boolean => RUN_COMMANDS.has(cmd) || (!isAppKey(cmd) && (/^(row|open):/.test(cmd) || shortcutPrefs.value.overrides[cmd]?.key != null));

/**
 * The chords the person has moved a run command to, that a frame may take (`runChordOf`), in a fixed order: each is the key of
 * its action now, not another action's. A command still on its default key is not here: that key goes by name (`runKeysOn`), save
 * for the ones that always go as one (CHORD_COMMANDS).
 */
const boundChords = computed<(RunChord & { cmd: string })[]>(() => {
  const list = activeBindings.value;
  const defaults = platformKeys(shortcutOs);
  const out: (RunChord & { cmd: string })[] = [];
  for (const b of list) {
    if (b.slot !== "key" || !travels(b.cmd)) continue;
    if (!CHORD_COMMANDS.includes(b.cmd) && b.chord === canonical(defaults[b.cmd] ?? "", shortcutOs)) continue;
    const d = dispatchFor(b.chord, list, shortcutOs);
    const chord = d.kind === "run" && d.cmd === b.cmd ? runChordOf(b.chord, shortcutOs) : null;
    if (chord) out.push({ ...chord, cmd: b.cmd });
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
});
const plain = (l: readonly (RunChord & { cmd: string })[]): RunChord[] => l.map(({ cmd, ...c }) => (cmd === TOAST_GO ? { ...c, toast: true } : c));
export const runChordsOn = computed<RunChord[]>(() => plain(boundChords.value));

/** What a window of its own (PopWindow.tsx) runs of these keys: into its sidebar or to a notification of its own, and back. The others act on the main window's workspaces and apps. */
export const WINDOW_RUN_COMMANDS: ReadonlySet<string> = new Set([SIDEBAR_GO, TOAST_GO]);
/** The keys and chords this window asks its app frames for. */
const frameKeysOn = computed<RunKey[]>(() => (isRuntimeWindow ? [] : runKeysOn.value));
const frameChordsOn = computed<RunChord[]>(() => (isRuntimeWindow ? plain(boundChords.value.filter((c) => WINDOW_RUN_COMMANDS.has(c.cmd))) : runChordsOn.value));

/**
 * Chords an app keeps for itself even when the person moved a run command onto one: the Terminal hands every Ctrl and Alt key to
 * the program it runs, Capital switches section with Alt+1..9 (apps/capital/src/shortcuts.ts). Ctrl+` and Ctrl+Shift+` are the exception: to
 * a terminal the first is only another way to type Ctrl+Space and the second is nothing, and a Terminal you could not leave by key would
 * be a dead end. Ctrl+Shift+, (to a notification) is nothing to a terminal either.
 */
/** Reopen on its own key: a tab's in the apps that have tabs, and in a web page. */
const reopensTab = (c: RunChord): boolean => isReopenKey(c.key);
export const RUN_CHORDS_KEEP: Readonly<Record<string, (c: RunChord) => boolean>> = {
  [MINI.browser]: reopensTab,
  [MINI.editor]: reopensTab,
  [MINI.terminal]: (c) => !(c.code === "Backquote" && c.ctrl && !c.alt && !c.meta) && !(c.code === "Comma" && c.shift && !c.alt),
  [MINI.capital]: (c) => c.alt && !c.ctrl && !c.meta && !c.shift && /^Digit[1-9]$/.test(c.code),
};

/** The moved chords a frame of `appId` forwards: those kept now, less the ones that app keeps for itself. */
export function runChordsFor(appId: string, on: readonly RunChord[] = frameChordsOn.peek()): RunChord[] {
  const keep = RUN_CHORDS_KEEP[appId];
  return keep ? on.filter((c) => !keep(c)) : [...on];
}

/** The run keys a frame of `appId` forwards: those kept now (and F11 where it is the key), less the ones that app keeps for itself. */
export function runKeysFor(appId: string, on: readonly RunKey[] = frameKeysOn.peek()): RunKey[] {
  const keep = RUN_KEYS_KEEP[appId] ?? [];
  const all: RunKey[] = f11IsFullScreen() && !isRuntimeWindow ? [...on, "F11"] : [...on];
  return all.filter((k) => !keep.includes(k));
}

/** Tell a frame that just got its `init` (every new document) which run keys to forward. */
export function postRunKeysTo(ctx: FrameCtx): void {
  const keys = runKeysFor(ctx.appId);
  const chords = runChordsFor(ctx.appId);
  if (keys.length || chords.length) post(ctx, chords.length ? { type: "shell.runkeys", keys, chords } : { type: "shell.runkeys", keys });
}

/** Is `ctx` the frame the person is using: on screen, with the keyboard in it, in a window that is in use? A frame that is parked
 * (another workspace, another tab), behind, or beside the one with the keyboard cannot run a shell command. */
export function frameHasKeyboard(ctx: FrameCtx): boolean {
  if (!visibleFrames.peek().has(ctx.itemId) || !windowAttended()) return false;
  return (document.activeElement as { contentWindow?: Window | null } | null)?.contentWindow === ctx.win;
}

/** What a command's name means now: the command of a default or moved run chord as it is bound at this moment, null for none. */
function commandOfName(key: string): string | null {
  if (key === "F11") return "toggleFullScreen";
  const chord = canonical(key, shortcutOs);
  const d = chord ? dispatchFor(chord, activeBindings.peek(), shortcutOs) : null;
  return d?.kind === "run" && travels(d.cmd) ? d.cmd : null;
}

/** A forwarded run key: run its command, as the shell's own handler does for the same press. False when it waits or is not ours to run. */
export function runRunKey(key: string): boolean {
  if (recordingChord.peek() || paletteOpen.peek() || launcherOpen.peek() || layoutEditPhase.peek() !== "off") return false;
  if (key === "F11") {
    // F11 is also the way out, so it is never refused for the launcher strip while the window is full screen.
    if (!f11IsFullScreen() || !(fullScreen.peek() || fullScreenAvailable(shellStageMode.peek() === "launcher-strip"))) return false;
  } else if (!(runKeysOn.peek() as readonly string[]).includes(key) && !runChordsOn.peek().some((c) => c.key === key || c.key === canonical(key, shortcutOs))) return false;
  const cmd = commandOfName(key);
  if (!cmd) return false;
  // A row can do real work, so a frame's word is not enough: the person has to have just pressed something.
  if (cmd.startsWith("row:") && navigator.userActivation?.isActive === false) return false;
  markActed();
  runBinding(cmd);
  tapKeyRun(cmd);
  return true;
}

/** The last press of the sidebar's or the notification's key came from a native web page: going back means giving it the keyboard again (frame/sidebarKey.ts, toastKey.ts). */
let fromPage = false;
export const tookFromPage = (): boolean => { const was = fromPage; fromPage = false; return was; };

/**
 * A run key pressed in a native web page, by the name the page gave it. Going to another app or workspace hides the page, and on Linux
 * the hidden page kept the keyboard: the next press went nowhere. So this window's shell takes it.
 */
export function runPageRunKey(key: string): boolean {
  const cmd = commandOfName(key);
  const here = cmd !== null && WINDOW_RUN_COMMANDS.has(cmd);
  fromPage = here;
  pageKeyed();
  if (!runRunKey(key)) { fromPage = false; return false; }
  const win = windowMode.kind === "main" ? "main" : here ? desktopWindowId() : undefined;
  if (win && cmd !== "toggleFullScreen" && cmd !== "makeStack") postDesktop({ type: "runtime.focus", windowId: win });
  return true;
}

/** The names a native web page gives a run key by itself (mini-desktop's page script); every other chord has to be told to it. */
const PAGE_KNOWS: ReadonlySet<string | null> = new Set([...(shortcutOs === "mac" ? [...MAC_KEYS, "Ctrl+Mod+N"] : OTHER_KEYS), "F11", ...Object.keys(PAGE_NAMES)].map((k) => canonical(k, shortcutOs)));
/** The run keys the person moved, for this window's native web pages to listen for: the desktop hands them on (`{type:"pageKeys"}`). */
export const pageKeysOn = computed<RunChord[]>(() => runChordsOn.value.filter((c) => !PAGE_KNOWS.has(c.key) && !reopensTab(c)));

/** Every name a frame of `appId` was told: its default keys and the chords it was sent. */
const namesFor = (appId: string): string[] => [...runKeysFor(appId), ...runChordsFor(appId).map((c) => c.key)];

let dispose: (() => void) | null = null;
/** Hear forwarded run keys and keep every frame told which ones to forward. Idempotent; called once by Frame.tsx. */
export function wireRunKeys(): () => void {
  if (dispose) return dispose;
  // Only from an app the shell asked: a frame of an app that keeps the key never forwards it, and one that sends it anyway is ignored.
  handleCentrally("shell.run", (ctx, msg) => { if (frameHasKeyboard(ctx) && namesFor(ctx.appId).includes(msg.key)) runRunKey(msg.key); });
  const offReady = onFrameReady(postRunKeysTo);
  let before: readonly RunKey[] = [];
  let beforeChords: readonly RunChord[] = [];
  const off = effect(() => {
    const now = frameKeysOn.value;
    const nowChords = frameChordsOn.value;
    const prev = before;
    const prevChords = beforeChords;
    before = now;
    beforeChords = nowChords;
    for (const c of allFrames()) {
      if (!c.ready) continue;
      const was = runKeysFor(c.appId, prev);
      const keys = runKeysFor(c.appId, now);
      const wasChords = runChordsFor(c.appId, prevChords);
      const chords = runChordsFor(c.appId, nowChords);
      const same = keys.length === was.length && keys.every((k, i) => k === was[i]) && JSON.stringify(chords) === JSON.stringify(wasChords);
      if (!same) post(c, chords.length ? { type: "shell.runkeys", keys, chords } : { type: "shell.runkeys", keys });
    }
  });
  let toldPages: string | null = null;
  const offPages = effect(() => {
    const keys = pageKeysOn.value;
    const told = JSON.stringify(keys);
    if (told === toldPages) return;
    toldPages = told;
    postDesktop({ type: "pageKeys", keys });
  });
  dispose = () => { off(); offPages(); offReady(); dispose = null; };
  return dispose;
}
