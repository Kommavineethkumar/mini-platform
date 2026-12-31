// @vitest-environment happy-dom
// Changing a setting right from the launcher (palette/settingRows.ts): the row says the value now, Return changes it with the
// launcher still open, typing the value works, and Settings is one key away.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { getTextSize, setTextSize } from "@mini/kit";
import { NO_LAUNCHER_SETTINGS } from "@mini/types/launcherSettings";

const posts = vi.hoisted(() => {
  const list: Record<string, unknown>[] = [];
  const w = window as unknown as Record<string, unknown>;
  w.__MINI__ = Object.freeze({ token: "t", hostUrl: "http://127.0.0.1:1", desktop: true, platform: "macos" });
  w.ipc = { postMessage: (m: string) => { list.push(JSON.parse(m) as Record<string, unknown>); } };
  return list;
});
let core: Record<string, unknown> = {};
const save = vi.fn(async (s: Record<string, unknown>) => { Object.assign(core, s); return {}; });
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => structuredClone(core), saveCoreSettings: (s: Record<string, unknown>) => save(s), background: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});

import { accentPref, setAccent } from "../state/appearance";
import { paletteSession } from "../state/desktopBridge";
import { labReel, labWipe } from "../state/labSignals";
import { launcherSettings } from "../state/launcherSettings";
import { dnd, setDnd } from "../state/proactive";
import { layout, paletteOpen, pressLauncherRow, setSidebarCollapsed, setTheme, sidebarHidden, themePref, toasts } from "../state/store";
import { must } from "../testSupport";
import { Palette } from "./Palette";

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('.pal-root [role="combobox"]'));
const rows = () => [...root.querySelectorAll<HTMLElement>('#pal-list [role="option"]')];
const chosen = () => must(rows().find((r) => r.getAttribute("aria-selected") === "true"), "a selected row");
const words = (el: HTMLElement) => [must(el.querySelector(".a")).textContent, el.querySelector(".b")?.textContent ?? ""];
const titles = () => rows().map((r) => r.querySelector(".a")?.textContent);
const heading = () => [...root.querySelectorAll('#pal-list [role="group"]')].map((g) => g.getAttribute("aria-label"));
const said = () => [...root.querySelectorAll('[role="status"].sr-only')].map((e) => e.textContent).join(" ");
const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const key = async (k: string, o: KeyboardEventInit = {}, el: HTMLElement = field()) => { act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await settle(); };
async function type(text: string) { const f = field(); f.value = text; act(() => { f.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); }
async function open(text = "", standalone = false) { paletteOpen.value = true; act(() => render(h(Palette, { standalone }), root)); await settle(); if (text) await type(text); }
const menu = () => must(root.querySelector<HTMLElement>(".lp-actions"), "the short list");

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  core = {}; posts.length = 0; localStorage.clear();
  labReel.value = false; labWipe.value = false; launcherSettings.value = NO_LAUNCHER_SETTINGS;
  layout.value = { mode: 1, items: [] };
  setTheme("light"); setTextSize("default"); setAccent("blue"); setSidebarCollapsed(false);
  // What these choices save is over before a test counts its own.
  await settle(); save.mockClear(); core = {};
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(async () => { await setDnd(false); act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSession.value = { ...paletteSession.value, locked: false }; setTheme("light"); vi.unstubAllGlobals(); });

describe("a setting in the launcher", () => {
  it("flips on Return, stays open, and shows and says the new value", async () => {
    await open("dark mode");
    expect(words(chosen())).toEqual(["Dark mode", "Off"]);
    expect(heading()[0]).toBe("Change it here");
    await key("Enter");
    expect(themePref.value).toBe("dark");
    expect(paletteOpen.value).toBe(true);
    expect(words(chosen())).toEqual(["Dark mode", "On"]);
    expect(said()).toContain("Dark mode: On.");
    await key("Enter");
    expect(themePref.value).toBe("light");
    expect(words(chosen())).toEqual(["Dark mode", "Off"]);
  });

  it("flips once for a Return that is held", async () => {
    await open("dark mode");
    await key("Enter"); await key("Enter", { repeat: true }); await key("Enter", { repeat: true });
    expect(themePref.value).toBe("dark");
  });

  it("takes the place of the old toggle", async () => {
    await open("toggle theme");
    expect(titles()[0]).toBe("Dark mode");
    expect(titles()).not.toContain("Toggle light or dark theme");
  });

  it("stands in for the lab's own way to flip the theme, unless the person gave that one an alias", async () => {
    labWipe.value = true;
    // By the name the lab's command goes by, too.
    for (const said of ["sweep to dark theme", "wipe to dark theme"]) {
      await open(said);
      expect(titles()[0], said).toBe("Dark mode");
    }
    expect(titles()).not.toContain("Sweep to dark theme");
    act(() => { launcherSettings.value = { ...NO_LAUNCHER_SETTINGS, aliases: { "command:theme.wipe": "wp" } }; });
    await type("wp");
    expect(words(chosen())[0]).toBe("Sweep to dark theme");
  });

  it("has its name in Settings when it is pinned", async () => {
    const { useLauncherTitles } = await import("../pages/settings/launcherTitles");
    let names: ReadonlyMap<string, string> = new Map();
    const Names = () => { names = useLauncherTitles(); return null; };
    act(() => render(h(Names, {}), root)); await settle(80);
    expect(names.get("command:setting.dnd")).toBe("Do Not Disturb");
  });

  it("opens a short list for a choice, with the value now chosen first, and goes back to the row", async () => {
    await open("text size");
    expect(words(chosen())).toEqual(["Text size", "Default"]);
    await key("Enter");
    const list = menu();
    expect([...list.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual(["Small", "Default, in use now", "Large", "Larger"]);
    expect(list.querySelector('[aria-selected="true"]')?.textContent).toContain("Default");
    const find = must(list.querySelector<HTMLInputElement>("input"));
    await key("ArrowDown", {}, find);
    // Moving through the values changes nothing.
    expect(getTextSize()).toBe("default");
    await key("Enter", {}, find);
    expect(getTextSize()).toBe("large");
    expect(root.querySelector(".lp-actions")).toBeNull();
    expect(words(chosen())).toEqual(["Text size", "Large"]);
    expect(document.activeElement).toBe(field());
  });

  it("takes a value typed after its name", async () => {
    await open("accent green");
    expect(words(chosen())).toEqual(["Accent colour: Green", "Now: Blue"]);
    expect(accentPref.value).toBe("blue");
    await key("Enter");
    expect(accentPref.value).toBe("green");
    expect(words(chosen())).toEqual(["Accent colour: Green", "In use now"]);
    expect(save.mock.calls.map((c) => c[0])).toContainEqual({ "appearance.accent": "green" });
  });

  it("turns on Do Not Disturb for the time that is typed", async () => {
    await open("dnd 30 min");
    expect(words(chosen())[0]).toBe("Do Not Disturb: 30 minutes");
    const from = Date.now();
    await key("Enter");
    expect(dnd.value).toBe(true);
    const until = Number(core["dnd.until"]);
    expect(until - from).toBeGreaterThan(29 * 60_000);
    expect(until - from).toBeLessThan(31 * 60_000);
    expect(words(chosen())[1]).toMatch(/^Now: On until/);
  });

  it("is in Settings with the key that opens Settings, and from the Actions menu", async () => {
    await open("text size");
    await key("k", { ctrlKey: true });
    const acts = [...menu().querySelectorAll('[role="option"]')].map((o) => o.textContent ?? "");
    expect(acts[0]).toContain("Choose");
    expect(acts.some((t) => t.startsWith("Open in Settings"))).toBe(true);
    await key("Escape", {}, must(menu().querySelector<HTMLInputElement>("input")));
    await key(",", { ctrlKey: true });
    expect(paletteOpen.value).toBe(false);
    const page = must(layout.value.items.find((i) => i.appId === "core"));
    expect(page).toMatchObject({ viewId: "settings", params: { row: "text-size" } });
  });

  it("offers matching the system beside turning it off", async () => {
    setTheme("dark");
    await open("dark mode");
    await key("k", { ctrlKey: true });
    const match = must([...menu().querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes("Match the system")));
    act(() => match.click()); await settle();
    expect(themePref.value).toBe("system");
    expect(words(chosen())[1]).toMatch(/, like your system$/);
  });

  it("says when the organisation chose it, and Return opens its page", async () => {
    core = { "general.startPage": "library", "general.startPageLocked": true };
    await open("start page");
    expect(words(chosen())).toEqual(["Start page", "Set by your organisation"]);
    await key("Enter");
    expect(paletteOpen.value).toBe(false);
    expect(layout.value.items.some((i) => i.viewId === "settings")).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("asks through the list before it clears something", async () => {
    await open("clipboard history off");
    expect(words(chosen())[0]).toBe("Keep clipboard history: Off, and clear what is kept");
    await type("keep clipboard history");
    await key("Enter");
    expect(save).not.toHaveBeenCalled();
    expect(menu().textContent).toContain("Off, and clear what is kept");
  });

  it("adds nothing to the launcher with nothing typed, and keeps the Settings pages", async () => {
    await open();
    expect(heading()).not.toContain("Change it here");
    await type("settings");
    expect(titles().some((t) => t?.startsWith("Settings"))).toBe(true);
    expect(heading()).not.toContain("Change it here");
  });

  it("takes an alias and a key as any command does", async () => {
    launcherSettings.value = { ...NO_LAUNCHER_SETTINGS, aliases: { "command:setting.text-size": "ts" } };
    await open("ts");
    expect(words(chosen())[0]).toBe("Text size");
    act(() => render(null, root));
    act(() => { pressLauncherRow("command:toggleTheme"); render(h(Palette, {}), root); });
    await settle(80);
    expect(themePref.value).toBe("dark");
    expect(paletteOpen.value).toBe(true);
  });
});

describe("in the floating launcher", () => {
  it("changes what every window follows, and leaves the main window's own to Settings", async () => {
    await open("dark mode", true);
    await key("Enter");
    expect(themePref.value).toBe("dark");
    expect(save.mock.calls.map((c) => c[0])).toContainEqual({ appearance: "dark" });
    await type("sidebar");
    expect(words(chosen())).toEqual(["Sidebar", "Opens in Settings"]);
    await key("Enter");
    expect(sidebarHidden.value).toBe(false);
    expect(posts).toContainEqual({ type: "palette.dispatch", payload: { kind: "route", route: "settings/appearance", row: "sidebar" } });
  });

  it("reads what another window chose each time it is shown", async () => {
    await open("accent", true);
    expect(words(chosen())[1]).toBe("Blue");
    core = { "appearance.accent": "pink" };
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    act(() => { paletteSession.value = { ...paletteSession.value, seq: paletteSession.value.seq + 1 }; });
    await settle(); await type("accent");
    expect(words(chosen())[1]).toBe("Pink");
    vi.mocked(Date.now).mockRestore();
  });

  it("has none of them while Mini is locked", async () => {
    paletteSession.value = { ...paletteSession.value, locked: true };
    await open("text size large", true);
    expect(titles()).not.toContain("Text size: Large");
    await type("toggle light");
    expect(titles()).toContain("Toggle light or dark theme");
  });

  it("can be taken back later by typing undo, unless it was changed since", async () => {
    await open("dark mode");
    await key("Enter");
    await type("undo");
    expect(heading()[0]).toBe("Take back");
    expect(words(chosen())).toEqual(["Dark mode on", "Just now"]);
    await key("Enter");
    expect(themePref.value).toBe("light");
    expect(toasts.value.at(-1)?.text).toBe("Dark mode is back to off.");

    await open("text size large");
    await key("Enter");
    setTextSize("small");
    await type("undo");
    expect(words(chosen())[0]).toBe("Text size: Large");
    await key("Enter");
    expect(getTextSize()).toBe("small");
    expect(toasts.value.at(-1)?.text).toBe("Text size was changed since, so it stays as it is.");
  });
});
