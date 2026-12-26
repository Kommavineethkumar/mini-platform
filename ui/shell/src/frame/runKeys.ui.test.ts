// @vitest-environment happy-dom
// The shell's run keys from inside an app frame (frame/runKeys.ts): Workspace 1..9, Make a stack and F11. The shell tells each
// frame which of them to forward (`shell.runkeys`) and runs what a frame forwards under the shell's own rules: not while a
// key is being recorded, the palette or launcher is open, or the layout editor is on; never a key the person moved; and
// never an app's own (the Terminal's and Capital's Alt+digit). A key the person moved is forwarded too, as the chord it now is.
// Only the frame that has the keyboard is heard: a hidden, background or other-workspace frame cannot run a command. The real
// shell bridge; only the command runner is mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RUN_KEYS, type RunChord, type RunKey } from "@mini/types/shellKeys";
import { launcher } from "../state/launcher";
import { phase as layoutEditPhase } from "../state/layoutEdit";
import { recordingChord, shortcutOs, shortcutPrefs } from "../state/shortcuts";
import { LAST_APP, SIDEBAR_GO, BARS_PICKER, CALM_VIEW, SWITCH_APPS, TRAIL_BACK, TRAIL_FORWARD, EMPTY_PREFS, WORKSPACE_JUMPS, assign, canonical, platformKeys, workspaceGoCommand } from "../state/shortcutsModel";
import { visibleFrames } from "../state/frames";
import { paletteOpen, palettePress } from "../state/store";
import { markReady, registerFrame } from "./bridge";
import { pageKeysOn, runPageRunKey, RUN_KEYS_KEEP, runChordsFor, runKeyCommand, runKeysFor, wireRunKeys } from "./runKeys";

const run = vi.hoisted(() => vi.fn((_name: string) => true));
vi.mock("./commandsLoader", async (orig) => ({ ...(await orig<Record<string, unknown>>()), runCommandSoon: run }));

const HOST = "http://127.0.0.1:7410";
const TERMINAL = "dev.mini.terminal";
const CAPITAL = "dev.mini.capital";
const NOTES = "dev.mini.notes";
const mac = shortcutOs === "mac";
const jump = (n: number): RunKey => (mac ? `Ctrl+${n}` : `Alt+${n}`) as RunKey;
const STACK: RunKey = mac ? "Ctrl+Mod+N" : "Mod+Shift+S";
const makeStackCmd = "makeStack";
/** Back to the last app: to an app frame it always travels as a chord. */
const LAST: RunChord = { key: mac ? "Ctrl+`" : "Mod+`", code: "Backquote", ctrl: true, alt: false, shift: false, meta: false };
/** So does the key into the sidebar and back. */
const SIDE: RunChord = { ...LAST, key: mac ? "Ctrl+Shift+`" : "Mod+Shift+`", shift: true };
/** And the key to the newest notification. */
const TOAST: RunChord = { key: "Mod+Shift+,", code: "Comma", ctrl: !mac, alt: false, shift: true, meta: mac, toast: true };
/** And the key that brings back a closed pane, save where it is a tab's. */
const REOPEN: RunChord = { key: "Mod+Shift+T", code: "KeyT", ctrl: !mac, alt: false, shift: true, meta: mac };
/** "Switch apps", Back and Forward travel as chords as well, to every app but the one whose program they belong to. */
const TRAVEL: ReadonlySet<string> = new Set([BARS_PICKER, CALM_VIEW, SWITCH_APPS, TRAIL_BACK, TRAIL_FORWARD].map((c) => canonical(platformKeys(shortcutOs)[c] ?? "", shortcutOs) ?? ""));
const rest = (list: readonly RunChord[]) => list.filter((c) => !TRAVEL.has(c.key));
/** The chords beside those. */
const moved = (list: readonly RunChord[] | undefined) => list?.filter((c) => !TRAVEL.has(c.key) && c.key !== REOPEN.key && c.key !== LAST.key && c.key !== SIDE.key && c.key !== TOAST.key);
const regs: { unregister(): void }[] = [];
type Desktop = Window & { __MINI__?: { desktop?: boolean; platform?: string } };

