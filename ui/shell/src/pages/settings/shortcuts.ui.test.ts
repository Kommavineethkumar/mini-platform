// @vitest-environment happy-dom
// Settings › Shortcuts: the list by app, Find an action, recording with live conflict resolution, reset, and the Hyper key.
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
import { Shortcuts } from "./Shortcuts";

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

describe("the list", () => {
  it("lists every action from the catalog by app, with its key", () => {
    const heads = [...root.querySelectorAll(".sc-gt")].map((x) => x.textContent);
    expect(heads).toContain("The bar and Mini");
    expect(heads).toContain("Panes");
    expect(rowOf("togglePalette").textContent).toContain("Open the bar");
    expect(rowOf("togglePalette").querySelector(".sc-keys")?.getAttribute("aria-label")).toMatch(/K$/);
    expect(rowOf("pane.dock").textContent).toContain("No key");
  });

  it("finds an action by what it does or by its key", async () => {
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Find an action"]')!;
    act(() => { input.value = "inbox"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect([...root.querySelectorAll("[data-cmd]")].map((r) => r.getAttribute("data-cmd"))).toEqual(["openInbox"]);
    act(() => { input.value = "qqq"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.textContent).toContain("No action matches");
  });
});

describe("recording", () => {
  it("records a free chord and saves it; no key runs anything while recording", async () => {
    click("Record a key for Close view");
    expect(recordingChord.value).toBe(true);
    expect(document.activeElement).toBe(recBox());
    press("KeyJ", "J", { ...mod, shiftKey: true });
    await flush();
    expect(shortcutPrefs.value.overrides).toEqual({ closeView: { key: "Mod+Shift+J" } });
    expect(toast.mock.calls.at(-1)?.[0]).toBe(`Close view is now ${formatChord("Mod+Shift+J", shortcutOs)}.`);
    expect(recordingChord.value).toBe(false);
  });

  it("says who holds a taken chord and moves it here, with Undo", async () => {
    click("Record a key for Close view");
    press("KeyK", "k", mod);
    expect(rowOf("closeView").textContent).toContain("is set for Open the bar");
    expect(saveShortcutPrefs).not.toHaveBeenCalled();
    click("Move it here");
    await flush();
    expect(shortcutPrefs.value.overrides).toEqual({ togglePalette: { key: null }, closeView: { key: "Mod+K" } });
    expect(toast.mock.calls.at(-1)?.[0]).toContain("Open the bar has no key now.");
    act(() => { toast.mock.calls.at(-1)?.[1]?.run(); });
    await flush();
    expect(shortcutPrefs.value.overrides).toEqual({});
  });

  it("lets you pick another instead", () => {
    click("Record a key for Close view");
    press("KeyK", "k", mod);
    click("Pick another");
    expect(recBox()).not.toBeNull();
    expect(rowOf("closeView").textContent).not.toContain("is set for");
  });

  it("explains a chord the system or typing keeps, stays recording, and Esc cancels", () => {
    click("Record a key for Close view");
    press("KeyC", "c", mod);
    expect(rowOf("closeView").textContent).toContain("belongs to Copy, paste and undo");
    press("KeyJ", "j", { altKey: true });
    expect(rowOf("closeView").textContent).toContain("Copy as call");
    press("Escape", "Escape");
    expect(recBox()).toBeNull();
    expect(saveShortcutPrefs).not.toHaveBeenCalled();
  });

  it("lists a conflict and resets every key", async () => {
    shortcutPrefs.value = { overrides: { openInbox: { key: "Mod+W" } }, capsHyper: false };
    await flush();
    const group = root.querySelector('[data-setting="shortcut-conflicts"]')!;
    expect(group.textContent).toContain("Open inbox wins over Close view");
    expect(rowOf("closeView").textContent).toContain("which wins");
    click("Reset all");
    expect(shortcutPrefs.value.overrides).toEqual({});
  });
});

describe("the Hyper key", () => {
  it("is in Labs while the lab is off", () => {
    expect(root.querySelector('[data-setting="hyper-caps"]')).toBeNull();
    click("Open Labs");
    expect(nav).toHaveBeenCalledWith("settings", { section: "labs", row: "lab-hyper" });
  });

  it("with the lab on: a Hyper column, Caps Lock is Hyper with notes for each OS, the hold button and Keep the map lit", async () => {
    labHyper.value = true;
    await flush();
    expect(rowOf("pane.focus.2").textContent).toContain("2");
    expect(activeBindings.value.some((b) => b.chord === "Hyper+2")).toBe(true);
    click("Caps Lock is Hyper");
    expect(shortcutPrefs.value.capsHyper).toBe(true);
    click("Windows");
    expect(root.textContent).toContain("keyboard hook");
    click("Linux");
    expect(root.textContent).toContain("GlobalShortcuts portal");
    const hold = btn("Press and hold")!;
    act(() => { hold.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true })); });
    expect(mapButtonHeld.value).toBe(true);
    act(() => { hold.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true })); });
    expect(mapButtonHeld.value).toBe(false);
    click("Keep the map lit");
    expect(mapKeepLit.value).toBe(true);
  });

  it("keeps one Record button per row and does not repeat it in More", async () => {
    const rows = [...root.querySelectorAll<HTMLElement>(".sc-row")];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect([...row.querySelectorAll("button")].filter((b) => b.textContent === "Record" || b.textContent === "Hyper").map((b) => b.textContent)).toEqual(["Record"]);
    const more = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label")?.startsWith("More for "));
    if (!more) throw new Error("no row menu");
    act(() => more.click());
    expect([...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent?.trim())).not.toContain("Record a key");
  });

  it("records a Hyper chord from a single key", async () => {
    labHyper.value = true;
    await flush();
    // The Hyper chord is recorded from the row's More menu; the row's one button stays Record.
    expect(btn("Record a Hyper chord for Open inbox")).toBeUndefined();
    click("More for Open inbox");
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.trim() === "Record a Hyper chord");
    if (!item) throw new Error("no Record a Hyper chord row");
    act(() => item.click());
    press("KeyJ", "j");
    expect(shortcutPrefs.value.overrides).toEqual({ openInbox: { hyper: "Hyper+J" } });
  });

  it("says where the workspace, stack and full screen keys work", () => {
    expect(root.textContent).toContain("work inside an app or a page too");
    expect(root.textContent).toContain("A workspace or stack key you change works inside an app too, but not on a web page");
    expect(root.textContent).toContain("Other keys you change work while the sidebar or Mini's own window has the keyboard");
    expect(root.textContent).not.toContain("not yet");
  });
});
