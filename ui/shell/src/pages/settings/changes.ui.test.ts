// @vitest-environment happy-dom
// Settings › General › Changes: a change made anywhere is listed with its old and new value, Undo and Reset really set it, and typed
// text and secrets are never kept.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getTextSize, setTextSize } from "@mini/kit";
import { api, invalidateCoreSettingsCache } from "../../api/client";
import { loadCommands } from "../../frame/commandsLoader";
import { forgetSettingFacts } from "../../frame/palette/settingFacts";
import { shortcutPrefs } from "../../state/shortcuts";
import { EMPTY_PREFS } from "../../state/shortcutsModel";
import { apps, themePref } from "../../state/store";
import { Changes } from "./Changes";
import { history, lookNow, refreshHistory, resetSettingsHistoryForTest } from "./settingsHistory";
import { SAME_CHANGE_MS } from "./settingsHistoryModel";

beforeAll(async () => { await loadCommands(); }, 60_000);

const ED = "dev.t.writer";
const DEFS = [
  { key: "wrap", type: "boolean", title: "Wrap lines", default: true }, { key: "tone", type: "enum", title: "Tone", options: ["calm", "bright"], default: "calm" },
  { key: "apiKey", type: "secret", title: "Service key" }, { key: "token", type: "string", title: "Webhook token" }, { key: "raw", type: "json", title: "Rules" },
];
let core: Record<string, unknown>, own: Record<string, unknown>, root: HTMLElement, now: number;
const toast = vi.fn(), navigate = vi.fn();
const full = () => ({ id: ED, enabled: true, version: "1", manifest: { id: ED, name: "Writer", views: [{ id: "main" }], settings: DEFS } });
beforeEach(() => {
  core = {}; own = { apiKey: "sk-secret-1", token: "hook-secret-1" }; now = Date.UTC(2026, 11, 26, 12);
  localStorage.clear(); toast.mockClear(); navigate.mockClear(); resetSettingsHistoryForTest();
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  vi.spyOn(api, "apps").mockImplementation(async () => [full()] as never);
  vi.spyOn(api, "coreSettings").mockImplementation(async () => structuredClone(core));
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s) => { Object.assign(core, s); invalidateCoreSettingsCache(); return {} as never; });
  vi.spyOn(api, "settings").mockImplementation(async () => structuredClone(own));
  vi.spyOn(api, "saveSettings").mockImplementation(async (_id, s) => { own = { ...own, ...s }; return {} as never; });
  apps.value = [full()] as never;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); resetSettingsHistoryForTest();
  act(() => { setTextSize("default"); themePref.value = "system"; });
  shortcutPrefs.value = EMPTY_PREFS; apps.value = []; forgetSettingFacts(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const later = (ms = SAME_CHANGE_MS * 2) => { now += ms; };
const mount = async () => { act(() => render(h(Changes, { navigate, toast, openApp: () => {} } as never), root)); await settle(); };
/** What somebody changes, then a look, as the shell takes one after each change. */
const change = async (make: () => void) => { later(); await act(async () => { make(); }); await refreshHistory(); await settle(); };
const lines = () => [...root.querySelectorAll<HTMLElement>(".chs-row")].map((r) => `${r.querySelector(".chs-t")?.textContent}: ${r.querySelector("s")?.textContent} > ${r.querySelector("b")?.textContent}`);
const press = async (label: string) => { await act(async () => { const b = [...root.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === label || x.textContent === label); if (!b) throw new Error(`no ${label}`); b.click(); }); await settle(); };

describe("the list of changes", () => {
  it("starts empty, and says that secrets are never on it", async () => {
    await mount();
    expect(root.textContent).toContain("Nothing has changed yet");
    expect(root.textContent).toContain("Passwords, keys, tokens and anything you type are never kept here.");
  });

  it("has a change of Mini's and of an app, newest first, and takes each back for real", async () => {
    await mount();
    await change(() => setTextSize("large"));
    await change(() => { own = { ...own, wrap: false }; });
    expect(lines()).toEqual(["Wrap lines: On > Off", "Text size: Default > Large"]);
    later();
    await press("Set Text size back to Default");
    expect(getTextSize()).toBe("default");
    expect(lines()[0]).toBe("Text size: Large > Default");
    later();
    await press("Set Wrap lines back to On");
    expect(own.wrap).toBe(true);
    expect(toast).toHaveBeenLastCalledWith("Wrap lines is On again.");
  });

  it("never reads typed text or a secret into the list or onto this device", async () => {
    await mount();
    await change(() => { own = { ...own, apiKey: "sk-secret-2", token: "hook-secret-2", tone: "bright" }; });
    expect(lines()).toEqual(["Tone: calm > bright"]);
    expect(JSON.stringify({ ...localStorage })).not.toMatch(/secret|Service key|Webhook/);
  });

  it("notes a key, and that it went back to its own", async () => {
    await mount();
    await change(() => { shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { togglePalette: { key: "Mod+J" } } }; core.shortcuts = { bindings: { togglePalette: { key: "Mod+J" } } }; });
    await change(() => { shortcutPrefs.value = EMPTY_PREFS; delete core.shortcuts; });
    expect(lines()).toHaveLength(2);
    const [back, first] = history.value.list;
    expect([first!.now, first!.was]).toEqual([back!.was, back!.now]);
  });

  it("says what was changed while Mini was closed", async () => {
    await mount();
    later(); own = { ...own, wrap: false };
    await refreshHistory(); act(() => { lookNow(true); });
    expect(lines()).toEqual(["Wrap lines: On > Off"]);
  });

  it("is narrowed to one part, and cleared with Undo", async () => {
    await mount();
    await change(() => setTextSize("large"));
    await change(() => { own = { ...own, wrap: false }; });
    const sel = root.querySelector<HTMLSelectElement>('select[aria-label="Show changes in"]')!;
    await act(async () => { sel.value = `app:${ED}`; sel.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(lines()).toEqual(["Wrap lines: On > Off"]);
    await press("Clear the list");
    expect(history.value.list).toEqual([]);
    act(() => { (toast.mock.lastCall![1] as { run: () => void }).run(); });
    expect(history.value.list).toHaveLength(2);
  });
});

describe("putting one part back", () => {
  it("puts back only that part, with one Undo", async () => {
    await mount();
    await change(() => setTextSize("large"));
    await change(() => { own = { ...own, wrap: false, tone: "bright" }; });
    later();
    await press("Reset Writer");
    expect(own).toMatchObject({ wrap: true, tone: "calm", apiKey: "sk-secret-1" });
    expect(getTextSize()).toBe("large");
    expect(root.textContent).toContain("Writer: 2 settings back to how it came.");
    later();
    await act(async () => { root.querySelector<HTMLElement>(".chs-said button")!.click(); }); await settle();
    expect(own).toMatchObject({ wrap: false, tone: "bright" });
  });
});
