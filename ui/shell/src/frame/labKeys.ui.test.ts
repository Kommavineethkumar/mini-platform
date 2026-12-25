// @vitest-environment happy-dom
// The cue sheet's ⌘⇧G, the Commons' ⌘⇧H and Zoom out to the desk's ⌘⇧D from inside an app frame (frame/labKeys.ts): the shell tells
// each frame which of them to forward (`shell.keys`), only while the key's lab is on and only the ones its app does not use for itself
// (the Terminal and the Editor keep ⌘⇧G, their Find; the Terminal and the Agent keep ⌘⇧D); a forwarded key runs its lab's command under the shell's own rules. The real shell bridge, and a
// real SDK frame at the end; only the command runner is mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMini } from "@mini/sdk";
import { LAB_KEYS } from "@mini/types/shellKeys";
import { labCommons, labCueSheet, labZoomOut } from "../state/labSignals";
import { phase as layoutEditPhase } from "../state/layoutEdit";
import { shortcutOs, shortcutPrefs } from "../state/shortcuts";
import { DEFAULT_KEYS, EMPTY_PREFS, assign } from "../state/shortcutsModel";
import { paletteOpen } from "../state/store";
import { markReady, post, registerFrame } from "./bridge";
import { COMMONS_SHORTCUT, COMMONS_TOGGLE } from "./commonsCommands";
import { CUE_GO, CUE_SHORTCUT } from "./cueSheetCommands";
import { APPS_KEEP, LAB_KEY_COMMAND, labKeysFor, wireLabKeys } from "./labKeys";
import { ZOOM_SHORTCUT, ZOOM_TOGGLE } from "./zoomCommands";

const run = vi.hoisted(() => vi.fn((_name: string) => true));
vi.mock("./commandsLoader", async (orig) => ({ ...(await orig<Record<string, unknown>>()), runCommandSoon: run }));

const HOST = "http://127.0.0.1:7410";
const TERMINAL = "dev.mini.terminal";
const EDITOR = "dev.mini.editor";
const NOTES = "dev.mini.notes";
const off = () => { labCueSheet.value = false; labCommons.value = false; labZoomOut.value = false; paletteOpen.value = false; shortcutPrefs.value = EMPTY_PREFS; };
const tick = () => new Promise((r) => setTimeout(r, 0));
const regs: { unregister(): void }[] = [];

function recorder(appId: string, itemId = `${appId}-1`) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return {
    ctx: r.ctx,
    lists: () => got.filter((m) => m.type === "shell.keys").map((m) => m.keys),
    /** The frame forwards a lab key, as its SDK runtime would. */
    press: (combo: string) => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "shell.labkey", combo }, source: win as unknown as MessageEventSource, origin: "null" })); },
  };
}

beforeEach(() => {
  off();
  run.mockClear();
  wireLabKeys();
});
afterEach(() => {
  regs.splice(0).forEach((r) => { r.unregister(); });
  off();
});

