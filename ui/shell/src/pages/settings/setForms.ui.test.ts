// @vitest-environment happy-dom
// Settings forms: Your packs (SET-11), typed fields in an app's settings (SET-34, labs.typedfields), the lock on a setting your
// organisation sets (SET-35) and the phone-width drill-down (SET-37).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ContextsTree, SettingDef } from "@mini/types";
import { Toggle } from "@mini/kit";
import { BUILTIN_PACKS, dropUserPack, packFile, themePackPref, userPacks } from "../../state/themePack";
import { ThemePackSetting } from "./ThemePacks";
import { contrastLine, packWeakestContrast } from "./packContrast";
import { activeOrgName, orgLockText, Setting } from "./SettingsUi";
import { AppSettings, SettingField } from "../library/AppSettings";
import { api } from "../../api/client";
import { labTouch, labTypedFields } from "../../state/labSignals";
import { SettingsPage } from "./index";

let root: HTMLDivElement;
/** The value, or a test failure that names what was missing. */
function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`missing: ${what}`);
  return v;
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const buttons = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === text);

beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  themePackPref.value = null;
  for (const p of userPacks.value) dropUserPack(p.id);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A theme file of the person's own: a built-in's colours under a new id and name. */
function ownFile(id: string, name: string): string {
  const f = packFile(must(BUILTIN_PACKS[0], "a built-in pack"));
  return JSON.stringify({ ...f, theme: { ...f.theme, id, name } });
}
function drop(target: Element, text: string) {
  const file = { size: text.length, text: async () => text } as unknown as File;
  // Preact listens under the DOM's own name when the element has an `ondrop` property, and under "Drop" when it has none (happy-dom).
  const ev = new Event("ondrop" in target ? "drop" : "Drop", { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "dataTransfer", { value: { types: ["Files"], files: [file] } });
  target.dispatchEvent(ev);
}

describe("Your packs (SET-11)", () => {
  it("measures the weakest text a pack draws, rounded down", () => {
    const p = must(BUILTIN_PACKS[0], "a built-in pack");
    const r = packWeakestContrast(p);
    expect(r).toBeGreaterThanOrEqual(4.5);
    expect(contrastLine(p)).toBe(`Checked: contrast ${(Math.floor(r * 10) / 10).toFixed(1)}:1`);
  });

  it("lists a pack dropped on the row with its contrast, and Remove takes it out", async () => {
    act(() => render(h(ThemePackSetting, null), root));
    const list = must(root.querySelector('[data-testid="your-packs"]'), '[data-testid="your-packs"]');
    expect(list.textContent).toContain("Your packs");
    expect(list.textContent).toContain("Drop a file here or pick one.");
    expect(buttons("Choose file")).toHaveLength(1);
    await act(async () => { drop(must(root.querySelector('[data-testid="pack-drop"]'), '[data-testid="pack-drop"]'), ownFile("studio-warm", "Studio Warm")); });
    await settle();
    const row = must(root.querySelector('[data-setting="theme-pack-own-studio-warm"]'), '[data-setting="theme-pack-own-studio-warm"]');
    expect(row.textContent).toContain("Studio Warm (yours)");
    expect(row.textContent).toMatch(/Checked: contrast \d+\.\d:1 · In use/);
    expect(themePackPref.value).toBe("studio-warm");
    act(() => (root.querySelector('button[aria-label="Remove Studio Warm"]') as HTMLButtonElement).click());
    expect(root.querySelector('[data-setting="theme-pack-own-studio-warm"]')).toBeNull();
  });

  it("lists a dropped file that fails its checks with the reasons, and adds nothing", async () => {
    act(() => render(h(ThemePackSetting, null), root));
    await act(async () => { drop(must(root.querySelector('[data-testid="pack-drop"]'), '[data-testid="pack-drop"]'), "not json"); });
    await settle();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("the file is not JSON");
    expect(userPacks.value).toHaveLength(0);
  });

  it("offers Use on a pack of yours that is not the one in use", async () => {
    act(() => render(h(ThemePackSetting, null), root));
    await act(async () => { drop(must(root.querySelector('[data-testid="pack-drop"]'), '[data-testid="pack-drop"]'), ownFile("studio-warm", "Studio Warm")); });
    await settle();
    await act(() => { themePackPref.value = null; });
    const use = root.querySelector('[data-setting="theme-pack-own-studio-warm"] button') as HTMLButtonElement;
    expect(use.textContent).toBe("Use");
  });
});

describe("Typed fields in an app's settings (SET-34)", () => {
  const json = { key: "templates", type: "json", title: "Templates" } as unknown as SettingDef;
  const num = { key: "autosave", type: "number", title: "Autosave seconds", min: 2, max: 60 } as unknown as SettingDef;

  it("with the lab on, a JSON setting is a JSON box that says what is wrong as you type", () => {
    act(() => render(h(SettingField, { def: json, value: '{"weekly":true,}', typed: true, onChange: () => {} }), root));
    expect(root.querySelector("textarea")).not.toBeNull();
    expect(root.querySelector('[data-testid="json-error"]')?.textContent).toMatch(/^Not valid JSON: /);
    act(() => render(h(SettingField, { def: json, value: '{"weekly":true}', typed: true, onChange: () => {} }), root));
    expect(root.querySelector('[data-testid="json-error"]')).toBeNull();
  });

  it("with the lab on, a number says its range; off, neither shows", () => {
    act(() => render(h(SettingField, { def: num, value: "10", typed: true, onChange: () => {} }), root));
    expect(root.textContent).toContain("2 to 60");
    act(() => render(h(SettingField, { def: num, value: "10", onChange: () => {} }), root));
    expect(root.textContent).not.toContain("2 to 60");
    act(() => render(h(SettingField, { def: json, value: "{}", onChange: () => {} }), root));
    expect(root.querySelector("textarea")).toBeNull();
  });
});

describe("A setting your organisation sets (SET-35)", () => {
  it("says who and when only when they are known", () => {
    expect(orgLockText({})).toBe("Set by your organisation");
    expect(orgLockText({ who: "Acme IT" })).toBe("Set by your organisation · Acme IT");
    expect(orgLockText({ who: "Acme IT", when: Date.UTC(2026, 10, 14, 12) }, "en-US")).toBe("Set by your organisation · Acme IT · Nov 14");
    expect(orgLockText({ when: Number.NaN })).toBe("Set by your organisation");
  });

  it("names the organisation of the active context", () => {
    const tree = { local: [], accounts: [{ id: "a1", user: { id: "u", email: "x@y" }, orgs: [{ id: "o1", name: "Acme IT", role: "member", workspaces: [] }] }], active: { account: "a1", org: "o1", workspace: "w1" } } as never;
    expect(activeOrgName(tree)).toBe("Acme IT");
    expect(activeOrgName({ ...(tree as object), active: { workspace: "w1" } } as never)).toBeUndefined();
    expect(activeOrgName(null)).toBeUndefined();
  });

  it("keeps the control in view and out of reach, under the lock line", () => {
    const change = vi.fn();
    act(() => render(h(Setting, { id: "x", title: "Show details", lock: { who: "Acme IT" }, control: h(Toggle, { label: "Show details", on: false, onChange: change }) }), root));
    const row = must(root.querySelector('[data-setting="x"]'), '[data-setting="x"]');
    expect(row.hasAttribute("data-locked")).toBe(true);
    expect(row.querySelector('[data-testid="org-lock"]')?.textContent).toBe("Set by your organisation · Acme IT");
    const set = must(row.querySelector("fieldset"), "fieldset");
    expect(set.disabled).toBe(true);
    expect(set.querySelector('[role="switch"]')).not.toBeNull();
  });

  it("draws an unlocked setting as before", () => {
    act(() => render(h(Setting, { id: "y", title: "Free", control: h(Toggle, { label: "Free", on: true }) }), root));
    const row = must(root.querySelector('[data-setting="y"]'), '[data-setting="y"]');
    expect(row.hasAttribute("data-locked")).toBe(false);
    expect(row.querySelector("fieldset")).toBeNull();
    expect(row.querySelector('[data-testid="org-lock"]')).toBeNull();
  });
});

describe("Settings at phone width (SET-37)", () => {
  const navigate = vi.fn();
  const mount = (params: Record<string, unknown> | undefined) => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    act(() => render(h(SettingsPage, { params, navigate, toast: vi.fn() } as never), root));
  };
  const drill = () => root.querySelector(".set-responsive")?.getAttribute("data-drill");

  it("opens on the section list when no section is named, and on the section when one is", () => {
    mount(undefined);
    expect(drill()).toBe("list");
    act(() => render(null, root));
    mount({ section: "appearance" });
    expect(drill()).toBe("page");
  });

  it("drills into a section from the list, and ‹ Settings goes back to it", () => {
    mount(undefined);
    const back = must(root.querySelector<HTMLButtonElement>(".set-back"), ".set-back");
    expect(back.textContent).toBe("‹ Settings");
    expect(back.getAttribute("aria-label")).toBe("Back to Settings");
    const row = [...root.querySelectorAll<HTMLButtonElement>(".set-layout nav button.row")].find((b) => b.textContent === "Notifications");
    act(() => must(row, "Notifications row").click());
    expect(drill()).toBe("page");
    expect(navigate).toHaveBeenCalledWith("settings", { section: "notifications" });
    act(() => back.click());
    expect(drill()).toBe("list");
  });
});

