// @vitest-environment happy-dom
// Every setting the launcher can change is the one Settings has: its row is really on that page, choosing in the launcher
// writes the key the page's own control writes and the page then shows it, and a press on the page is what the launcher reads.
import { h, render, type ComponentType } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const w = window as unknown as Record<string, unknown>;
  w.__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: true, platform: "macos" });
  w.ipc = { postMessage: () => {} };
});

import { api, invalidateCoreSettingsCache } from "../../api/client";
import { Appearance } from "../../pages/settings/Appearance";
import { General } from "../../pages/settings/General";
import { Notifications } from "../../pages/settings/Notifications";
import { ClipboardSection } from "../../pages/settings/PrivacyClipboard";
import { WidgetsSection } from "../../pages/settings/PrivacyWidgets";
import { loadClipKeep } from "../../state/clipKeepStore";
import { labA11yPreview } from "../../state/labSignals";
import { apps, contexts } from "../../state/store";
import { focusSettingSoon } from "../../pages/settings/SettingsUi";
import { must } from "../../testSupport";
import { forgetSettingFacts, loadSettingFacts } from "./settingFacts";
import { SETTINGS } from "./settingRows";
import { settingItem, valueLine } from "./settingWords";

const PAGE: Record<string, ComponentType<never>> = { appearance: Appearance as never, general: General as never, notifications: Notifications as never, privacy: (() => [h(WidgetsSection, {}), h(ClipboardSection, {})]) as never };
const wait = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 3)); }); };

let core: Record<string, unknown>;
let policyAllows = true;
let saved: string[];
let root: HTMLElement;
beforeEach(() => {
  core = {}; saved = []; policyAllows = true;
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  vi.spyOn(api, "coreSettings").mockImplementation(async () => structuredClone(core));
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s) => { saved.push(...Object.keys(s)); Object.assign(core, s); invalidateCoreSettingsCache(); return {} as never; });
  vi.spyOn(api, "notifications").mockImplementation(async () => ({ supported: true, enabled: core["notifications.enabled"] === true, details: false, detailsLocked: false, dndMirror: true, miniDnd: false, apps: {}, platform: null }) as never);
  vi.spyOn(api, "background").mockImplementation(async () => ({ supported: true, allowed: policyAllows, keepRunning: core["background.keepRunning"] === true, startAtLogin: core["background.startAtLogin"] === true, island: core["island.notch"] === true, platform: { tray: { available: true, name: "menu bar" }, login: { supported: true, status: "off" }, dock: true } }) as never);
  apps.value = []; contexts.value = null;
  // With that lab on the page previews first and keeps on Apply; the plain rows are the setters compared here.
  labA11yPreview.value = false;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); forgetSettingFacts(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const device = () => Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? "").map((k) => [k, localStorage.getItem(k)]));