// A stand-in for the iframe element (happy-dom loads no frames): the shell reads only `contentWindow` of the focused element.
const frames: HTMLElement[] = [];
/** A frame of `appId`. By default it is on screen and has the keyboard, as a frame the person is typing in does. */
function recorder(appId: string, itemId = `${appId}-1`, opts: { shown?: boolean; keyboard?: boolean } = {}) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const el = document.createElement("div");
  el.tabIndex = 0;
  Object.defineProperty(el, "contentWindow", { value: win });
  document.body.append(el);
  frames.push(el);
  if (opts.shown !== false) visibleFrames.value = new Set([...visibleFrames.value, itemId]);
  if (opts.keyboard !== false) el.focus();
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return {
    ctx: r.ctx,
    focus: () => { el.focus(); },
    lists: () => got.filter((m) => m.type === "shell.runkeys").map((m) => m.keys as RunKey[]),
    chords: () => got.filter((m) => m.type === "shell.runkeys").map((m) => (m.chords ?? []) as RunChord[]),
    press: (key: unknown) => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "shell.run", key }, source: win as unknown as MessageEventSource, origin: HOST })); },
  };
}

beforeEach(() => {
  (window as Desktop).__MINI__ = undefined;
  paletteOpen.value = false; launcher.hide(); recordingChord.value = false; shortcutPrefs.value = EMPTY_PREFS;
  run.mockClear();
  wireRunKeys();
});
afterEach(() => {
  regs.splice(0).forEach((r) => { r.unregister(); });
  frames.splice(0).forEach((f) => { f.remove(); });
  visibleFrames.value = new Set();
  vi.restoreAllMocks();
  (window as Desktop).__MINI__ = undefined;
  paletteOpen.value = false; launcher.hide(); recordingChord.value = false; shortcutPrefs.value = EMPTY_PREFS;
});

