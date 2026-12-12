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
import { SettingField } from "../library/AppSettings";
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
