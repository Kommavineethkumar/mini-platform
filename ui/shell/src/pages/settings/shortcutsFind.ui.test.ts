// @vitest-environment happy-dom
// Settings › Shortcuts: "/" jumps to Find an action, Esc clears it, and the count under it. Find by key: press a key to see what it does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../../frame/commandsLoader", () => ({
  runCommandSoon: () => true,
  loadCommands: async () => ({
    PALETTE_COMMANDS: [{ name: "openInbox", title: "Open inbox", sub: "Mentions", keywords: ["inbox"] }, { name: "pane.dock", title: "Dock pane", keywords: ["dock"] }],
    COMMANDS: Object.fromEntries(["togglePalette", "openLauncher", "openSettings", "openShortcuts", "toggleSidebar", "toggleAgent", "closeView", "openInbox", "pane.dock", "pane.focus.1", "pane.focus.2"].map((n) => [n, () => {}])),
  }),
}));
vi.mock("../../state/shortcuts", async (orig) => {
  const m = await orig<typeof import("../../state/shortcuts")>();
  return { ...m, saveShortcutPrefs: vi.fn(async (p: import("../../state/shortcutsModel").ShortcutPrefs) => { m.shortcutPrefs.value = p; return true; }) };
});

import { apps } from "../../state/store";
import { shortcut as talk } from "../../frame/voice/hostState";
import { labHyper } from "../../state/labs";
import { mapButtonHeld, mapKeepLit, recordingChord, saveShortcutPrefs, shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { EMPTY_PREFS, formatChord } from "../../state/shortcutsModel";
import { Shortcuts, cheatSheet, countShowOnly, countText, isTyping, keepFor, keysMatch, lookText } from "./Shortcuts";

const nav = vi.fn();
const toast = vi.fn();
let root: HTMLElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { act(() => render(h(Shortcuts, { navigate: nav, toast, openApp: () => {} } as never), root)); await flush(); };
const btn = (label: string) => [...root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent === label) as HTMLButtonElement | undefined;
const click = (label: string) => act(() => { const b = btn(label); if (!b) throw new Error(`no button ${label}`); b.click(); });

beforeEach(async () => {
  vi.mocked(saveShortcutPrefs).mockClear(); toast.mockClear(); nav.mockClear();
  shortcutPrefs.value = EMPTY_PREFS; labHyper.value = false; mapKeepLit.value = false; mapButtonHeld.value = false;
  root = document.createElement("div"); document.body.appendChild(root);
  await mount();
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

const findInput = () => root.querySelector<HTMLInputElement>('input[aria-label="Find an action"]')!;
const slash = (target: EventTarget = document.body) => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })); });