describe("which keys a frame forwards", () => {
  it("are the shell's own default keys for their labs' commands", () => {
    expect([...LAB_KEYS]).toEqual([CUE_SHORTCUT, COMMONS_SHORTCUT, ZOOM_SHORTCUT]);
    expect(LAB_KEY_COMMAND).toEqual({ [CUE_SHORTCUT]: CUE_GO, [COMMONS_SHORTCUT]: COMMONS_TOGGLE, [ZOOM_SHORTCUT]: ZOOM_TOGGLE });
    expect(DEFAULT_KEYS[CUE_GO]).toBe(CUE_SHORTCUT);
    expect(DEFAULT_KEYS[COMMONS_TOGGLE]).toBe(COMMONS_SHORTCUT);
    expect(DEFAULT_KEYS[ZOOM_TOGGLE]).toBe(ZOOM_SHORTCUT);
  });

  it("the Terminal and the Editor keep ⌘⇧G for their Find; nobody keeps ⌘⇧H; the Terminal and the Agent keep ⌘⇧D", () => {
    expect(APPS_KEEP).toEqual({ "Mod+Shift+G": [TERMINAL, EDITOR], "Mod+Shift+H": [], "Mod+Shift+D": [TERMINAL, "dev.mini.agent"] });
    expect(labKeysFor(TERMINAL, ["Mod+Shift+G", "Mod+Shift+H"])).toEqual(["Mod+Shift+H"]);
    expect(labKeysFor(EDITOR, ["Mod+Shift+G"])).toEqual([]);
    expect(labKeysFor(NOTES, ["Mod+Shift+G", "Mod+Shift+H"])).toEqual(["Mod+Shift+G", "Mod+Shift+H"]);
  });

  it("⌘⇧D reaches the shell from the Editor, the Browser and the Canvas, whose own key is ⌘D, and never from the apps that use it", () => {
    for (const id of [EDITOR, "dev.mini.browser", "dev.mini.canvas"]) expect(labKeysFor(id, [ZOOM_SHORTCUT])).toEqual([ZOOM_SHORTCUT]);
    const [notes, editor] = [recorder(NOTES), recorder(EDITOR)];
    const keep = APPS_KEEP[ZOOM_SHORTCUT].map((id) => recorder(id));
    labZoomOut.value = true;
    expect(notes.lists()).toEqual([[ZOOM_SHORTCUT]]);
    expect(editor.lists()).toEqual([[ZOOM_SHORTCUT]]);
    expect(keep.map((f) => f.lists())).toEqual([[], []]);
    keep.forEach((f) => { f.press(ZOOM_SHORTCUT); });
    expect(run).not.toHaveBeenCalled();
    editor.press(ZOOM_SHORTCUT);
    expect(run).toHaveBeenLastCalledWith(ZOOM_TOGGLE);
    labZoomOut.value = false;
    expect(editor.lists()).toEqual([[ZOOM_SHORTCUT], []]);
    run.mockClear();
    editor.press(ZOOM_SHORTCUT);
    expect(run).not.toHaveBeenCalled();
  });

  it("with every lab off, no frame is told anything", () => {
    const notes = recorder(NOTES);
    expect(notes.lists()).toEqual([]);
    labCommons.value = true; labCommons.value = false;
    expect(notes.lists()).toEqual([[COMMONS_SHORTCUT], []]);
  });

  it("follows each lab, and each frame hears only a change of its own list", () => {
    const notes = recorder(NOTES);
    const term = recorder(TERMINAL);
    const editor = recorder(EDITOR);
    labCueSheet.value = true;
    expect(notes.lists()).toEqual([[CUE_SHORTCUT]]);
    expect(term.lists()).toEqual([]); // the Terminal's Find keeps ⌘⇧G
    expect(editor.lists()).toEqual([]);
    labCommons.value = true;
    expect(notes.lists().at(-1)).toEqual([CUE_SHORTCUT, COMMONS_SHORTCUT]);
    expect(term.lists()).toEqual([[COMMONS_SHORTCUT]]);
    expect(editor.lists()).toEqual([[COMMONS_SHORTCUT]]);
    labCueSheet.value = false;
    expect(notes.lists().at(-1)).toEqual([COMMONS_SHORTCUT]);
    expect(term.lists()).toEqual([[COMMONS_SHORTCUT]]); // nothing changed for it
    labCommons.value = false;
    expect(notes.lists().at(-1)).toEqual([]);
    expect(term.lists().at(-1)).toEqual([]);
  });

  it("a new document hears its list right behind its init, only while there is one", () => {
    expect(recorder(NOTES, "n-off").lists()).toEqual([]);
    labCueSheet.value = true;
    const late = recorder(NOTES, "n-late");
    expect(late.lists()).toEqual([[CUE_SHORTCUT]]);
    markReady(late.ctx); // a reload: the new document hears again
    expect(late.lists()).toEqual([[CUE_SHORTCUT], [CUE_SHORTCUT]]);
    expect(recorder(TERMINAL, "t-late").lists()).toEqual([]);
  });

  it("a key moved away in Settings › General › Shortcuts is no longer forwarded", () => {
    labCueSheet.value = true;
    const notes = recorder(NOTES);
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, CUE_GO, "key", "Mod+Shift+Y", { os: shortcutOs, hyper: false }) };
    expect(notes.lists()).toEqual([[CUE_SHORTCUT], []]);
    shortcutPrefs.value = EMPTY_PREFS;
    expect(notes.lists()).toEqual([[CUE_SHORTCUT], [], [CUE_SHORTCUT]]);
  });
});

