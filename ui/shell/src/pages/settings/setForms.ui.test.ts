// @vitest-environment happy-dom
// Settings forms: Your packs (SET-11), typed fields in an app's settings (SET-34, labs.typedfields), the lock on a setting your
// organisation sets (SET-35) and the phone-width drill-down (SET-37).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { SettingDef } from "@mini/types";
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
  const json: SettingDef = { key: "templates", type: "json", title: "Templates" };
  const num: SettingDef = { key: "autosave", type: "number", title: "Autosave seconds", min: 2, max: 60 };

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
    expect(root.querySelector("input")).toBeNull();
    expect(root.querySelector('[data-testid="json-lab-off"]')?.textContent).toContain("Settings › Advanced › Labs");
  });

  it("every box and list says which setting it is, and a refused choice is read out", () => {
    const show = (def: SettingDef, value: string, error?: string) => act(() => render(h(SettingField, { key: def.key, def, value, error, onChange: () => {} }), root));
    show(num, "10");
    expect(root.querySelector("input")?.getAttribute("aria-label")).toBe("Autosave seconds");
    show({ key: "pass", type: "secret", title: "Mail password" }, "");
    expect(root.querySelector("input")?.getAttribute("aria-label")).toBe("Mail password");
    show({ key: "sort", type: "enum", title: "Sort notes by", options: ["recent", "name"] }, "recent", "Choose one from the list.");
    expect(root.querySelector("select")?.getAttribute("aria-label")).toBe("Sort notes by");
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("Choose one from the list.");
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

  it("drills into a section from the list, and the back button (arrow and Settings) goes back to it", () => {
    mount(undefined);
    const back = must(root.querySelector<HTMLButtonElement>(".set-back"), ".set-back");
    expect(back.textContent).toBe("Settings");
    expect(back.querySelector("svg")).toBeTruthy();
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
  let oldTyped = false;
  let oldTouch = false;
  const mockedSave = vi.fn(async (app: string, values: Record<string, unknown>) => {
    expect(app).toBe(id);
    savedSettings = { ...values };
    return savedSettings;
  });

  beforeEach(() => {
    oldTyped = labTypedFields.peek();
    oldTouch = labTouch.peek();
    labTouch.value = false;
    labTypedFields.value = false;
    savedSettings = { templates: { weekly: false }, autosave: 15 };
    mockedSave.mockClear();
    fallbackFetch = vi.fn(globalThis.fetch);
    vi.stubGlobal("fetch", fallbackFetch);
    vi.spyOn(api, "iconUrl").mockReturnValue(undefined as never); // No icon URL for the fake app.
    vi.spyOn(api, "app").mockImplementation(async () => ({
      id, version: "1.0.0", scope: { kind: "workspace", id: "test-workspace" }, source: "local",
      enabled: true, required: true, grants: [], settings: { ...savedSettings },
      manifest: { id, name: "Fictional app", version: "1.0.0", publisher: { name: "Fixture" },
        actions: [], views: [], capabilities: [], settings: [
          { key: "templates", type: "json", title: "Templates" },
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
  async function mount(typed: boolean) {
    labTypedFields.value = typed;
    await act(async () => { render(h(AppSettings, { appId: id, tree: undefined, part, onBack: forbidden, openApp: forbidden, onGone: forbidden, toast: () => {} }), root); });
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

  it("keeps the ordinary number field when the Lab is off, and names the JSON setting without a field that could save text over it", async () => {
    await mount(false);
    await vi.waitFor(() => expect(number().value).toBe("15"));
    expect(jsonRow().textContent).toContain("Templates");
    expect(jsonRow().querySelector("input, textarea")).toBeNull();
    expect(numRow().textContent).not.toContain("2 to 60");
    expect(number().type).toBe("text");
    expect(mockedSave).not.toHaveBeenCalled();
    input(number(), "20");
    await pressSave();
    expect(mockedSave).toHaveBeenCalledExactlyOnceWith(id, { autosave: 20 });
    expect(forbidden).not.toHaveBeenCalled();
  });
});