describe("which run keys a frame forwards", () => {
  it("every name maps to the command the shell's own key runs", () => {
    for (let n = 1; n <= WORKSPACE_JUMPS; n++) {
      expect(runKeyCommand(`Ctrl+${n}` as RunKey)).toBe(workspaceGoCommand(n));
      expect(runKeyCommand(`Alt+${n}` as RunKey)).toBe(workspaceGoCommand(n));
    }
    expect(runKeyCommand("Ctrl+Mod+N")).toBe("makeStack");
    expect(runKeyCommand("Mod+Shift+S")).toBe("makeStack");
    expect(runKeyCommand("F11")).toBe("toggleFullScreen");
    expect(RUN_KEYS.every((k) => runKeyCommand(k))).toBe(true);
  });

  it("an ordinary app is told this platform's jumps and stack, and no other platform's", () => {
    const keys = runKeysFor(NOTES);
    expect(keys).toEqual([...Array.from({ length: 9 }, (_, i) => jump(i + 1)), STACK]);
  });

  it("F11 is told only on Windows and Linux in the desktop app", () => {
    expect(runKeysFor(NOTES)).not.toContain("F11");
    (window as Desktop).__MINI__ = { desktop: true, platform: "macos" };
    expect(runKeysFor(NOTES)).not.toContain("F11");
    (window as Desktop).__MINI__ = { desktop: true, platform: "windows" };
    expect(runKeysFor(NOTES)).toContain("F11");
    (window as Desktop).__MINI__ = { desktop: true, platform: "linux" };
    expect(runKeysFor(NOTES)).toContain("F11");
  });

  it("the Terminal and Capital keep the digit keys they use themselves", () => {
    expect(RUN_KEYS_KEEP[TERMINAL]?.every((k) => /\d$/.test(k))).toBe(true);
    expect(runKeysFor(TERMINAL)).toEqual([STACK]);
    expect(runKeysFor(CAPITAL).includes(jump(1))).toBe(mac);
    expect(runKeysFor(CAPITAL)).toContain(STACK);
  });

  it("a key moved away in Settings › General › Shortcuts is no longer forwarded by its old name, and a frame hears the change", () => {
    const notes = recorder(NOTES);
    const before = notes.lists().length;
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, workspaceGoCommand(3), "key", "Mod+Shift+Y", { os: shortcutOs, hyper: false }) };
    expect(runKeysFor(NOTES)).not.toContain(jump(3));
    expect(runKeysFor(NOTES)).toContain(jump(2));
    expect(notes.lists().length).toBe(before + 1);
    expect(notes.lists().at(-1)).not.toContain(jump(3));
  });

  it("the chord it moved to is forwarded as what its press looks like, and follows a change made while the frame is open", () => {
    const notes = recorder(NOTES);
    expect(moved(runChordsFor(NOTES))).toEqual([]);
    expect(moved(notes.chords().at(-1))).toEqual([]);
    const o = { os: shortcutOs, hyper: false };
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, workspaceGoCommand(3), "key", "Mod+Shift+Y", o) };
    const y: RunChord = { key: "Mod+Shift+Y", code: "KeyY", ctrl: !mac, alt: false, shift: true, meta: mac };
    expect(moved(runChordsFor(NOTES))).toEqual([y]);
    expect(moved(notes.chords().at(-1))).toEqual([y]);
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign(shortcutPrefs.value.overrides, makeStackCmd, "key", "Mod+Alt+J", o) };
    expect(moved(notes.chords().at(-1))?.map((c) => c.key)).toEqual(["Mod+Alt+J", "Mod+Shift+Y"]);
    expect(notes.lists().at(-1)).not.toContain(STACK);
    shortcutPrefs.value = EMPTY_PREFS; // back to the defaults: the names again, and no chords
    expect(moved(notes.chords().at(-1))).toEqual([]);
    expect(notes.lists().at(-1)).toContain(jump(3));
    expect(notes.lists().at(-1)).toContain(STACK);
  });

  it("a key taken off an action is forwarded by no name at all", () => {
    const notes = recorder(NOTES);
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, makeStackCmd, "key", null, { os: shortcutOs, hyper: false }) };
    expect(runKeysFor(NOTES)).not.toContain(STACK);
    expect(moved(runChordsFor(NOTES))).toEqual([]);
    expect(moved(notes.chords().at(-1))).toEqual([]);
  });

  it("a chord no frame may take (a bare key, Hyper) is never forwarded, and the Terminal is told none", () => {
    const o = { os: shortcutOs, hyper: false };
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign(assign({}, workspaceGoCommand(1), "key", "G", o), workspaceGoCommand(2), "key", "Hyper+K", o) };
    expect(moved(runChordsFor(NOTES))).toEqual([]);
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, workspaceGoCommand(1), "key", "Mod+Shift+Y", o) };
    expect(moved(runChordsFor(NOTES))).toHaveLength(1);
    expect(moved(runChordsFor(TERMINAL))).toEqual([]);
  });

  it("Back to the last app, Go to the sidebar and Go to the notification go to every app on their own keys, the Terminal too, and follow a move", () => {
    const o = { os: shortcutOs, hyper: false };
    for (const id of [NOTES, CAPITAL]) expect(rest(runChordsFor(id))).toEqual([TOAST, REOPEN, SIDE, LAST]);
    // Where the key opens a closed tab, it stays the app's, and a web page's.
    for (const id of [TERMINAL, "dev.mini.browser", "dev.mini.editor"]) expect(rest(runChordsFor(id))).toEqual([TOAST, SIDE, LAST]);
    expect(pageKeysOn.value.map((c) => c.key)).not.toContain(REOPEN.key);
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, LAST_APP, "key", "Mod+Shift+Y", o) };
    expect(rest(runChordsFor(NOTES)).map((c) => c.key)).toEqual([TOAST.key, REOPEN.key, "Mod+Shift+Y", SIDE.key]);
    expect(runChordsFor(TERMINAL)).toEqual([TOAST, SIDE]); // any other key is the program's
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, LAST_APP, "key", null, o) };
    expect(rest(runChordsFor(NOTES))).toEqual([TOAST, REOPEN, SIDE]);
  });

  it("Switch apps, Back and Forward work from inside an app, and stay the program's in the Terminal", () => {
    expect(runChordsFor(NOTES).filter((c) => TRAVEL.has(c.key))).toHaveLength(5);
    expect(runChordsFor(TERMINAL).some((c) => TRAVEL.has(c.key))).toBe(false);
    recorder(NOTES).press(canonical(platformKeys(shortcutOs)[TRAIL_BACK] ?? "", shortcutOs));
    expect(run.mock.calls.map((c) => c[0])).toEqual([TRAIL_BACK]);
  });

  it("Capital still keeps Alt+digit, whether it is a default or a chord the person moved a jump to", () => {
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, workspaceGoCommand(1), "key", "Alt+5", { os: shortcutOs, hyper: false }) };
    const alt = runChordsFor(NOTES).some((c) => c.key === "Alt+5");
    expect(alt).toBe(!mac); // Alt alone is a command key off a Mac only
    expect(runChordsFor(CAPITAL).some((c) => c.key === "Alt+5")).toBe(false);
  });

  it("a new document hears its list right behind its init", () => {
    const late = recorder(NOTES, "n-late");
    expect(late.lists()).toEqual([runKeysFor(NOTES)]);
    markReady(late.ctx);
    expect(late.lists()).toHaveLength(2);
  });
});

