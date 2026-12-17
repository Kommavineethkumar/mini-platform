// @vitest-environment happy-dom
// Settings › Shortcuts: "/" jumps to Find an action, Esc clears it, and the count under it.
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

import { labHyper } from "../../state/labs";
import { activeBindings, mapButtonHeld, mapKeepLit, recordingChord, saveShortcutPrefs, shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { EMPTY_PREFS, formatChord } from "../../state/shortcutsModel";
import { Shortcuts, cheatSheet, countShowOnly, countText, isTyping, keepFor } from "./Shortcuts";

const nav = vi.fn();
const toast = vi.fn();
const mod = shortcutOs === "mac" ? { metaKey: true } : { ctrlKey: true };
let root: HTMLElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { act(() => render(h(Shortcuts, { navigate: nav, toast, openApp: () => {} } as never), root)); await flush(); };
const btn = (label: string) => [...root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent === label) as HTMLButtonElement | undefined;
const click = (label: string) => act(() => { const b = btn(label); if (!b) throw new Error(`no button ${label}`); b.click(); });
const recBox = () => root.querySelector<HTMLElement>(".sc-rec-box");
const press = (code: string, key: string, m: KeyboardEventInit = {}) => act(() => { recBox()!.dispatchEvent(new KeyboardEvent("keydown", { code, key, bubbles: true, cancelable: true, ...m })); });
const rowOf = (cmd: string) => root.querySelector<HTMLElement>(`[data-cmd="${cmd}"]`)!;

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
    act(() => chip("Changed")!.click());
    expect(cmds()).toEqual(["closeView"]);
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
    expect(writeText.mock.calls[0]![0]).toContain("Open inbox");
    expect(writeText.mock.calls[0]![0]).not.toContain("Dock pane");
    expect(toast).toHaveBeenCalledWith("Copied 1 action and their keys.");
  });
});