describe("Typed Fields focused synthetic form", () => {
  const id = "dev.test.typedfixture";
  const part = { name: "Demo settings", rows: ["templates", "autosave"], at: 1 };
  let fallbackFetch: ReturnType<typeof vi.fn<typeof fetch>>;
  let savedSettings: Record<string, unknown>;
  let templateDefault: unknown;
  const effectiveSettings = () => ({
    ...savedSettings,
    templates: savedSettings.templates === undefined ? templateDefault ?? null : savedSettings.templates,
  });
  let oldTyped = false;
  let oldTouch = false;
  const mockedSave = vi.fn(async (app: string, values: Record<string, unknown>) => {
    expect(app).toBe(id);
    // Mirror the Host contract: null removes an override; reads then fall back to the manifest.
    for (const [key, value] of Object.entries(values)) {
      if (value === null) delete savedSettings[key];
      else savedSettings[key] = value;
    }
    return effectiveSettings();
  });

  beforeEach(() => {
    oldTyped = labTypedFields.peek();
    oldTouch = labTouch.peek();
    labTouch.value = false;
    labTypedFields.value = false;
    savedSettings = { templates: { weekly: false }, autosave: 15 };
    templateDefault = undefined;
    mockedSave.mockClear();
    fallbackFetch = vi.fn(globalThis.fetch);
    vi.stubGlobal("fetch", fallbackFetch);
    vi.spyOn(api, "iconUrl").mockReturnValue(undefined as never); // No icon URL for the fake app.
    vi.spyOn(api, "app").mockImplementation(async () => ({
      id, version: "1.0.0", scope: { kind: "workspace", id: "test-workspace" }, source: "local",
      enabled: true, required: true, grants: [], settings: effectiveSettings(),
      manifest: { id, name: "Fictional app", version: "1.0.0", publisher: { name: "Fixture" },
        actions: [], views: [], capabilities: [], settings: [
          { key: "templates", type: "json", title: "Templates", default: templateDefault },
          { key: "autosave", type: "number", title: "Autosave seconds", min: 2, max: 60 },
        ],
      },
    }) as never);
    vi.spyOn(api, "saveSettings").mockImplementation(mockedSave as typeof api.saveSettings);
  });
  afterEach(() => {
    labTypedFields.value = oldTyped;
    labTouch.value = oldTouch;
    const calls = fallbackFetch.mock.calls;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    expect(calls).toEqual([]);
  });

  const forbidden = vi.fn(() => { throw new Error("unexpected app action"); });
  const toast = vi.fn();
  const view = (appId: string, tree?: ContextsTree) => h(AppSettings, { appId, tree, part, onBack: forbidden, openApp: forbidden, onGone: forbidden, toast });
  async function mount(typed: boolean, tree?: ContextsTree) {
    toast.mockClear();
    labTypedFields.value = typed;
    await act(async () => { render(view(id, tree), root); });
    await vi.waitFor(() => expect(root.querySelectorAll("[data-app-setting]")).toHaveLength(2));
    expect(root.querySelector("[data-testid=app-part]")).not.toBeNull();
    expect(root.querySelector("[data-app-section=surfaces]")).toBeNull();
  }
  function need<T>(item: T | null | undefined): T {
    if (item == null) throw new Error("expected field or button");
    return item;
  }
  const jsonRow = () => need(root.querySelector('[data-app-setting="templates"]'));
  const numRow = () => need(root.querySelector('[data-app-setting="autosave"]'));
  const box = () => need(jsonRow().querySelector("textarea"));
  const number = () => need(numRow().querySelector("input"));
  const jsonError = () => jsonRow().querySelector('[data-testid="json-error"]');
  const rangeError = () => numRow().querySelector('[role=alert]');
  const save = () => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save"));
  const input = (control: HTMLInputElement | HTMLTextAreaElement, value: string) => act(() => {
    control.value = value;
    control.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const pressSave = () => act(async () => { save().click(); });
  const workspace = (id: string): ContextsTree => ({ local: [], accounts: [], active: { workspace: id } });
  function delayedSave() {
    let resolve: (value: Record<string, unknown>) => void = () => {};
    let reject: (error: Error) => void = () => {};
    const request = new Promise<Record<string, unknown>>((done, fail) => { resolve = done; reject = fail; });
    vi.mocked(api.saveSettings).mockImplementationOnce(() => request);
    return { resolve, reject };
  }

  it("keeps a new workspace's draft and blocks overlapping app writes when the old save answers", async () => {
    const oldSave = delayedSave();
    await mount(true, workspace("first"));
    await vi.waitFor(() => expect(number().value).toBe("15"));
    input(number(), "25");
    await pressSave();
    expect(api.saveSettings).toHaveBeenCalledExactlyOnceWith(id, { autosave: 25 });

    savedSettings = { templates: { weekly: true }, autosave: 30 };
    await act(async () => { render(view(id, workspace("second")), root); });
    await vi.waitFor(() => expect(number().value).toBe("30"));
    input(number(), "35");
    const busy = need(buttons("Saving…")[0]);
    expect(busy.disabled).toBe(true);
    await act(async () => { busy.click(); });
    expect(api.saveSettings).toHaveBeenCalledTimes(1);
    const reads = vi.mocked(api.app).mock.calls.length;

    await act(async () => { oldSave.resolve({ templates: { weekly: false }, autosave: 25 }); });
    expect(toast).not.toHaveBeenCalled();
    expect(api.app).toHaveBeenCalledTimes(reads);
    expect(JSON.parse(box().value)).toEqual({ weekly: true });
    expect(number().value).toBe("35");
    expect(save().disabled).toBe(false);

    await pressSave();
    expect(api.saveSettings).toHaveBeenLastCalledWith(id, { autosave: 35 });
    await vi.waitFor(() => expect(save().disabled).toBe(true));
    expect(toast).toHaveBeenCalledExactlyOnceWith("Settings saved");
  });

  it("disregards an old refusal even after switching the Lab off and back on", async () => {
    const oldSave = delayedSave();
    await mount(true);
    await vi.waitFor(() => expect(number().value).toBe("15"));
    input(number(), "25");
    await pressSave();
    expect(api.saveSettings).toHaveBeenCalledTimes(1);
    await act(() => { labTypedFields.value = false; });
    await vi.waitFor(() => expect(jsonRow().querySelector("textarea")).toBeNull());
    await act(() => { labTypedFields.value = true; });
    await vi.waitFor(() => expect(box().value).toMatch(/weekly/));
    input(number(), "12");
    await act(async () => { oldSave.reject(new Error("Old save was refused")); });
    expect(root.textContent).not.toContain("Old save was refused");
    expect(number().value).toBe("12");
    expect(save().disabled).toBe(false);
    expect(toast).not.toHaveBeenCalled();
  });

  it("refreshes a reopened Lab after a retired reset succeeds, without replacing the new draft", async () => {
    templateDefault = { weekly: true };
    const oldSave = delayedSave();
    await mount(true, workspace("same"));
    await vi.waitFor(() => expect(JSON.parse(box().value)).toEqual({ weekly: false }));
    input(box(), "");
    await pressSave();
    expect(api.saveSettings).toHaveBeenCalledExactlyOnceWith(id, { templates: null, autosave: 15 });

    await act(() => { labTypedFields.value = false; });
    await vi.waitFor(() => expect(jsonRow().querySelector("textarea")).toBeNull());
    await act(() => { labTypedFields.value = true; });
    await vi.waitFor(() => expect(JSON.parse(box().value)).toEqual({ weekly: false }));
    input(number(), "19");
    expect(need(buttons("Saving…")[0]).disabled).toBe(true);
    const reads = vi.mocked(api.app).mock.calls.length;

    delete savedSettings.templates;
    await act(async () => { oldSave.resolve(effectiveSettings()); });
    await vi.waitFor(() => {
      expect(api.app).toHaveBeenCalledTimes(reads + 1);
      expect(JSON.parse(box().value)).toEqual({ weekly: true });
      expect(number().value).toBe("19");
      expect(save().disabled).toBe(false);
    });
    expect(toast).not.toHaveBeenCalled();
    expect(savedSettings).not.toHaveProperty("templates");

    await pressSave();
    expect(api.saveSettings).toHaveBeenLastCalledWith(id, { autosave: 19 });
    expect(savedSettings).not.toHaveProperty("templates");
  });

  it("rereads the same app after leaving and reopening Settings during an earlier reset", async () => {
    templateDefault = { weekly: true };
    const oldSave = delayedSave();
    await mount(true, workspace("same"));
    await vi.waitFor(() => expect(JSON.parse(box().value)).toEqual({ weekly: false }));
    input(box(), "");
    await pressSave();
    expect(api.saveSettings).toHaveBeenCalledExactlyOnceWith(id, { templates: null, autosave: 15 });

    await act(() => { render(null, root); });
    await mount(true, workspace("same"));
    await vi.waitFor(() => expect(JSON.parse(box().value)).toEqual({ weekly: false }));
    input(number(), "19");
    const reads = vi.mocked(api.app).mock.calls.length;

    delete savedSettings.templates;
    await act(async () => { oldSave.resolve(effectiveSettings()); });
    await vi.waitFor(() => {
      expect(JSON.parse(box().value)).toEqual({ weekly: true });
      expect(number().value).toBe("19");
      expect(save().disabled).toBe(false);
    });
    expect(api.app).toHaveBeenCalledTimes(reads + 1);
    expect(toast).not.toHaveBeenCalled();
    await pressSave();
    expect(api.saveSettings).toHaveBeenLastCalledWith(id, { autosave: 19 });
    expect(savedSettings).not.toHaveProperty("templates");
  });

  it("does not dispatch a second app write from a remount until an earlier refused save settles", async () => {
    const oldSave = delayedSave();
    try {
      await mount(true, workspace("same"));
      await vi.waitFor(() => expect(number().value).toBe("15"));
      input(number(), "25");
      await pressSave();
      await act(() => { render(null, root); });
      await mount(true, workspace("same"));
      await vi.waitFor(() => expect(number().value).toBe("15"));
      input(number(), "19");
      const busy = need(buttons("Saving…")[0]);
      expect(busy.disabled).toBe(true);
      await act(async () => { busy.click(); });
      expect(api.saveSettings).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => { oldSave.reject(new Error("Earlier settings were refused")); });
    }
    expect(root.textContent).not.toContain("Earlier settings were refused");
    expect(number().value).toBe("19");
    expect(toast).not.toHaveBeenCalled();
    await pressSave();
    expect(api.saveSettings).toHaveBeenLastCalledWith(id, { autosave: 19 });
  });

  it("rechecks the installation when the first read of a reopened page overlapped the old write", async () => {
    const oldSave = delayedSave();
    await mount(true, workspace("same"));
    await vi.waitFor(() => expect(number().value).toBe("15"));
    input(number(), "25");
    await pressSave();

    await act(() => { render(null, root); });
    const stale = await api.app(id);
    let restoreRead: () => void = () => {};
    vi.mocked(api.app).mockImplementationOnce(() => new Promise((resolve) => {
      restoreRead = () => resolve(stale);
    }));
    const reads = vi.mocked(api.app).mock.calls.length;
    await act(async () => { render(view(id, workspace("same")), root); });
    await vi.waitFor(() => expect(api.app).toHaveBeenCalledTimes(reads + 1));
    savedSettings.autosave = 25;
    await act(async () => { oldSave.resolve(effectiveSettings()); });
    expect(api.app).toHaveBeenCalledTimes(reads + 1);
    await act(async () => { restoreRead(); });
    await vi.waitFor(() => expect(number().value).toBe("25"));
    expect(api.app).toHaveBeenCalledTimes(reads + 2);
    expect(toast).not.toHaveBeenCalled();
  });

  it("keeps a reopened draft unsavable until a failed refresh can be retried", async () => {
    const oldSave = delayedSave();
    await mount(true, workspace("same"));
    await vi.waitFor(() => expect(number().value).toBe("15"));
    input(number(), "25");
    await pressSave();

    await act(() => { render(null, root); });
    await mount(true, workspace("same"));
    await vi.waitFor(() => expect(number().value).toBe("15"));
    input(box(), '{"newer":true}');
    savedSettings.autosave = 25;
    vi.mocked(api.app).mockRejectedValueOnce(new Error("Fixture cannot refresh settings"));
    await act(async () => { oldSave.resolve(effectiveSettings()); });
    await vi.waitFor(() => expect(root.textContent).toContain("Could not refresh settings"));
    expect(save().disabled).toBe(true);
    expect(JSON.parse(box().value)).toEqual({ newer: true });
    await pressSave();
    expect(api.saveSettings).toHaveBeenCalledTimes(1);
    expect(toast).not.toHaveBeenCalled();

    await act(async () => { need(buttons("Refresh settings")[0]).click(); });
    await vi.waitFor(() => {
      expect(number().value).toBe("25");
      expect(JSON.parse(box().value)).toEqual({ newer: true });
      expect(save().disabled).toBe(false);
    });
    await pressSave();
    expect(api.saveSettings).toHaveBeenLastCalledWith(id, { templates: { newer: true }, autosave: 25 });
  });

  it("does not reread a different installation in the same workspace", async () => {
    const oldSave = delayedSave();
    await mount(true, workspace("same"));
    await vi.waitFor(() => expect(number().value).toBe("15"));
    input(number(), "25");
    await pressSave();

    await act(() => { render(null, root); });
    savedSettings.autosave = 30;
    const replacement = { ...await api.app(id), sha256: "a".repeat(64) };
    vi.mocked(api.app).mockResolvedValueOnce(replacement);
    await mount(true, workspace("same"));
    await vi.waitFor(() => expect(number().value).toBe("30"));
    input(number(), "35");
    const reads = vi.mocked(api.app).mock.calls.length;
    await act(async () => { oldSave.resolve({ templates: { weekly: false }, autosave: 25 }); });
    expect(api.app).toHaveBeenCalledTimes(reads);
    expect(number().value).toBe("35");
    expect(save().disabled).toBe(false);
    expect(toast).not.toHaveBeenCalled();
  });

  it("does not reread a different workspace after an old app saves following a remount", async () => {
    const oldSave = delayedSave();
    await mount(true, workspace("first"));
    await vi.waitFor(() => expect(number().value).toBe("15"));
    input(number(), "25");
    await pressSave();

    await act(() => { render(null, root); });
    savedSettings = { templates: { weekly: true }, autosave: 30 };
    await mount(true, workspace("second"));
    await vi.waitFor(() => expect(number().value).toBe("30"));
    input(number(), "35");
    const reads = vi.mocked(api.app).mock.calls.length;
    await act(async () => { oldSave.resolve({ templates: { weekly: false }, autosave: 25 }); });
    expect(api.app).toHaveBeenCalledTimes(reads);
    expect(JSON.parse(box().value)).toEqual({ weekly: true });
    expect(number().value).toBe("35");
    expect(save().disabled).toBe(false);
    expect(toast).not.toHaveBeenCalled();
  });

  it("does not show the previous app's form or announce its save while opening another app", async () => {
    const oldSave = delayedSave();
    await mount(true);
    await vi.waitFor(() => expect(number().value).toBe("15"));
    input(number(), "25");
    await pressSave();
    vi.mocked(api.app).mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => { render(view("dev.test.new"), root); });
    await vi.waitFor(() => expect(api.app).toHaveBeenLastCalledWith("dev.test.new"));
    expect(root.querySelector("[data-app-section=settings]")).toBeNull();
    const reads = vi.mocked(api.app).mock.calls.length;
    await act(async () => { oldSave.resolve({ templates: { weekly: false }, autosave: 25 }); });
    expect(toast).not.toHaveBeenCalled();
    expect(api.app).toHaveBeenCalledTimes(reads);
  });

  it("clears a rejected JSON alert on correction, then accepts good JSON and an in-range number", async () => {
    await mount(true);
    // The rows can mount before the effect fills the draft from the mocked saved settings.
    await vi.waitFor(() => {
      expect(JSON.parse(box().value)).toEqual({ weekly: false });
      expect(number().value).toBe("15");
    });
    expect(numRow().textContent).toContain("2 to 60");
    input(box(), '{"weekly":true,}');
    expect(jsonError()?.textContent).toMatch(/^Not valid JSON: /);
    input(number(), "90");
    await pressSave();
    expect(jsonError()?.textContent).toMatch(/^Not valid JSON: /);
    expect(rangeError()?.textContent).toBe("Enter a number from 2 to 60.");
    expect(mockedSave).not.toHaveBeenCalled();

    input(box(), '{"weekly":true}');
    expect(box().value).toBe('{"weekly":true}');
    expect.soft(jsonError()).toBeNull();
    expect.soft(box().hasAttribute("aria-invalid")).toBe(false);
    expect(rangeError()?.textContent).toBe("Enter a number from 2 to 60.");
    await pressSave();
    expect(mockedSave).not.toHaveBeenCalled();
    expect(rangeError()?.textContent).toBe("Enter a number from 2 to 60.");

    input(number(), "10");
    await pressSave();
    expect(mockedSave).toHaveBeenCalledExactlyOnceWith(id, { templates: { weekly: true }, autosave: 10 });
    expect(jsonError()).toBeNull();
    expect(rangeError()).toBeNull();
    expect(forbidden).not.toHaveBeenCalled();
  });

  it.each([undefined, { weekly: true }, { weekly: false }])("clears the JSON override and reopens the effective value (default: %j)", async (fallback) => {
    templateDefault = fallback;
    await mount(true);
    await vi.waitFor(() => expect(JSON.parse(box().value)).toEqual({ weekly: false }));
    expect(jsonRow().textContent).toContain("Leave blank to reset this setting.");
    input(box(), "");
    await pressSave();
    expect(mockedSave).toHaveBeenCalledExactlyOnceWith(id, { templates: null, autosave: 15 });
    expect(savedSettings).not.toHaveProperty("templates");
    const expected = fallback === undefined ? "" : JSON.stringify(fallback, null, 2);
    await vi.waitFor(() => {
      expect(box().value).toBe(expected);
      expect(save().disabled).toBe(true);
    });
    input(number(), "18");
    await pressSave();
    expect(mockedSave).toHaveBeenLastCalledWith(id, { autosave: 18 });
    expect(savedSettings).not.toHaveProperty("templates");
    await act(() => { render(null, root); });
    await mount(true);
    await vi.waitFor(() => {
      expect(number().value).toBe("18");
      expect(box().value).toBe(expected);
    });
  });

  it("does not reset for a typed literal null, but saves valid JSON including nested null", async () => {
    templateDefault = { weekly: true };
    await mount(true);
    await vi.waitFor(() => expect(JSON.parse(box().value)).toEqual({ weekly: false }));
    input(box(), " null ");
    expect(jsonError()?.textContent).toBe("This setting cannot store JSON null. Leave it blank to reset.");
    expect(box().getAttribute("aria-invalid")).toBe("true");
    await pressSave();
    expect(mockedSave).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(savedSettings.templates).toEqual({ weekly: false });

    input(box(), '{"weekly":null}');
    expect(jsonError()).toBeNull();
    await pressSave();
    expect(mockedSave).toHaveBeenCalledExactlyOnceWith(id, { templates: { weekly: null }, autosave: 15 });
    await act(() => { render(null, root); });
    await mount(true);
    await vi.waitFor(() => expect(JSON.parse(box().value)).toEqual({ weekly: null }));
  });

  it("does not replace a newer JSON draft when a reset receipt arrives in the current view", async () => {
    templateDefault = { weekly: false };
    const oldSave = delayedSave();
    await mount(true);
    await vi.waitFor(() => expect(JSON.parse(box().value)).toEqual({ weekly: false }));
    input(box(), "");
    await pressSave();
    expect(api.saveSettings).toHaveBeenCalledExactlyOnceWith(id, { templates: null, autosave: 15 });
    delete savedSettings.templates;
    input(box(), '{"newer":true}');
    await act(async () => { oldSave.resolve(effectiveSettings()); });
    await vi.waitFor(() => expect(save().disabled).toBe(false));
    expect(box().value).toBe('{"newer":true}');
    expect(savedSettings).not.toHaveProperty("templates");
    await pressSave();
    expect(api.saveSettings).toHaveBeenCalledTimes(2);
    expect(api.saveSettings).toHaveBeenLastCalledWith(id, { templates: { newer: true }, autosave: 15 });
  });

  it("preserves an untouched JSON setting when another field is saved with the Lab off", async () => {
    await mount(true);
    await vi.waitFor(() => expect(JSON.parse(box().value)).toEqual({ weekly: false }));
    await act(() => { labTypedFields.value = false; });
    await vi.waitFor(() => expect(jsonRow().querySelector("textarea")).toBeNull());
    input(number(), "18");
    await pressSave();
    expect(api.saveSettings).toHaveBeenCalledExactlyOnceWith(id, { autosave: 18 });
    expect(toast).toHaveBeenCalledExactlyOnceWith("Settings saved");
    await act(() => { labTypedFields.value = true; });
    await vi.waitFor(() => expect(JSON.parse(box().value)).toEqual({ weekly: false }));
  });

  it("keeps the ordinary text fields when the Lab is off without writing", async () => {
    await mount(false);
    expect(jsonRow().querySelector("input")).not.toBeNull();
    expect(jsonRow().querySelector("textarea")).toBeNull();
    expect(numRow().textContent).not.toContain("2 to 60");
    expect(number().type).toBe("text");
    expect(mockedSave).not.toHaveBeenCalled();
    expect(forbidden).not.toHaveBeenCalled();
  });
});
