import { describe, expect, it } from "vitest";
import { SHELL_KEYS, hyperCodeOf, isHyperCode, isShellKey, shellKeyOf } from "@mini/types/shellKeys";
import { installShellKeys } from "../src/shellKeys";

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
