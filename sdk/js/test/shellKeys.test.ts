import { describe, expect, it } from "vitest";
import { SHELL_KEYS, hyperCodeOf, isGlideAct, isGlideChord, isHyperCode, isShellKey, shellKeyOf } from "@mini/types/shellKeys";
import { installGlideKeys, installShellKeys } from "../src/shellKeys";

type Key = Partial<KeyboardEvent> & { key: string };
const setup = (mac: boolean) => {
  const posts: { type: string; payload: Record<string, unknown> }[] = [];
  const handlers = new Map<string, (e: KeyboardEvent) => void>();
  const doc = { defaultView: {
    addEventListener: (t: string, f: (e: KeyboardEvent) => void) => { handlers.set(t, f); },
    removeEventListener: (t: string) => { handlers.delete(t); },
  } } as unknown as Document;
  const stop = installShellKeys({ post: (type, payload) => { posts.push({ type, payload }); } }, doc, { mac });
  const press = (k: Key) => {
    let prevented = false;
    const e = { isTrusted: true, defaultPrevented: false, isComposing: false, repeat: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...k,
      preventDefault() { prevented = true; } } as unknown as KeyboardEvent;
    handlers.get("keydown")?.(e);
    return prevented;
  };
  return { posts, handlers, stop, press };
};