describe("find an action", () => {
  it("jumps to Find on /, and shows the key hint until something is typed", () => {
    expect(root.querySelector(".sc-slash")?.textContent).toBe("/");
    slash();
    expect(document.activeElement).toBe(findInput());
    act(() => { findInput().value = "inbox"; findInput().dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.querySelector(".sc-slash")).toBeNull();
  });

  it("leaves / alone while typing in another field or recording", () => {
    const other = document.createElement("input"); document.body.appendChild(other); other.focus();
    slash(other);
    expect(document.activeElement).toBe(other);
    click("Record a key for Close view");
    slash();
    expect(document.activeElement).not.toBe(findInput());
  });

  it("counts the actions and the matches, and Esc clears Find", () => {
    expect(root.querySelector(".sc-count")?.textContent).toMatch(/^\d+ actions$/);
    act(() => { findInput().value = "inbox"; findInput().dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.querySelector(".sc-count")?.textContent).toMatch(/^1 of \d+ actions match$/);
    act(() => { findInput().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(findInput().value).toBe("");
  });

  it("words the count plainly", () => {
    expect(countText(0, 1, "")).toBe("1 action");
    expect(countText(0, 9, "zz")).toBe("");
    expect(countText(2, 9, "p")).toBe("2 of 9 actions match");
    expect(isTyping(document.createElement("textarea"))).toBe(true);
    const cb = document.createElement("input"); cb.type = "checkbox";
    expect(isTyping(cb)).toBe(false);
  });
});

describe("find by key", () => {
  const mod = shortcutOs === "mac" ? { metaKey: true } : { ctrlKey: true };
  const box = () => root.querySelector<HTMLElement>(".sc-look-box");
  const press = (code: string, key: string, m: KeyboardEventInit = {}) => act(() => { box()?.dispatchEvent(new KeyboardEvent("keydown", { code, key, bubbles: true, cancelable: true, ...m })); });
  const cmds = () => [...root.querySelectorAll("[data-cmd]")].map((r) => r.getAttribute("data-cmd"));
  const said = () => root.querySelector(".sc-look")?.textContent ?? "";
  const k = formatChord("Mod+K", shortcutOs);

  it("shows the action a pressed key runs, runs nothing meanwhile, and goes back to every action", () => {
    click("Find by key");
    expect(document.activeElement).toBe(box());
    expect(recordingChord.value).toBe(true);
    press(shortcutOs === "mac" ? "MetaLeft" : "ControlLeft", shortcutOs === "mac" ? "Meta" : "Control", mod); // the modifier alone waits for its key
    expect(box()).not.toBeNull();
    press("KeyK", "k", mod);
    expect(box()).toBeNull();
    expect(recordingChord.value).toBe(false);
    expect(cmds()).toEqual(["togglePalette"]);
    expect(said()).toContain(`${k} is the key for Open the bar.`);
    click("Show every action");
    expect(cmds().length).toBeGreaterThan(2);
  });

  it("says when a key is free, or who has it", () => {
    click("Find by key");
    press("F8", "F8");
    expect(cmds()).toEqual([]);
    expect(said()).toContain(`No action uses ${formatChord("F8", shortcutOs)}. It is free.`);
    expect(root.textContent).not.toContain("No action matches");
    click("Find by key");
    press("KeyC", "c", mod);
    expect(said()).toContain("belongs to Copy, paste and undo");
    click("Find by key");
    press("KeyJ", "J", { ...mod, shiftKey: true });
    expect(said()).toContain("belongs to the Agent, when an Agent pane has focus");
  });

  it("Esc and Cancel stop it, leaving the page stops it, and typing words goes back to finding by name", () => {
    click("Find by key");
    press("Escape", "Escape");
    expect(box()).toBeNull();
    expect(said()).toBe("");
    click("Find by key");
    click("Cancel");
    expect(box()).toBeNull();
    click("Find by key");
    act(() => { box()?.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null })); });
    expect(box()).toBeNull();
    expect(recordingChord.value).toBe(false);
    click("Find by key");
    press("KeyK", "k", mod);
    act(() => { findInput().value = "inbox"; findInput().dispatchEvent(new Event("input", { bubbles: true })); });
    expect(said()).toBe("");
    expect(cmds()).toEqual(["openInbox"]);
  });

  it("finds a key typed in Find, by its names or its signs", () => {
    expect(keysMatch("cmd k", ["Mod+K"], "mac")).toBe(true);
    expect(keysMatch("⌘K", ["Mod+K"], "mac")).toBe(true);
    expect(keysMatch("ctrl+shift+a", ["Mod+Shift+A"], "windows")).toBe(true);
    expect(keysMatch("ctrl+k", ["Mod+J"], "windows")).toBe(false);
    expect(keysMatch("k", ["Mod+K"], "mac")).toBe(false);
    act(() => { findInput().value = shortcutOs === "mac" ? "cmd k" : "ctrl k"; findInput().dispatchEvent(new Event("input", { bubbles: true })); });
    expect(cmds()).toContain("togglePalette");
  });

  it("words each answer plainly", () => {
    const title = () => "Open the bar";
    expect(lookText("Mod+J", ["One", "Two"], { kind: "ok", chord: "Mod+J" }, title, "windows")).toBe("Ctrl+J is the key for One and Two.");
    expect(lookText("Mod+K", [], { kind: "taken", chord: "Mod+K", by: { cmd: "togglePalette", slot: "key" } }, title, "windows")).toBe("Ctrl+K is the key for Open the bar.");
    expect(lookText("J", [], { kind: "invalid", reason: "Add Ctrl or Hyper, so typing never sets it off." }, title, "windows")).toBe("No action uses J. Add Ctrl or Hyper, so typing never sets it off.");
  });

  it("recording from Conflicts shows its row, whatever the list was narrowed to", async () => {
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { openInbox: { key: "Mod+W" } } };
    await flush();
    act(() => [...root.querySelectorAll<HTMLButtonElement>(".sc-chips button")].find((b) => b.textContent?.startsWith("No key"))!.click());
    expect(root.querySelector('[data-cmd="closeView"]')).toBeNull();
    click("Record a new key for Close view");
    expect(root.querySelector('[data-cmd="closeView"][data-recording]')).not.toBeNull();
  });
});

