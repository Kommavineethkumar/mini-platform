// @vitest-environment happy-dom
// Per-app looks in the UI (docs/design/quick-style/DESIGN.md): the Look panel's "This app" shows only while an installed app's
// view has the focus, writes that app's override (and never the global choice), and resets it; Settings › Appearance lists the
// overrides (an app that is gone included) with Reset and Reset all, and Settings search finds the row.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { api } from "../api/client";
import { QuickStylePanel } from "./QuickStyle";
import { Appearance } from "../pages/settings/Appearance";
import { ROW_IDS, searchSettings } from "../pages/settings/search";
import { accentPref, contrastPref, setAppearanceDepsForTests } from "../state/appearance";
import { APP_LOOKS_KEY, appLooks, setAppLook } from "../state/appLooks";
import { apps, focusedId, layout } from "../state/store";
import { emptyLayout } from "../state/layout";

const app = (id: string, name: string) => ({ id, version: "1.0.0", manifest: { id, name, version: "1.0.0" }, enabled: true }) as unknown as InstalledApp;
const props = { navigate: () => {}, openApp: () => {}, toast: () => {} };
let root: HTMLDivElement;
const save = vi.fn(async (_k: string, _v: unknown) => ({}));
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const focus = (appId: string) => act(() => {
  layout.value = { mode: 1, items: [{ id: "p1", appId, viewId: "main", slot: "pane" }] };
  focusedId.value = "p1";
});
const section = () => document.querySelector<HTMLElement>('section[aria-labelledby="qs-h-app"]');

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", json: async () => ({}), text: async () => "{}" }));
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  setAppearanceDepsForTests({ save });
  apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.mail", "Mail")];
  appLooks.value = {};
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); save.mockClear();
  accentPref.value = "system"; contrastPref.value = "system"; appLooks.value = {}; apps.value = []; layout.value = emptyLayout(); focusedId.value = null;
});

describe("the Look panel's This app", () => {
  it("is hidden for a shell page, nothing focused, and an app that is not installed", async () => {
    act(() => { layout.value = emptyLayout(); });
    await act(() => { render(h(QuickStylePanel, {}), root); });
    expect(section()).toBeNull();
    focus("core");
    expect(section()).toBeNull();
    focus("dev.gone.app");
    expect(section()).toBeNull();
    focus("dev.mini.notes");
    expect(section()).not.toBeNull();
    expect(section()!.textContent).toContain("Notes");
    expect(section()!.textContent).toContain("Global look");
  });

  it("writes the focused app's accent and contrast, leaves the global alone, and resets", async () => {
    focus("dev.mini.notes");
    await act(() => { render(h(QuickStylePanel, {}), root); });
    const s = section()!;
    const swatches = s.querySelector<HTMLElement>('[role="radiogroup"][aria-label="Accent colour for Notes"]')!;
    expect(swatches.querySelector('[aria-checked="true"]')!.getAttribute("aria-label")).toMatch(/^Use global/);
    act(() => swatches.querySelector<HTMLButtonElement>('[aria-label="Pink"]')!.click());
    expect(appLooks.value).toEqual({ "dev.mini.notes": { accent: "pink" } });
    expect(accentPref.value).toBe("system");
    expect(save).toHaveBeenLastCalledWith(APP_LOOKS_KEY, { "dev.mini.notes": { accent: "pink" } });
    expect(swatches.querySelector('[aria-checked="true"]')!.getAttribute("aria-label")).toBe("Pink");

    // Arrows move within the group: from Pink back towards Use global.
    act(() => { swatches.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); });
    expect(appLooks.value).toEqual({});
    act(() => swatches.querySelector<HTMLButtonElement>('[aria-label="Green"]')!.click());

    const contrast = s.querySelector<HTMLElement>('[role="radiogroup"][aria-label="Increase contrast for Notes"]')!;
    act(() => [...contrast.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === "On")!.click());
    expect(appLooks.value).toEqual({ "dev.mini.notes": { accent: "green", contrast: "more" } });
    expect(contrastPref.value).toBe("system");
    expect(s.textContent).toContain("Own look");

    act(() => [...s.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes("Reset this app"))!.click());
    expect(appLooks.value).toEqual({});
    expect(s.textContent).not.toContain("Reset this app");
  });

  it("follows the focus to another app", async () => {
    setAppLook("dev.mini.notes", { accent: "pink" });
    focus("dev.mini.mail");
    await act(() => { render(h(QuickStylePanel, {}), root); });
    expect(section()!.textContent).toContain("Mail");
    expect(section()!.querySelector('[aria-checked="true"]')!.getAttribute("aria-label")).toMatch(/^Use global/);
    focus("dev.mini.notes");
    expect(section()!.querySelector('[aria-checked="true"]')!.getAttribute("aria-label")).toBe("Pink");
  });
});

describe("Settings › Appearance › Per-app looks", () => {
  it("lists each app's look, marks one that is not installed, resets one and all", async () => {
    setAppLook("dev.mini.notes", { accent: "pink", contrast: "more" });
    setAppLook("dev.gone.app", { contrast: "system" });
    await act(() => { render(h(Appearance as never, props as never), root); });
    await settle();
    const row = root.querySelector<HTMLElement>('[data-setting="app-looks"]')!;
    expect(row.textContent).toContain("2 apps keep their own look.");
    const notes = root.querySelector<HTMLElement>('[data-setting="app-look-dev.mini.notes"]')!;
    expect(notes.textContent).toContain("Notes");
    expect(notes.textContent).toContain("Accent Pink · Increase contrast on");
    expect(root.querySelector('[data-setting="app-look-dev.gone.app"]')!.textContent).toContain("Not installed here");

    act(() => notes.querySelector<HTMLButtonElement>('button[aria-label="Reset the look of Notes"]')!.click());
    expect(Object.keys(appLooks.value)).toEqual(["dev.gone.app"]);
    act(() => [...row.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Reset all")!.click());
    expect(appLooks.value).toEqual({});
    expect(row.textContent).toContain("No app has its own look.");
    expect(row.querySelector<HTMLButtonElement>("button.btn")!.disabled).toBe(true);
  });

  it("Settings search jumps to the row", () => {
    const hit = searchSettings([{ value: "appearance", label: "Appearance", icon: "eye" }], "per-app looks")[0];
    expect(hit).toMatchObject({ value: "appearance", row: "app-looks" });
    expect(ROW_IDS.appearance!["per-app looks"]).toBe("app-looks");
  });
});