describe("shellKeyOf", () => {
  it("names the reserved combos with the platform's modifier", () => {
    expect(shellKeyOf({ key: "k", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, true)).toBe("Mod+K");
    expect(shellKeyOf({ key: "k", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false }, false)).toBe("Mod+K");
    expect(shellKeyOf({ key: "k", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false }, true)).toBeNull();
    expect(shellKeyOf({ key: "A", metaKey: true, ctrlKey: false, altKey: false, shiftKey: true }, true)).toBe("Mod+Shift+A");
    // ⇧⌘K is its own combo (the bar for the whole window with labs.bar), so a frame can tell it from ⌘K.
    expect(shellKeyOf({ key: "K", metaKey: true, ctrlKey: false, altKey: false, shiftKey: true }, true)).toBe("Mod+Shift+K");
    expect(shellKeyOf({ key: "K", metaKey: false, ctrlKey: true, altKey: false, shiftKey: true }, false)).toBe("Mod+Shift+K");
    expect(shellKeyOf({ key: "a", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, true)).toBeNull();
    expect(shellKeyOf({ key: ",", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, true)).toBe("Mod+,");
    expect(shellKeyOf({ key: "k", metaKey: true, ctrlKey: false, altKey: true, shiftKey: false }, true)).toBeNull();
    expect(shellKeyOf({ key: "w", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, true)).toBeNull();
  });
  it("accepts only the table's names", () => {
    for (const k of SHELL_KEYS) expect(isShellKey(k)).toBe(true);
    expect(isShellKey("Mod+W")).toBe(false);
    expect(isShellKey(1)).toBe(false);
  });
});

describe("hyperCodeOf", () => {
  const all = { metaKey: true, ctrlKey: true, altKey: true, shiftKey: true };
  it("names a Hyper chord by its physical key only when all four modifiers are held", () => {
    expect(hyperCodeOf({ code: "KeyS", ...all })).toBe("KeyS");
    expect(hyperCodeOf({ code: "Digit1", ...all })).toBe("Digit1");
    expect(hyperCodeOf({ code: "KeyS", ...all, altKey: false })).toBeNull();
    expect(hyperCodeOf({ code: "MetaLeft", ...all })).toBeNull();
    expect(hyperCodeOf({ code: "", ...all })).toBeNull();
    expect(isHyperCode("Key S")).toBe(false);
  });
});

describe("installShellKeys", () => {
  it("forwards a Hyper chord as shell.hyper with its code and keeps it from the page", () => {
    const { posts, press } = setup(true);
    expect(press({ key: "Í", code: "KeyS", metaKey: true, ctrlKey: true, altKey: true, shiftKey: true })).toBe(true);
    expect(press({ key: "Meta", code: "MetaLeft", metaKey: true, ctrlKey: true, altKey: true, shiftKey: true })).toBe(false);
    expect(posts).toEqual([{ type: "shell.hyper", payload: { code: "KeyS" } }]);
  });
  it("forwards a reserved combo by name only and keeps it from the page", () => {
    const { posts, press, stop, handlers } = setup(true);
    expect(press({ key: "k", metaKey: true })).toBe(true);
    expect(posts).toEqual([{ type: "shell.key", payload: { combo: "Mod+K" } }]);
    stop();
    expect(handlers.size).toBe(0);
  });
  it("leaves ordinary keys, keys the app took, synthetic and composing presses alone", () => {
    const { posts, press } = setup(false);
    expect(press({ key: "k" })).toBe(false);
    expect(press({ key: "k", ctrlKey: true, defaultPrevented: true })).toBe(false);
    expect(press({ key: "k", ctrlKey: true, isTrusted: false })).toBe(false);
    expect(press({ key: "k", ctrlKey: true, isComposing: true })).toBe(false);
    expect(press({ key: "k", metaKey: true })).toBe(false);
    expect(posts).toEqual([]);
  });
  it("sends one message for a held key", () => {
    const { posts, press } = setup(true);
    press({ key: "k", metaKey: true });
    expect(press({ key: "k", metaKey: true, repeat: true })).toBe(true);
    expect(posts.length).toBe(1);
  });
  it("does nothing without a window", () => {
    expect(() => installShellKeys({ post() {} }, {} as Document)()).not.toThrow();
  });
});

// Glide (the shell's lab `labs.glide`): the frame forwards Control+Tab only while the shell says the lab is on.
describe("installGlideKeys", () => {
  const setupGlide = () => {
    const posts: { type: string; payload: Record<string, unknown> }[] = [];
    const handlers = new Map<string, { f: (e: KeyboardEvent) => void; capture: boolean }>();
    const doc = { defaultView: {
      addEventListener: (t: string, f: (e: KeyboardEvent) => void, capture?: boolean) => { handlers.set(t, { f, capture: capture === true }); },
      removeEventListener: (t: string) => { handlers.delete(t); },
    } } as unknown as Document;
    const stop = installGlideKeys({ post: (type, payload) => { posts.push({ type, payload }); } }, doc);
    const fire = (type: "keydown" | "keyup", k: Key) => {
      const seen = { prevented: false, stopped: false };
      const e = { isTrusted: true, defaultPrevented: false, isComposing: false, repeat: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...k,
        preventDefault() { seen.prevented = true; }, stopPropagation() { seen.stopped = true; } } as unknown as KeyboardEvent;
      handlers.get(type)?.f(e);
      return seen;
    };
    const blur = () => handlers.get("blur")?.f({} as KeyboardEvent);
    return { posts, handlers, stop, fire, blur };
  };

  it("the chord is Control+Tab, never with Command or Alt", () => {
    expect(isGlideChord({ key: "Tab", ctrlKey: true, metaKey: false, altKey: false })).toBe(true);
    expect(isGlideChord({ key: "Tab", ctrlKey: true, metaKey: true, altKey: false })).toBe(false);
    expect(isGlideChord({ key: "Tab", ctrlKey: true, metaKey: false, altKey: true })).toBe(false);
    expect(isGlideChord({ key: "Tab", ctrlKey: false, metaKey: false, altKey: false })).toBe(false);
    expect(["next", "back", "release"].every(isGlideAct)).toBe(true);
    expect(isGlideAct("open")).toBe(false);
    expect(isGlideAct(undefined)).toBe(false);
  });

  it("forwards Tab and Shift+Tab with Control held, and keeps them from the app", () => {
    const { posts, fire, handlers } = setupGlide();
    // Before the app's own handlers: a terminal or an editor takes Tab and stops it.
    expect(handlers.get("keydown")?.capture).toBe(true);
    expect(fire("keydown", { key: "Tab", ctrlKey: true })).toEqual({ prevented: true, stopped: true });
    expect(fire("keydown", { key: "Tab", ctrlKey: true, shiftKey: true })).toEqual({ prevented: true, stopped: true });
    expect(posts).toEqual([{ type: "shell.glide", payload: { act: "next" } }, { type: "shell.glide", payload: { act: "back" } }]);
  });

  it("a held Tab is one move, and stays with the shell", () => {
    const { posts, fire } = setupGlide();
    fire("keydown", { key: "Tab", ctrlKey: true });
    expect(fire("keydown", { key: "Tab", ctrlKey: true, repeat: true })).toEqual({ prevented: true, stopped: true });
    expect(posts).toHaveLength(1);
  });

  it("leaves every other key alone: plain Tab, Control with another key, a system switcher's chord, a script's event", () => {
    const { posts, fire } = setupGlide();
    const untouched = { prevented: false, stopped: false };
    expect(fire("keydown", { key: "Tab" })).toEqual(untouched);
    expect(fire("keydown", { key: "Tab", shiftKey: true })).toEqual(untouched);
    expect(fire("keydown", { key: "c", ctrlKey: true })).toEqual(untouched);
    expect(fire("keydown", { key: "Tab", ctrlKey: true, metaKey: true })).toEqual(untouched);
    expect(fire("keydown", { key: "Tab", ctrlKey: true, altKey: true })).toEqual(untouched);
    expect(fire("keydown", { key: "Tab", ctrlKey: true, isTrusted: false } as Key)).toEqual(untouched);
    expect(fire("keydown", { key: "Tab", ctrlKey: true, isComposing: true })).toEqual(untouched);
    expect(posts).toEqual([]);
  });

  it("says when Control comes up while the frame still has the keyboard, once", () => {
    const { posts, fire } = setupGlide();
    fire("keyup", { key: "Control" }); // no Tab went to the shell: an ordinary Control press is the app's own
    expect(posts).toEqual([]);
    fire("keydown", { key: "Tab", ctrlKey: true });
    fire("keyup", { key: "Tab", ctrlKey: true });
    fire("keyup", { key: "Control" });
    fire("keyup", { key: "Control" });
    expect(posts).toEqual([{ type: "shell.glide", payload: { act: "next" } }, { type: "shell.glide", payload: { act: "release" } }]);
  });

  it("says nothing more once the keyboard has left the frame: the shell hears that keyup itself", () => {
    const { posts, fire, blur } = setupGlide();
    fire("keydown", { key: "Tab", ctrlKey: true });
    blur();
    fire("keyup", { key: "Control" });
    expect(posts).toEqual([{ type: "shell.glide", payload: { act: "next" } }]);
  });

  it("stopping takes every listener off, so the app has Ctrl+Tab back", () => {
    const { posts, fire, stop, handlers } = setupGlide();
    expect([...handlers.keys()].sort()).toEqual(["blur", "keydown", "keyup"]);
    stop();
    expect(handlers.size).toBe(0);
    expect(fire("keydown", { key: "Tab", ctrlKey: true })).toEqual({ prevented: false, stopped: false });
    expect(posts).toEqual([]);
  });

  it("does nothing without a window", () => {
    expect(() => installGlideKeys({ post() {} }, {} as Document)()).not.toThrow();
  });
});