describe("show only", () => {
  const chip = (t: string) => [...root.querySelectorAll<HTMLButtonElement>(".sc-chips button")].find((b) => b.textContent?.startsWith(t));
  const cmds = () => [...root.querySelectorAll("[data-cmd]")].map((r) => r.getAttribute("data-cmd"));

  it("filters to actions with no key, and to keys you changed once there are some", async () => {
    expect(chip("Changed")).toBeUndefined();
    act(() => chip("No key")!.click());
    expect(chip("No key")!.getAttribute("aria-pressed")).toBe("true");
    expect(cmds()).toContain("pane.dock");
    expect(cmds()).not.toContain("togglePalette");
    act(() => chip("All")!.click());
    expect(cmds()).toContain("togglePalette");
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { closeView: { key: "Mod+Shift+J" } } };
    await flush();
    act(() => chip("Changed")?.click());
    expect(cmds()).toEqual(["closeView"]);
    // The same dot a changed setting has, said in words too.
    expect(root.querySelector('[data-cmd="closeView"] .set-changed')?.textContent?.trim()).toBe("Changed from default");
    expect(root.querySelector(".sc-count")?.textContent).toMatch(/^1 of \d+ actions match$/);
  });

  it("keeps the rules plain", () => {
    expect(keepFor("all", { changed: false, hasKey: true })).toBe(true);
    expect(keepFor("noKey", { changed: true, hasKey: true })).toBe(false);
    expect(countShowOnly([{ changed: true, hasKey: false }, { changed: false, hasKey: true }])).toEqual({ all: 2, changed: 1, noKey: 1 });
  });
});

describe("copy list", () => {
  it("writes the list as plain text by app", () => {
    expect(cheatSheet([["Panes", [["Dock pane", ""], ["Focus pane 1", "⌘1"]]], ["Mail", [["Open inbox", "⌘I"]]]]))
      .toBe("Panes\n  Dock pane: No key\n  Focus pane 1: ⌘1\n\nMail\n  Open inbox: ⌘I");
  });

  it("copies only what Find shows", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    act(() => { findInput().value = "inbox"; findInput().dispatchEvent(new Event("input", { bubbles: true })); });
    click("Copy these");
    await flush();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain("Open inbox");
    expect(writeText.mock.calls[0][0]).not.toContain("Dock pane");
    expect(toast).toHaveBeenCalledWith("Copied 1 action and their keys.");
  });
});

describe("the keys that start Voice", () => {
  const voice = { id: "dev.mini.voice", enabled: true, scope: { kind: "user" }, manifest: { id: "dev.mini.voice", name: "Voice", version: "1", entry: { ui: "index.html" }, views: [{ id: "main", title: "Voice" }] } };
  const press = (sel: string, init: KeyboardEventInit) => act(() => { root.querySelector(sel)?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });
  const F8 = { key: "F8", code: "F8" };
  beforeEach(() => { act(() => { apps.value = [voice] as never; talk.value = "F8"; }); });
  afterEach(() => { act(() => { apps.value = []; talk.value = "Mod+Shift+Space"; }); });

  it("cannot be given to an action, which would never hear them", () => {
    click("Record a key for Open inbox");
    press(".sc-rec-box", F8);
    expect(root.querySelector(".sc-msg")?.textContent).toBe("F8 starts Voice. Change that in Settings, Voice. Press another.");
    expect(saveShortcutPrefs).not.toHaveBeenCalled();
    expect([...root.querySelectorAll(".sc-free-key")].map((b) => b.getAttribute("aria-label"))).not.toContain("Use F8");
  });
  it("are not called free by Find by key", () => {
    act(() => { root.querySelector<HTMLButtonElement>(".sc-look-btn")?.click(); });
    press(".sc-look-box", F8);
    expect(root.textContent).toContain("F8 starts Voice.");
    expect(root.textContent).not.toContain("No action uses F8");
  });
});
