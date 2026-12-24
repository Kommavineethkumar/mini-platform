import { describe, expect, it } from "vitest";
import { RECENT_ACTS, RUN_KEYS, TOAST_EVENT, isRecentAct, isRunChord, isRunKey, runChordMatches, runKeyOf, type RunChord } from "@mini/types/shellKeys";
import { installRecentsListener, installRunKeys } from "../src/shellKeys";

const mods = { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
const k = (code: string, over: Partial<KeyboardEvent> = {}) => ({ code, key: "", ...mods, ...over });

describe("runKeyOf", () => {
  it("names the workspace jumps by the physical digit: Ctrl+1..9 on a Mac, Alt+1..9 elsewhere", () => {
    expect(runKeyOf(k("Digit3", { ctrlKey: true }), true)).toBe("Ctrl+3");
    expect(runKeyOf(k("Digit3", { altKey: true }), false)).toBe("Alt+3");
    expect(runKeyOf(k("Digit3", { altKey: true }), true)).toBeNull();
    expect(runKeyOf(k("Digit3", { ctrlKey: true }), false)).toBeNull();
    expect(runKeyOf(k("Digit0", { ctrlKey: true }), true)).toBeNull();
  });
  it("names Make a stack and F11 for their platforms only", () => {
    expect(runKeyOf(k("KeyN", { ctrlKey: true, metaKey: true }), true)).toBe("Ctrl+Mod+N");
    expect(runKeyOf(k("KeyS", { ctrlKey: true, shiftKey: true }), false)).toBe("Mod+Shift+S");
    expect(runKeyOf(k("KeyS", { metaKey: true, shiftKey: true }), true)).toBeNull();
    expect(runKeyOf(k("F11"), false)).toBe("F11");
    expect(runKeyOf(k("F11"), true)).toBeNull();
    expect(runKeyOf(k("F11", { shiftKey: true }), false)).toBeNull();
  });
  it("names Back to the last app and Go to the sidebar the same on every platform, by the key and not by what it types", () => {
    for (const mac of [true, false]) {
      expect(runKeyOf(k("Backquote", { ctrlKey: true }), mac)).toBe("Ctrl+`");
      expect(runKeyOf(k("Backquote", { ctrlKey: true, shiftKey: true }), mac)).toBe("Ctrl+Shift+`");
      expect(runKeyOf(k("Backquote"), mac)).toBeNull();
      expect(runKeyOf(k("Backquote", { metaKey: true }), mac)).toBeNull();
      expect(runKeyOf(k("Backquote", { ctrlKey: true, altKey: true }), mac)).toBeNull();
    }
  });
  it("does not take a digit with extra modifiers (Ctrl+Alt is AltGr on Windows)", () => {
    expect(runKeyOf(k("Digit3", { altKey: true, ctrlKey: true }), false)).toBeNull();
    expect(runKeyOf(k("Digit3", { altKey: true, shiftKey: true }), false)).toBeNull();
    expect(runKeyOf(k("Digit3", { altKey: true, metaKey: true }), false)).toBeNull();
  });
  it("validates names", () => {
    for (const n of RUN_KEYS) expect(isRunKey(n)).toBe(true);
    expect(isRunKey("Alt+0")).toBe(false);
    expect(isRunKey(3)).toBe(false);
    expect(RECENT_ACTS.every(isRecentAct)).toBe(true);
    expect(isRecentAct("open")).toBe(false);
  });
});

function fakeDoc() {
  const handlers = new Map<string, (e: KeyboardEvent) => void>();
  const seen: KeyboardEvent[] = [];
  const win = {
    addEventListener: (t: string, f: (e: KeyboardEvent) => void) => { handlers.set(t, f); },
    removeEventListener: (t: string) => { handlers.delete(t); },
    dispatchEvent: (e: KeyboardEvent) => { seen.push(e); return true; },
    KeyboardEvent: class { constructor(public type: string, init: object) { Object.assign(this, init); } },
  };
  return { doc: { defaultView: win } as unknown as Document, handlers, seen };
}

describe("installRunKeys", () => {
  const setup = (keys: Parameters<typeof installRunKeys>[2], mac: boolean) => {
    const posts: { type: string; payload: Record<string, unknown> }[] = [];
    const f = fakeDoc();
    const stop = installRunKeys({ post: (type, payload) => { posts.push({ type, payload }); } }, f.doc, keys, { mac });
    const press = (code: string, over: Partial<KeyboardEvent> = {}) => {
      let prevented = false;
      const e = { isTrusted: true, defaultPrevented: false, isComposing: false, repeat: false, key: "", code, ...mods, ...over,
        getModifierState: () => false, preventDefault() { prevented = true; } } as unknown as KeyboardEvent;
      f.handlers.get("keydown")?.(e);
      return prevented;
    };
    return { posts, press, stop, handlers: f.handlers };
  };
  it("forwards a kept key by name only and keeps the browser from also running it", () => {
    const s = setup(["Alt+3"], false);
    expect(s.press("Digit3", { altKey: true })).toBe(true);
    expect(s.posts).toEqual([{ type: "shell.run", payload: { key: "Alt+3" } }]);
  });
  it("leaves a key the shell did not keep, an app-claimed key, a repeat and a synthetic key alone", () => {
    const s = setup(["Alt+3"], false);
    expect(s.press("Digit4", { altKey: true })).toBe(false);
    expect(s.press("Digit3", { altKey: true, defaultPrevented: true })).toBe(false);
    expect(s.press("Digit3", { altKey: true, isTrusted: false })).toBe(false);
    expect(s.press("Digit3", { altKey: true, isComposing: true })).toBe(false);
    expect(s.posts).toEqual([]);
    expect(s.press("Digit3", { altKey: true, repeat: true })).toBe(true);
    expect(s.posts).toEqual([]);
  });
  it("leaves AltGr alone", () => {
    const s = setup(["Alt+3"], false);
    const e = { isTrusted: true, defaultPrevented: false, isComposing: false, repeat: false, key: "", code: "Digit3", ...mods, altKey: true,
      getModifierState: (m: string) => m === "AltGraph", preventDefault() { throw new Error("prevented"); } } as unknown as KeyboardEvent;
    s.handlers.get("keydown")?.(e);
    expect(s.posts).toEqual([]);
  });
  it("installs nothing for an empty list and stops on request", () => {
    expect(setup([], true).handlers.size).toBe(0);
    const s = setup(["Ctrl+2"], true);
    expect(s.handlers.size).toBe(1);
    s.stop();
    expect(s.handlers.size).toBe(0);
  });
});

const chord = (key: string, code: string, over: Partial<RunChord> = {}): RunChord => ({ key, code, ctrl: false, alt: false, shift: false, meta: false, ...over });

describe("a run chord the person moved", () => {
  const y = chord("Mod+Shift+Y", "KeyY", { ctrl: true, shift: true });
  it("matches the physical key with exactly its modifiers", () => {
    expect(runChordMatches(k("KeyY", { ctrlKey: true, shiftKey: true }), y)).toBe(true);
    expect(runChordMatches(k("KeyY", { ctrlKey: true }), y)).toBe(false);
    expect(runChordMatches(k("KeyY", { ctrlKey: true, shiftKey: true, altKey: true }), y)).toBe(false);
    expect(runChordMatches(k("KeyU", { ctrlKey: true, shiftKey: true }), y)).toBe(false);
  });
  it("is read from the shell's message only when it is well formed", () => {
    expect(isRunChord(y)).toBe(true);
    for (const bad of [null, "Mod+K", {}, { ...y, code: "" }, { ...y, ctrl: "yes" }, { ...y, key: 3 }, { ...y, key: "x".repeat(41) }, { ...y, code: "x".repeat(25) }]) expect(isRunChord(bad)).toBe(false);
  });
  it("is forwarded by its name only, with the default keys still working beside it", () => {
    const posts: { type: string; payload: Record<string, unknown> }[] = [];
    const f = fakeDoc();
    installRunKeys({ post: (type, payload) => { posts.push({ type, payload }); } }, f.doc, ["Alt+2"], { mac: false, chords: [y] });
    const press = (code: string, over: Partial<KeyboardEvent> = {}) => {
      let prevented = false;
      f.handlers.get("keydown")?.({ isTrusted: true, defaultPrevented: false, isComposing: false, repeat: false, key: "", code, ...mods, ...over,
        getModifierState: () => false, preventDefault() { prevented = true; } } as unknown as KeyboardEvent);
      return prevented;
    };
    expect(press("KeyY", { ctrlKey: true, shiftKey: true })).toBe(true);
    expect(press("Digit2", { altKey: true })).toBe(true);
    expect(press("Digit3", { altKey: true })).toBe(false);
    expect(press("KeyY", { ctrlKey: true, shiftKey: true, defaultPrevented: true })).toBe(false);
    expect(posts).toEqual([{ type: "shell.run", payload: { key: "Mod+Shift+Y" } }, { type: "shell.run", payload: { key: "Alt+2" } }]);
  });
  it("asks the app for a notification of its own first, and tells the shell only when there is none", () => {
    const posts: unknown[] = [], asked: string[] = [];
    const f = fakeDoc();
    let shows = true;
    Object.assign(f.doc.defaultView as object, {
      CustomEvent: class { constructor(public type: string, init: object) { Object.assign(this, init); } },
      dispatchEvent: (e: Event) => { asked.push(e.type); return !(shows && e.type === TOAST_EVENT); },
    });
    installRunKeys({ post: (type, payload) => { posts.push({ type, payload }); } }, f.doc, [], { mac: false, chords: [{ ...y, toast: true }, chord("Mod+Shift+U", "KeyU", { ctrl: true, shift: true })] });
    const press = (code: string) => f.handlers.get("keydown")?.({ isTrusted: true, defaultPrevented: false, isComposing: false, repeat: false, key: "", code, ...mods, ctrlKey: true, shiftKey: true, getModifierState: () => false, preventDefault() {} } as unknown as KeyboardEvent);
    press("KeyY");
    expect(posts).toEqual([]);
    shows = false;
    press("KeyY"); press("KeyU");
    expect(posts).toEqual([{ type: "shell.run", payload: { key: "Mod+Shift+Y" } }, { type: "shell.run", payload: { key: "Mod+Shift+U" } }]);
    expect(asked).toEqual([TOAST_EVENT, TOAST_EVENT]);
  });
  it("installs for a list of chords alone", () => {
    const f = fakeDoc();
    installRunKeys({ post: () => {} }, f.doc, [], { mac: false, chords: [y] });
    expect(f.handlers.size).toBe(1);
  });
});

describe("installRecentsListener", () => {
  it("turns the shell's recents steps into the key events the Browser's own list already reads", () => {
    const f = fakeDoc();
    const stop = installRecentsListener(f.doc);
    const run = (act: string) => stop.run(act);
    run("next"); run("back"); run("release"); run("cancel");
    const got = f.seen as unknown as { type: string; key: string; ctrlKey: boolean; shiftKey: boolean }[];
    expect(got.map((e) => [e.type, e.key, e.ctrlKey, e.shiftKey])).toEqual([
      ["keydown", "Tab", true, false], ["keydown", "Tab", true, true], ["keyup", "Control", false, false], ["keydown", "Escape", true, false],
    ]);
    expect(() => run("bogus")).not.toThrow();
    expect(f.seen.length).toBe(4);
  });
});
