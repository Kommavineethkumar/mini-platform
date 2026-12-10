import { describe, expect, it } from "vitest";
import { CHROME_ACTS, DISMISS_BYS, SHELL_KEYS, chromeActOfKey, hyperCodeOf, isChromeAct, isDismissBy, isGlideAct, isGlideChord, isHyperCode, isShellKey, shellKeyOf } from "@mini/types/shellKeys";
import { installChromeWatch, installDismissWatch, installGlideKeys, installShellKeys } from "../src/shellKeys";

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
  it("adds where the pointer points to ⌘, only, when the app says so (Change it by pointing)", () => {
    const posts: { type: string; payload: Record<string, unknown> }[] = [];
    const handlers = new Map<string, (e: KeyboardEvent) => void>();
    const doc = { defaultView: { addEventListener: (t: string, f: (e: KeyboardEvent) => void) => { handlers.set(t, f); }, removeEventListener() {} } } as unknown as Document;
    let here: { here: boolean; part: null } | undefined = { here: true, part: null };
    installShellKeys({ post: (type, payload) => { posts.push({ type, payload }); } }, doc, { mac: true, pointHere: () => here });
    const press = (key: string) => handlers.get("keydown")?.({ isTrusted: true, defaultPrevented: false, isComposing: false, repeat: false, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, key, preventDefault() {} } as unknown as KeyboardEvent);
    press(",");
    press("k");
    here = undefined;
    press(",");
    expect(posts).toEqual([
      { type: "shell.key", payload: { combo: "Mod+,", point: { here: true, part: null } } },
      { type: "shell.key", payload: { combo: "Mod+K" } },
      { type: "shell.key", payload: { combo: "Mod+," } },
    ]);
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

describe("chromeActOfKey (labs.chromeond)", () => {
  const k = (key: string, over: Partial<KeyboardEvent> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, ...over });
  it("calls a printing key typing, a paging key outside a field reading, and a shortcut or modifier nothing", () => {
    expect(chromeActOfKey(k("a"), true)).toBe("type");
    expect(chromeActOfKey(k("ArrowDown"), true)).toBe("type");
    expect(chromeActOfKey(k("ArrowDown"), false)).toBe("read");
    expect(chromeActOfKey(k(" "), false)).toBe("read");
    expect(chromeActOfKey(k("PageDown"), false)).toBe("read");
    // A terminal or a canvas types with no text field.
    expect(chromeActOfKey(k("x"), false)).toBe("type");
    expect(chromeActOfKey(k("Enter"), false)).toBe("type");
    // Option-typing on a Mac is still typing.
    expect(chromeActOfKey(k("é", { altKey: true }), true)).toBe("type");
    expect(chromeActOfKey(k("s", { metaKey: true }), true)).toBeNull();
    expect(chromeActOfKey(k("c", { ctrlKey: true }), true)).toBeNull();
    for (const m of ["Shift", "Alt", "Control", "Meta", "Escape", "Tab", "F6", "F12"]) expect(chromeActOfKey(k(m), true)).toBeNull();
  });
  it("names only its own acts", () => {
    for (const a of CHROME_ACTS) expect(isChromeAct(a)).toBe(true);
    expect(isChromeAct("click")).toBe(false);
    expect(isChromeAct(undefined)).toBe(false);
  });
});

describe("installChromeWatch (labs.chromeond)", () => {
  const setupWatch = () => {
    const posts: { type: string; payload: Record<string, unknown> }[] = [];
    const handlers = new Map<string, { f: (e: Event) => void; opts: unknown }>();
    const doc = { defaultView: {
      addEventListener: (t: string, f: (e: Event) => void, opts?: unknown) => { handlers.set(t, { f, opts }); },
      removeEventListener: (t: string) => { handlers.delete(t); },
    } } as unknown as Document;
    let clock = 10_000;
    const stop = installChromeWatch({ post: (type, payload) => { posts.push({ type, payload }); } }, doc, () => clock);
    const field = { tagName: "TEXTAREA" };
    const fire = (type: "keydown" | "keyup", k: Partial<KeyboardEvent> & { key: string }, target: unknown = field) => {
      const seen = { prevented: false, stopped: false };
      const e = { isTrusted: true, isComposing: false, repeat: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target, ...k,
        preventDefault() { seen.prevented = true; }, stopPropagation() { seen.stopped = true; } } as unknown as KeyboardEvent;
      handlers.get(type)?.f(e);
      return seen;
    };
    const wheel = () => handlers.get("wheel")?.f({} as Event);
    const advance = (ms: number) => { clock += ms; };
    return { posts, handlers, stop, fire, wheel, advance };
  };
  const acts = (posts: { payload: Record<string, unknown> }[]) => posts.map((p) => p.payload.act);

  it("says typing at most once a second, and only the kind", () => {
    const s = setupWatch();
    s.fire("keydown", { key: "H" });
    s.fire("keydown", { key: "i" });
    s.advance(400);
    s.fire("keydown", { key: "!" });
    expect(s.posts).toEqual([{ type: "shell.busy", payload: { act: "type" } }]);
    s.advance(700);
    s.fire("keydown", { key: "x" });
    expect(acts(s.posts)).toEqual(["type", "type"]);
    // Nothing about the key leaves the frame.
    expect(JSON.stringify(s.posts)).not.toMatch(/"x"|"H"|key/);
  });
  it("says reading for the wheel and paging keys outside a field, each kind on its own clock", () => {
    const s = setupWatch();
    s.wheel(); s.wheel();
    s.fire("keydown", { key: "PageDown" }, { tagName: "DIV" });
    expect(acts(s.posts)).toEqual(["read"]);
    s.fire("keydown", { key: "a" });
    expect(acts(s.posts)).toEqual(["read", "type"]);
  });
  it("forwards F6 and a lone tap of Alt as ways back, but not a held Alt or Alt as a modifier", () => {
    const s = setupWatch();
    s.fire("keydown", { key: "F6" });
    s.fire("keydown", { key: "F6", repeat: true });
    expect(acts(s.posts)).toEqual(["f6"]);
    s.fire("keydown", { key: "Alt", altKey: true });
    s.advance(120);
    s.fire("keyup", { key: "Alt" });
    expect(acts(s.posts)).toEqual(["f6", "alt"]);
    // Held past the tap.
    s.fire("keydown", { key: "Alt", altKey: true });
    s.advance(900);
    s.fire("keyup", { key: "Alt" });
    // Used with another key.
    s.fire("keydown", { key: "Alt", altKey: true });
    s.fire("keydown", { key: "f", altKey: true });
    s.fire("keyup", { key: "Alt" });
    expect(acts(s.posts).filter((a) => a === "alt")).toEqual(["alt"]);
  });
  it("hears the person's own scrolling, never a page that scrolls itself", () => {
    const s = setupWatch();
    expect(s.handlers.has("touchmove")).toBe(true);
    expect(s.handlers.has("scroll")).toBe(false);
  });
  it("is passive: the app keeps every key and scroll", () => {
    const s = setupWatch();
    expect(s.fire("keydown", { key: "a" })).toEqual({ prevented: false, stopped: false });
    expect(s.fire("keydown", { key: "F6" })).toEqual({ prevented: false, stopped: false });
    expect(s.handlers.get("keydown")?.opts).toEqual({ capture: true, passive: true });
    expect(s.handlers.get("wheel")?.opts).toEqual({ capture: true, passive: true });
  });
  it("ignores synthetic keys, and takes every listener off when stopped", () => {
    const s = setupWatch();
    s.fire("keydown", { key: "a", isTrusted: false });
    expect(s.posts).toEqual([]);
    s.stop();
    expect(s.handlers.size).toBe(0);
  });
  it("does nothing without a window", () => {
    expect(() => installChromeWatch({ post() {} }, {} as Document)()).not.toThrow();
  });
});

// A note of the shell's that goes on Escape or any press (Copy as call's ring): the frame says so only while asked.
describe("installDismissWatch", () => {
  const setupDismiss = () => {
    const posts: { type: string; payload: Record<string, unknown> }[] = [];
    const handlers = new Map<string, { f: (e: Event) => void; opts: unknown }>();
    const doc = { defaultView: {
      addEventListener: (t: string, f: (e: Event) => void, opts?: unknown) => { handlers.set(t, { f, opts }); },
      removeEventListener: (t: string) => { handlers.delete(t); },
    } } as unknown as Document;
    const stop = installDismissWatch({ post: (type, payload) => { posts.push({ type, payload }); } }, doc);
    const fire = (type: "keydown" | "pointerdown", k: Record<string, unknown>) => {
      const seen = { prevented: false, stopped: false };
      const e = { isTrusted: true, isComposing: false, repeat: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...k,
        preventDefault() { seen.prevented = true; }, stopPropagation() { seen.stopped = true; } } as unknown as Event;
      handlers.get(type)?.f(e);
      return seen;
    };
    return { posts, handlers, stop, fire };
  };

  it("says Escape and a press, the kind only, and keeps neither from the app", () => {
    const { posts, fire, handlers } = setupDismiss();
    expect(handlers.get("keydown")?.opts).toEqual({ capture: true, passive: true });
    expect(handlers.get("pointerdown")?.opts).toEqual({ capture: true, passive: true });
    expect(fire("keydown", { key: "Escape" })).toEqual({ prevented: false, stopped: false });
    expect(fire("pointerdown", { clientX: 40, clientY: 50, target: {} })).toEqual({ prevented: false, stopped: false });
    expect(posts).toEqual([{ type: "shell.dismiss", payload: { by: "escape" } }, { type: "shell.dismiss", payload: { by: "press" } }]);
    expect(DISMISS_BYS.every(isDismissBy)).toBe(true);
    expect(isDismissBy("key")).toBe(false);
  });

  it("says nothing for any other key, a held or composed Escape, a chord, or a script's event", () => {
    const { posts, fire } = setupDismiss();
    fire("keydown", { key: "a" });
    fire("keydown", { key: "Enter" });
    fire("keydown", { key: "Escape", repeat: true });
    fire("keydown", { key: "Escape", isComposing: true });
    fire("keydown", { key: "Escape", shiftKey: true });
    fire("keydown", { key: "Escape", metaKey: true });
    fire("keydown", { key: "Escape", isTrusted: false });
    fire("pointerdown", { isTrusted: false });
    expect(posts).toEqual([]);
  });

  it("takes its listeners off when stopped, and does nothing without a window", () => {
    const { posts, fire, stop, handlers } = setupDismiss();
    stop();
    expect(handlers.size).toBe(0);
    fire("keydown", { key: "Escape" });
    fire("pointerdown", {});
    expect(posts).toEqual([]);
    expect(() => installDismissWatch({ post() {} }, {} as Document)()).not.toThrow();
  });
});