describe("a forwarded key", () => {
  it("runs its lab's command only while that lab is on", () => {
    const notes = recorder(NOTES);
    notes.press(CUE_SHORTCUT);
    expect(run).not.toHaveBeenCalled();
    labCueSheet.value = true;
    notes.press(CUE_SHORTCUT);
    expect(run).toHaveBeenLastCalledWith(CUE_GO);
    notes.press(COMMONS_SHORTCUT);
    expect(run).toHaveBeenCalledTimes(1); // the Commons is off
    labCommons.value = true;
    notes.press(COMMONS_SHORTCUT);
    expect(run).toHaveBeenLastCalledWith(COMMONS_TOGGLE);
  });

  it("is ignored from an app that keeps it, and anything else by that name is dropped", () => {
    labCueSheet.value = true; labCommons.value = true;
    const term = recorder(TERMINAL);
    term.press(CUE_SHORTCUT);
    expect(run).not.toHaveBeenCalled();
    term.press("Mod+K");
    expect(run).not.toHaveBeenCalled();
    term.press(COMMONS_SHORTCUT);
    expect(run).toHaveBeenCalledWith(COMMONS_TOGGLE);
  });

  it("does nothing while the command bar is open or the layout editor has the keys, as in the shell", () => {
    labCueSheet.value = true;
    const notes = recorder(NOTES);
    paletteOpen.value = true;
    notes.press(CUE_SHORTCUT);
    paletteOpen.value = false;
    layoutEditPhase.value = "editing";
    notes.press(CUE_SHORTCUT);
    layoutEditPhase.value = "off";
    expect(run).not.toHaveBeenCalled();
    notes.press(CUE_SHORTCUT);
    expect(run).toHaveBeenCalledWith(CUE_GO);
  });
});

describe("with a real SDK frame", () => {
  it.each([
    { name: "the meeting plan", lab: labCueSheet, key: "G", go: CUE_GO },
    { name: "the desk", lab: labZoomOut, key: "D", go: ZOOM_TOGGLE },
  ])("the press in the app reaches the shell only while the lab is on: $name", async ({ lab, key, go }) => {
    const appListeners = new Set<(d: unknown, fromParent: boolean) => void>();
    const win = { postMessage: (m: unknown) => { queueMicrotask(() => appListeners.forEach((cb) => { cb(m, true); })); } } as unknown as Window;
    const init = { hostUrl: HOST, token: "tok_0123456789abcdef", app: { id: NOTES, version: "1.0.0" }, view: { id: "main", instance: "i1", slot: "pane" }, context: { workspace: "local:ws" }, settings: {}, theme: "light" };
    const r = registerFrame({
      itemId: "sdk-notes", appId: NOTES, win, hostOrigin: HOST,
      handler: (msg) => { if (msg.type === "hello") { post(r.ctx, { type: "init", ...init }); markReady(r.ctx); } },
    });
    regs.push(r);
    const mini = createMini({
      bridge: {
        parent: { postMessage: (m) => { window.dispatchEvent(new MessageEvent("message", { data: m, source: win as unknown as MessageEventSource, origin: "null" })); } },
        isTop: false,
        listen: (cb) => { appListeners.add(cb); return () => { appListeners.delete(cb); }; },
      },
      fetch: async () => new Response("{}"),
      // This test's document, with its window named as an app frame's document names its own.
      document: new Proxy(document, { get: (t, k) => { if (k === "defaultView") return window; const v = Reflect.get(t, k, t); return typeof v === "function" ? v.bind(t) : v; } }),
      root: { classList: { toggle: () => {} }, style: { setProperty: () => {}, removeProperty: () => {} }, setAttribute: () => {}, removeAttribute: () => {} } as never,
    });
    await mini.ready();
    // A press in the app's document, as the person makes it (a script's press is never forwarded).
    const press = () => {
      const e = new KeyboardEvent("keydown", { key, code: `Key${key}`, metaKey: shortcutOs === "mac", ctrlKey: shortcutOs !== "mac", shiftKey: true, bubbles: true, cancelable: true });
      Object.defineProperty(e, "isTrusted", { get: () => true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(press()).toBe(false); // the lab is off: the key is the app's
    lab.value = true;
    await tick(); await tick();
    expect(press()).toBe(true);
    await tick(); await tick();
    expect(run).toHaveBeenCalledWith(go);
    lab.value = false;
    await tick(); await tick();
    run.mockClear();
    expect(press()).toBe(false);
    await tick(); await tick();
    expect(run).not.toHaveBeenCalled();
  });
});