describe("a forwarded run key", () => {
  it("goes back to the last app from inside the Terminal", () => {
    const f = recorder(TERMINAL);
    f.press(LAST.key);
    expect(run.mock.calls.map((c) => c[0])).toEqual([LAST_APP]);
  });

  it("goes back to the last app from a native web page, by the name the page gives the key, until the key is moved", () => {
    const posted: string[] = [];
    vi.stubGlobal("ipc", { postMessage: (m: string) => { posted.push(m); } });
    (window as Desktop).__MINI__ = { desktop: true, platform: "linux" };
    expect(runPageRunKey("Ctrl+`")).toBe(true);
    expect(run.mock.calls.map((c) => c[0])).toEqual([LAST_APP]);
    // The page is hidden now: the window takes the keyboard from it. Make a stack stays on the page.
    expect(posted.map((m) => JSON.parse(m))).toEqual([{ type: "runtime.focus", windowId: "main" }]);
    expect(runPageRunKey(STACK)).toBe(true);
    expect(posted).toHaveLength(1);
    // Into the sidebar: the window takes the keyboard as well.
    expect(runPageRunKey("Ctrl+Shift+`")).toBe(true);
    expect(run.mock.calls.at(-1)?.[0]).toBe(SIDEBAR_GO);
    expect(posted).toHaveLength(2);
    vi.unstubAllGlobals();
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, LAST_APP, "key", "Mod+Shift+Y", { os: shortcutOs, hyper: false }) };
    expect(runPageRunKey("Ctrl+`")).toBe(false);
  });

  it("tells the native web pages a key the person moved, and runs it by that name; the default keys they know themselves", () => {
    const posted: string[] = [];
    vi.stubGlobal("ipc", { postMessage: (m: string) => { posted.push(m); } });
    (window as Desktop).__MINI__ = { desktop: true, platform: "linux" };
    const told = () => posted.splice(0).map((m) => JSON.parse(m)).filter((m) => m.type === "pageKeys").map((m) => rest(m.keys).map((c: RunChord) => c.key));
    // The key to a notification is a default a page does not know (as are Switch apps, Back and Forward): it is told with the moved ones.
    expect(rest(pageKeysOn.value)).toEqual([TOAST]);
    const o = { os: shortcutOs, hyper: false };
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, SIDEBAR_GO, "key", "Mod+Shift+Y", o) };
    expect(told()).toEqual([[TOAST.key, "Mod+Shift+Y"]]);
    expect(runPageRunKey("Mod+Shift+Y")).toBe(true);
    expect(run.mock.calls.map((c) => c[0])).toEqual([SIDEBAR_GO]);
    expect(runPageRunKey("Ctrl+Shift+`")).toBe(false);
    expect(told()).toEqual([]);
    // Onto another run key's default: a page names that one already.
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, SIDEBAR_GO, "key", jump(4), o) };
    expect(told()).toEqual([[TOAST.key]]);
    expect(runPageRunKey(jump(4))).toBe(true);
    expect(run.mock.calls.at(-1)?.[0]).toBe(SIDEBAR_GO);
    shortcutPrefs.value = EMPTY_PREFS;
    vi.unstubAllGlobals();
  });

  it("runs the command, as the shell's own key does", () => {
    const f = recorder(NOTES);
    f.press(jump(3));
    f.press(STACK);
    expect(run.mock.calls.map((c) => c[0])).toEqual([workspaceGoCommand(3), "makeStack"]);
  });

  it("carries every key the person gave by hand: to one of their own commands, an app, or a command of Mini's they moved", () => {
    const f = recorder(NOTES), o = { os: shortcutOs, hyper: false };
    let keys = assign({}, "row:own:plan-a-meeting", "key", "Mod+Shift+K", o);
    keys = assign(keys, "toggleSidebar", "key", "Mod+Alt+J", o);
    keys = assign(keys, `app:${NOTES}/preview`, "key", "Mod+Shift+U", o); // the app's own: never the shell's to take
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: keys };
    expect(moved(f.chords().at(-1))?.map((c) => c.key)).toEqual(["Mod+Alt+J", "Mod+Shift+K"]);
    f.press("Mod+Alt+J");
    expect(run.mock.calls.map((c) => c[0])).toEqual(["toggleSidebar"]);
    expect(palettePress.value).toBeNull();
    // A row can do real work: a frame that only says so, with no press of the person's behind it, runs nothing.
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { userActivation: { isActive: false } }));
    f.press("Mod+Shift+K");
    expect(palettePress.value).toBeNull();
    vi.unstubAllGlobals();
    f.press("Mod+Shift+K");
    expect(palettePress.value).toBe("own:plan-a-meeting");
    palettePress.value = null; paletteOpen.value = false;
  });

  it("runs the command a moved chord now belongs to, and no longer the one it used to", () => {
    const f = recorder(NOTES);
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, workspaceGoCommand(3), "key", "Mod+Shift+Y", { os: shortcutOs, hyper: false }) };
    f.press("Mod+Shift+Y");
    f.press(jump(3)); // its old key: the shell no longer runs it from a frame
    expect(run.mock.calls.map((c) => c[0])).toEqual([workspaceGoCommand(3)]);
    run.mockClear();
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, workspaceGoCommand(3), "key", "Mod+Shift+U", { os: shortcutOs, hyper: false }) };
    f.press("Mod+Shift+Y"); // moved again meanwhile: the earlier name is not told any more
    expect(run).not.toHaveBeenCalled();
  });

  it("takes a default key that the person gave to another jump by what it does now", () => {
    const f = recorder(NOTES);
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, workspaceGoCommand(5), "key", jump(3), { os: shortcutOs, hyper: false }) };
    f.press(jump(3));
    expect(run.mock.calls.map((c) => c[0])).toEqual([workspaceGoCommand(5)]);
  });

  it("is ignored from an app that never was told it, and for a name that is not a run key", () => {
    const t = recorder(TERMINAL);
    t.press(jump(2));
    const n = recorder(NOTES);
    n.press("Mod+K");
    n.press(42);
    n.press(mac ? "Alt+2" : "Ctrl+2"); // the other platform's key
    expect(run).not.toHaveBeenCalled();
  });

  it("is ignored from a hidden frame, a background frame and a frame of another workspace, whatever it was told", () => {
    const parked = recorder(NOTES, "n-parked", { shown: false, keyboard: true });
    parked.press(jump(1)); // parked (another workspace, another tab): not on screen, even if the browser still has focus on it
    const front = recorder(NOTES, "n-front", { keyboard: false });
    front.press(jump(1)); // on screen, but the keyboard is elsewhere (a side pane, a tool)
    const notes = recorder(NOTES, "n-keys", { keyboard: false });
    const other = recorder(NOTES, "n-other");
    notes.press(jump(1)); // on screen, and another frame has the keyboard
    other.press(jump(2));
    expect(run.mock.calls.map((c) => c[0])).toEqual([workspaceGoCommand(2)]);
    run.mockClear();
    notes.focus(); // the person moves into it: it is heard now
    notes.press(jump(1));
    expect(run.mock.calls.map((c) => c[0])).toEqual([workspaceGoCommand(1)]);
  });

  it("is ignored from a hidden frame that sends a moved chord as well", () => {
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, workspaceGoCommand(3), "key", "Mod+Shift+Y", { os: shortcutOs, hyper: false }) };
    recorder(NOTES, "n-parked", { shown: false }).press("Mod+Shift+Y");
    expect(run).not.toHaveBeenCalled();
  });

  it("is ignored while the window is not the one the person is using", () => {
    const f = recorder(NOTES);
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    f.press(jump(1));
    expect(run).not.toHaveBeenCalled();
  });

  it("waits while a key is being recorded, the palette or launcher is open, or the layout editor is on", () => {
    const f = recorder(NOTES);
    recordingChord.value = true; f.press(jump(1)); recordingChord.value = false;
    paletteOpen.value = true; f.press(jump(1)); paletteOpen.value = false;
    launcher.show(); f.press(jump(1)); launcher.hide();
    layoutEditPhase.value = "editing" as never; f.press(jump(1)); layoutEditPhase.value = "off";
    expect(run).not.toHaveBeenCalled();
    f.press(jump(1));
    expect(run).toHaveBeenCalledWith(workspaceGoCommand(1));
  });

  it("F11 toggles full screen only where it is the key, and not for the launcher strip", () => {
    (window as Desktop).__MINI__ = { desktop: true, platform: "windows" };
    const f = recorder(NOTES);
    f.press("F11");
    expect(run).toHaveBeenCalledWith("toggleFullScreen");
    run.mockClear();
    (window as Desktop).__MINI__ = { desktop: true, platform: "macos" };
    f.press("F11");
    expect(run).not.toHaveBeenCalled();
  });
});
