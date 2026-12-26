// @vitest-environment happy-dom
// The keyboard map: a row runs what it names, takes other keys with the clash settled in place, and gives its own back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import * as MINI from "@mini/types/appIds";
import { NO_LAUNCHER_SETTINGS } from "@mini/types/launcherSettings";
import { EMPTY_PREFS, formatChord } from "../../state/shortcutsModel";
import { recordingChord, shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { launcherSettings } from "../../state/launcherSettings";
import { apps, focusedId, layout, shortcutsOpen } from "../../state/store";

const ran = vi.hoisted(() => [] as string[]);
vi.mock("../commandsLoader", () => ({
  loadCommands: async () => ({ PALETTE_COMMANDS: [{ name: "newNote", title: "New note", sub: "", keywords: ["write"], icon: "note", available: () => true }], COMMANDS: { toggleSidebar: () => {}, newNote: () => {}, focusMode: () => {} } }),
  runCommandSoon: (c: string) => { ran.push(c); return true; },
  withCommands: () => {},
}));
vi.mock("../../api/client", async (orig) => { const m = await orig<typeof import("../../api/client")>(); return { ...m, api: { ...m.api, saveCoreSettings: async () => ({}), coreSettings: async () => ({}), iconUrl: () => "" } }; });
const { ShortcutsSheet } = await import("../Overlays");

let root: HTMLElement;
const flush = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const row = (name: string) => [...document.querySelectorAll<HTMLElement>(".km-row")].find((e) => e.querySelector("dt")!.firstChild!.textContent === name)!;
const keys = (name: string) => row(name)?.querySelector(".k")?.textContent;
const button = (label: string, at: ParentNode = document) => [...at.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label)!;
const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await flush(); };
const key = async (el: Element, k: string, code: string, o: KeyboardEventInit = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, code, bubbles: true, cancelable: true, ...o })); }); await flush(); };
const main = shortcutOs === "mac" ? { metaKey: true } : { ctrlKey: true };

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root); ran.length = 0; localStorage.clear();
  shortcutPrefs.value = EMPTY_PREFS; shortcutsOpen.value = true;
  launcherSettings.value = { ...NO_LAUNCHER_SETTINGS, commands: [{ id: "ev", title: "Quick event", do: "open", app: MINI.notes }] };
  apps.value = [{ id: MINI.notes, scope: { kind: "user", id: "u" }, version: "1.0.0", enabled: true, manifest: { id: MINI.notes, name: "Notes", version: "1.0.0", views: [{ id: "main", title: "Notes", slots: ["pane"] }], capabilities: [], entry: { ui: "index.html" } } }] as never;
  layout.value = { mode: 1, items: [{ id: "n", appId: MINI.notes, viewId: "main", slot: "pane" }] } as never; focusedId.value = "n";
  await act(async () => { render(h(ShortcutsSheet, {}), root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); shortcutPrefs.value = EMPTY_PREFS; launcherSettings.value = NO_LAUNCHER_SETTINGS; apps.value = []; layout.value = { mode: 1, items: [] } as never; shortcutsOpen.value = false; });

describe("the keyboard map", () => {
  it("starts with the app in front, then the person's own commands", () => {
    expect([...document.querySelectorAll(".sc-grid h4")].slice(0, 3).map((e) => e.textContent)).toEqual(["In Notes", "Your commands", "The bar and Mini"]);
    expect(keys("Quick event")).toBe("No key");
  });

  it("runs a row once it has gone, and the first match on Return", async () => {
    await press(button("Toggle sidebar"));
    expect(shortcutsOpen.value).toBe(false);
    await flush(80);
    expect(ran).toEqual(["toggleSidebar"]);
    const find = document.querySelector<HTMLInputElement>('input[aria-label="Find a binding"]')!;
    await act(async () => { find.value = "focus mode"; find.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(document.querySelector(".km-said")!.textContent).toContain("Focus mode");
    await key(find, "Enter", "Enter"); await flush(80);
    expect(ran).toEqual(["toggleSidebar", "focusMode"]);
  });

  it("gives a key to a command of the person's own, and says what the app in front does with it", async () => {
    await press(button("Give Quick event a key"));
    expect(recordingChord.value).toBe(true);
    await key(document.querySelector(".sc-rec-box")!, "n", "KeyN", main);
    expect(shortcutPrefs.value.overrides["row:own:ev"]).toEqual({ key: "Mod+N" });
    expect(recordingChord.value).toBe(false);
    expect(keys("Quick event")).toBe(formatChord("Mod+N", shortcutOs));
    expect(row("Quick event").textContent).toContain("Here it does “New note”");
    await press(button("Undo"));
    expect(shortcutPrefs.value.overrides).toEqual({});
  });

  it("settles a clash in place, and asks again before a key that is used now is put back", async () => {
    await press(button("Change the keys of Focus mode (hide sidebar)"));
    await key(document.querySelector(".sc-rec-box")!, "\\", "Backslash", main);
    expect(document.querySelector(".cmd-clash")!.textContent).toContain("is the shortcut for");
    await press(button("Use it here"));
    expect(keys("Focus mode (hide sidebar)")).toBe(formatChord("Mod+\\", shortcutOs));
    expect(keys("Toggle sidebar")).toBe("No key");
    await press(button("Put back the keys of Toggle sidebar"));
    expect(document.querySelector(".cmd-clash")).toBeTruthy();
    await press(button("Use it here"));
    expect(keys("Toggle sidebar")).toBe(formatChord("Mod+\\", shortcutOs));
    await press(button("Put back the keys of Focus mode (hide sidebar)"));
    expect(shortcutPrefs.value.overrides).toEqual({});
  });

  it("shows only what was changed, and finds what a key does", async () => {
    await press(button("Changed"));
    expect(document.querySelector(".km-none")!.textContent).toBe("You have not changed any keys.");
    await press(button("Here"));
    const find = document.querySelector<HTMLInputElement>('input[aria-label="Find a binding"]')!;
    await act(async () => { find.value = "ctrl+alt+shift+9"; find.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(document.querySelector(".km-none")!.textContent).toMatch(/^No binding matches\./);
    const names = async (q: string) => { await act(async () => { find.value = q; find.dispatchEvent(new Event("input", { bubbles: true })); }); return [...document.querySelectorAll(".km-row")].map((r) => r.textContent); };
    expect((await names("f6")).join()).toContain("hidden top bar");
    // Keys typed to the end are those keys, and not Ctrl+Alt+Backslash, which only reads like Alt+B.
    const altB = await names("alt+b");
    expect(altB).toHaveLength(1);
    expect(altB[0]).toContain("Sidebar and top bar");
  });
});