/** Which keys a change wrote: core settings by name, and this device's. */
async function wrote(change: () => unknown): Promise<string[]> {
  const before = device(); saved = [];
  await act(async () => { await change(); });
  await wait();
  const after = device();
  return [...saved, ...[...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => before[k] !== after[k])];
}
const control = (row: string) => {
  const el = must(root.querySelector<HTMLElement>(`[data-setting="${row}"]`), `the row ${row} in Settings`);
  const toggle = el.querySelector<HTMLElement>('[role="switch"]'), list = el.querySelector<HTMLSelectElement>("select"), popup = el.querySelector<HTMLElement>(".mini-listbox"), radios = [...el.querySelectorAll<HTMLElement>('[role="radio"]')];
  // The option that says it is chosen: the page model keeps an old list in `selectedOptions` after a choice, with nothing else on the row redrawn.
  const reads = () => (toggle ? String(toggle.getAttribute("aria-checked")) : list ? must([...list.options].find((o) => o.selected)).textContent : popup ? popup.textContent : must(radios.find((r) => r.getAttribute("aria-checked") === "true")).textContent);
  const pick = (label: string) => {
    if (toggle) toggle.click();
    else if (list) { list.value = must([...list.options].find((o) => o.textContent === label)).value; list.dispatchEvent(new Event("change", { bubbles: true })); }
    else if (popup) must([...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')].find((o) => (o.querySelector(".t") ?? o).textContent === label), label).click();
    else must(radios.find((r) => r.textContent === label), label).click();
  };
  /** Its list of choices is on screen, where it is one that opens. */
  const open = async () => { if (popup) { act(() => popup.click()); await wait(); } };
  return { reads, pick, open };
};

/** Settings, opened at `e`'s row as the launcher opens it: it reads what is kept then, and draws a row it leaves out until asked. */
async function openPage(e: (typeof SETTINGS)[number]) {
  act(() => render(null, root));
  invalidateCoreSettingsCache();
  act(() => render(h(must(PAGE[e.at.section], `the page of ${e.title}`), { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() } as never), root));
  const stop = focusSettingSoon(e.at.row, root, { every: 1 });
  await wait();
  stop();
}

describe("each setting of the launcher", () => {
  it.each(SETTINGS.map((e) => [e.title, e] as const))("%s is Settings' own", async (_, e) => {
    await loadSettingFacts(false); await loadClipKeep(true);
    await openPage(e);
    const at = control(e.at.row), first = at.reads(), before = e.value();
    expect(e.here?.() ?? true).toBe(true);
    expect(before).not.toBeNull();
    const key = "core" in e.stored ? e.stored.core : e.stored.device;

    const other = must(e.options().find((o) => o.value !== before && o.value !== "now"));
    expect(await wrote(() => e.set(other.value)), "what the command bar writes").toContain(key);
    await openPage(e);
    expect(control(e.at.row).reads(), "what Settings shows after it").not.toBe(first);
    if (e.id !== "command:setting.dnd") expect(e.value()).toBe(other.value);

    await control(e.at.row).open();
    // Do Not Disturb shows "On until …" while on, and "Turn off" is how the page ends it.
    expect(await wrote(() => control(e.at.row).pick(e.id === "command:setting.dnd" ? "Turn off" : first)), "what Settings writes").toContain(key);
    expect(control(e.at.row).reads()).toBe(first);
    // Facts no signal holds are read again when the launcher opens.
    await act(async () => { await loadSettingFacts(false); });
    await wait();
    expect(e.value(), "what the command bar reads after it").toBe(before);
    expect(valueLine(e)).not.toBe("");
  }, 20_000);

  it.each(SETTINGS.filter((e) => e.toggle).map((e) => [e.title, e] as const))("%s flips both ways with the setter it has", async (_, e) => {
    await loadSettingFacts(false); await loadClipKeep(true);
    const t = must(e.toggle), was = t.on(), key = "core" in e.stored ? e.stored.core : e.stored.device;
    expect(await wrote(() => t.turn(!was))).toContain(key);
    expect(t.on()).toBe(!was);
    await wrote(() => t.turn(was));
    expect(t.on()).toBe(was);
  });

  it("is listed once", () => {
    expect(new Set(SETTINGS.map((e) => e.id)).size).toBe(SETTINGS.length);
    expect(new Set(SETTINGS.map((e) => `${e.at.section}/${e.at.row}`)).size).toBe(SETTINGS.length);
  });

  it("offers nothing about security, agents or remote access", () => {
    for (const e of SETTINGS) {
      expect(["agent", "agents", "models", "vault", "mcp-servers", "relay", "accounts", "developer"], e.title).not.toContain(e.at.section);
      expect(e.at.row, e.title).not.toMatch(/^(lock|protection|passphrase|recovery|vault|agent-mode|rules|trust)/);
    }
  });
});

describe("a setting the organisation chose", () => {
  const of = (id: string) => settingItem(must(SETTINGS.find((e) => e.id === id)), { main: true });
  it("says so and opens its page: the start page, and starting at login", async () => {
    core = { "general.startPage": "library", "general.startPageLocked": true };
    policyAllows = false;
    await loadSettingFacts(false); await wait();
    for (const id of ["command:setting.start-page", "command:setting.login", "command:setting.keep-running"]) expect(of(id), id).toMatchObject({ sub: "Set by your organisation", data: { opens: true } });
  });
});

describe("a choice that could not be kept", () => {
  it("goes back to what it was", async () => {
    core = { "general.reopenWindowsAndTabs": true };
    await loadSettingFacts(false);
    const e = must(SETTINGS.find((x) => x.id === "command:setting.reopen"));
    vi.mocked(api.saveCoreSettings).mockRejectedValue(new Error("offline"));
    expect(await e.set("off")).toBe(false);
    expect(e.value()).toBe("on");
  });
});
