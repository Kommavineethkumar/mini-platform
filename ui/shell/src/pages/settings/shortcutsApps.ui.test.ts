// @vitest-environment happy-dom
// Settings › Shortcuts: the apps' own keys in the list, recording one, one app at a time, and the keyboard.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import * as MINI from "@mini/types/appIds";
import { appKeyCommand } from "@mini/types/appKeys";

vi.mock("../../frame/commandsLoader", () => ({ runCommandSoon: () => true, loadCommands: async () => ({ PALETTE_COMMANDS: [], COMMANDS: { togglePalette: () => {}, openSettings: () => {} } }) }));
vi.mock("../../state/shortcuts", async (orig) => {
  const m = await orig<typeof import("../../state/shortcuts")>();
  return { ...m, saveShortcutPrefs: vi.fn(async (p: import("../../state/shortcutsModel").ShortcutPrefs) => { m.shortcutPrefs.value = p; return true; }) };
});

import { shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { EMPTY_PREFS } from "../../state/shortcutsModel";
import { apps } from "../../state/store";
import { Shortcuts } from "./Shortcuts";

const mod = shortcutOs === "mac" ? { metaKey: true } : { ctrlKey: true };
const app = (id: string, name: string) => ({ id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, manifest: { id, name, version: "1.0.0", entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["main"] }] }, installs: [] }) as unknown as (typeof apps.value)[number];
const preview = appKeyCommand(MINI.notes, "preview"), newNote = appKeyCommand(MINI.notes, "new");
const toast = vi.fn();
let root: HTMLElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const row = (cmd: string) => root.querySelector<HTMLElement>(`[data-cmd="${cmd}"]`);
const press = async (code: string, key: string, m: KeyboardEventInit = {}) => { await act(async () => { root.querySelector(".sc-rec-box")!.dispatchEvent(new KeyboardEvent("keydown", { code, key, bubbles: true, cancelable: true, ...m })); }); await flush(); };
const click = async (find: (b: HTMLButtonElement) => boolean) => { await act(async () => { const b = [...root.querySelectorAll("button")].find(find); if (!b) throw new Error("no button"); b.click(); }); await flush(); };
const cap = (k: string) => root.querySelector<HTMLElement>(`[data-cap="${k}"]`)!;

beforeEach(async () => {
  localStorage.clear(); toast.mockClear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  shortcutPrefs.value = EMPTY_PREFS;
  apps.value = [app(MINI.notes, "Notes"), app(MINI.browser, "Browser")];
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Shortcuts, { navigate: () => {}, toast, openApp: () => {} } as never), root)); await flush(); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; vi.unstubAllGlobals(); });

describe("an app's own keys", () => {
  it("are listed under the app, and one that cannot change says so", () => {
    expect(row(preview)!.closest('[role="group"]')!.getAttribute("aria-label")).toBe("Notes");
    const tab = row(appKeyCommand(MINI.browser, "newTab"))!;
    expect(tab.textContent).toContain("Fixed");
    expect(tab.querySelector("button")).toBeNull();
  });

  it("records a new one, with an Undo", async () => {
    await click((b) => b.getAttribute("aria-label") === "Record a key for Change between Write and Preview");
    await press("KeyY", "Y", { ...mod, shiftKey: true });
    expect(shortcutPrefs.value.overrides).toEqual({ [preview]: { key: "Mod+Shift+Y" } });
    expect(toast.mock.calls[0]![0]).toContain("Change between Write and Preview in Notes");
  });

  it("asks when the app already has it, and trades the two", async () => {
    await click((b) => b.getAttribute("aria-label") === "Record a key for Change between Write and Preview");
    await press("KeyN", "n", mod);
    expect(row(preview)!.textContent).toContain("New note in Notes");
    expect(row(preview)!.querySelectorAll(".sc-free-key")).toHaveLength(3);
    await click((b) => b.textContent === "Swap keys");
    expect(shortcutPrefs.value.overrides).toEqual({ [preview]: { key: "Mod+N" }, [newNote]: { key: "Mod+E" } });
  });

  it("takes a free key that is offered", async () => {
    await click((b) => b.getAttribute("aria-label") === "Record a key for Change between Write and Preview");
    await press("KeyN", "n", mod);
    await click((b) => b.classList.contains("sc-free-key"));
    expect(shortcutPrefs.value.overrides).toEqual({ [preview]: { key: "Mod+Shift+N" } });
  });

  it("can be shown for one app, on the list and on the keyboard", async () => {
    const sel = root.querySelector<HTMLSelectElement>('select[aria-label="Show the keys of"]')!;
    expect(cap("E").dataset.state).toBe("used");
    expect(cap("K").dataset.state).toBe("used");
    await act(async () => { sel.value = MINI.notes; sel.dispatchEvent(new Event("change", { bubbles: true })); }); await flush();
    expect(row("togglePalette")).toBeNull();
    expect(row(preview)).not.toBeNull();
    expect(cap("K").dataset.state).toBe("kept");
    expect(cap("E").title).toContain("Change between Write and Preview");
  });
});

describe("the keyboard", () => {
  it("looks up the key that is pressed on it", async () => {
    await act(async () => { cap("E").click(); }); await flush();
    expect(row(preview)).not.toBeNull();
    expect(row(newNote)).toBeNull();
  });
  it("can be put away, and stays away", async () => {
    await click((b) => b.textContent === "Hide keyboard");
    expect(root.querySelector(".kbm-board")).toBeNull();
    expect(localStorage.getItem("mini.shortcuts.keyboard")).not.toBeNull();
  });
});
