// @vitest-environment happy-dom
// Appearance › Look and the Liquid Glass group: Classic by default, Liquid Glass only where the host can draw it, the group shown only
// under Liquid Glass, and every control saving its appearance.* key.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { GLASS_DEFAULTS, glassSnapshot, glassStyle, reduceTransparency, REFLECTION_PRESETS, setGlassStyle, setGlassSupported, setLook, syncGlassPrefs } from "../../state/glass";
import { GlassHereSetting, LiquidGlassGroup, LookSetting } from "./LiquidGlass";
import { transparencyPref } from "../../state/appearance";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

let root: HTMLDivElement;
let server: Record<string, unknown> = {};
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  server = {};
  vi.mocked(api.saveCoreSettings).mockClear();
  vi.mocked(api.saveCoreSettings).mockImplementation(async (patch) => { Object.assign(server, patch); return server; });
  vi.mocked(api.coreSettings).mockImplementation(async () => ({ ...server }));
});
afterEach(async () => {
  act(() => render(null, root)); root.remove();
  await flush();
  syncGlassPrefs({}, glassSnapshot());
  setGlassSupported(false);
  reduceTransparency.value = false;
  transparencyPref.value = "system";
});

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const page = () => act(() => render(h("div", null, h(LookSetting, null), h(GlassHereSetting, null), h(LiquidGlassGroup, null)), root));
const tabs = (label: string) => [...root.querySelectorAll<HTMLButtonElement>(`[role="radiogroup"][aria-label="${label}"] [role="radio"]`)];
const selected = (label: string) => tabs(label).find((b) => b.getAttribute("aria-checked") === "true")?.textContent;
const pick = (label: string, option: string) => act(() => tabs(label).find((b) => b.textContent === option)!.click());
const row = (id: string) => root.querySelector(`[data-setting="${id}"]`);
const lookSub = () => row("look")?.textContent ?? "";
const slide = (label: string, value: number) => act(() => {
  const input = root.querySelector<HTMLInputElement>(`input[type="range"][aria-label="${label}"]`)!;
  input.value = String(value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const saved = () => Object.assign({}, ...vi.mocked(api.saveCoreSettings).mock.calls.map(([patch]) => patch)) as Record<string, unknown>;

describe("Look", () => {
  it("is Classic and cannot pick Liquid Glass where the host cannot draw it", async () => {
    setLook("liquid"); // chosen on another Mac that can
    await flush();
    vi.mocked(api.saveCoreSettings).mockClear();
    page();
    expect(selected("Look")).toBe("Classic");
    expect(tabs("Look").every((b) => b.closest("fieldset")?.disabled)).toBe(true);
    expect(lookSub()).toContain("needs macOS 26 or later");
    expect(root.textContent).not.toContain("Wallpaper");
    expect(api.saveCoreSettings).not.toHaveBeenCalled();
  });

  it("says on Windows that Liquid Glass is a Mac's, not that something here is out of date", async () => {
    vi.stubGlobal("navigator", { platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", maxTouchPoints: 0 });
    page();
    expect(lookSub()).toContain("Liquid Glass is only on a Mac, so this PC shows Classic.");
    vi.unstubAllGlobals();
  });

  it("shows the Liquid Glass group once picked and hides it again under Classic, keeping its values", async () => {
    setGlassSupported(true);
    page();
    expect(selected("Look")).toBe("Classic");
    expect(row("glass-style")).toBeNull();
    pick("Look", "Liquid Glass");
    expect(row("glass-style")).not.toBeNull();
    pick("Glass", "Clear");
    pick("Look", "Classic");
    await flush();
    expect(row("glass-style")).toBeNull();
    expect(glassStyle.value).toBe("clear");
    expect(saved()).toMatchObject({ "appearance.look": "classic", "appearance.glass.style": "clear" });
  });

  it("says Classic is shown while macOS reduces transparency", () => {
    setGlassSupported(true);
    setLook("liquid");
    reduceTransparency.value = true;
    page();
    expect(selected("Look")).toBe("Liquid Glass");
    expect(lookSub()).toContain("Classic while Reduce transparency is on");
  });
});

describe("Liquid Glass group", () => {
  beforeEach(() => { setGlassSupported(true); setLook("liquid"); setGlassStyle("regular"); });

  it("starts with the reflections Off, under the extra light effects, offers Custom once a slider moves, and goes back with a preset", async () => {
    page();
    expect(row("glass-reflection")?.closest(".set-group")?.querySelector(".set-group-head")?.textContent).toContain("Extra light effects");
    expect(tabs("Reflections").map((b) => b.textContent)).toEqual(["Off", "Subtle", "Reference"]);
    expect(selected("Reflections")).toBe("Off");
    slide("Rim", 12);
    expect(selected("Reflections")).toBe("Custom");
    pick("Reflections", "Subtle");
    await flush();
    expect(selected("Reflections")).toBe("Subtle");
    expect(tabs("Reflections").map((b) => b.textContent)).not.toContain("Custom");
    const s = REFLECTION_PRESETS.subtle;
    expect(saved()).toMatchObject({ "appearance.glass.reflection.rim": s.rim, "appearance.glass.reflection.sheen": s.sheen, "appearance.glass.reflection.bloom": s.bloom, "appearance.glass.reflection.follow": s.follow });
  });

  it("shows tint strength only for a tint", async () => {
    page();
    expect(row("glass-tint-strength")).toBeNull();
    const select = root.querySelector<HTMLSelectElement>(`[data-setting="glass-tint"] select`)!;
    act(() => { select.value = "accent"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    slide("Tint strength", 80);
    await flush();
    expect(root.querySelector(`[data-setting="glass-tint-strength"]`)?.textContent).toContain("80%");
    expect(saved()).toMatchObject({ "appearance.glass.tint": "accent", "appearance.glass.tintStrength": 80 });
  });

  it("starts the clarity slider at the default and saves how see-through the glass is", async () => {
    page();
    expect(root.querySelector(`[data-setting="glass-clarity"]`)?.textContent).toContain(`${GLASS_DEFAULTS.clarity}%`);
    slide("Clarity", 85);
    await flush();
    expect(root.querySelector(`[data-setting="glass-clarity"]`)?.textContent).toContain("85%");
    expect(saved()).toMatchObject({ "appearance.glass.clarity": 85 });
  });

  it("saves a wallpaper path on Enter and clears it back to the desktop", async () => {
    page();
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Wallpaper path"]')!;
    act(() => { input.value = "/pics/dunes.jpg"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await flush();
    expect(saved()["appearance.glass.wallpaper"]).toBe("/pics/dunes.jpg");
    act(() => [...root.querySelectorAll<HTMLButtonElement>(`[data-setting="glass-wallpaper"] button`)].find((b) => b.textContent === "Clear")!.click());
    await flush();
    expect(input.value).toBe("");
    expect(saved()["appearance.glass.wallpaper"]).toBeNull();
  });
});

describe("Glass on this machine", () => {
  const here = () => row("glass-here")?.textContent ?? "";
  it("says what this machine gets, and why it is a tinted solid when it could be more", () => {
    page();
    expect(here()).toContain("In a browser Mini draws a tinted solid.");
    expect(here()).toContain("Tinted solid");
    expect(root.querySelector('[data-material-preview="tinted"]')).not.toBeNull();
  });
});

describe("Fog and the contrast meter", () => {
  beforeEach(() => { setGlassSupported(true); setLook("liquid"); });
  const meter = () => root.querySelector<HTMLElement>('[role="meter"][aria-label="Sidebar text contrast"]');

  it("turns fog on by default and saves turning it off", async () => {
    page();
    const toggle = root.querySelector<HTMLElement>('[data-setting="glass-fog"] [role="switch"]')!;
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    act(() => toggle.click());
    await flush();
    expect(saved()).toMatchObject({ "appearance.glass.fog": "off" });
    expect(row("glass-contrast")?.textContent).toContain("Fog is off");
  });

  it("shows the live contrast of chrome text, at 4.5:1 or better, and says it is the hardest case until the wallpaper is measured", async () => {
    page();
    const m = meter()!;
    expect(Number(m.getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(4.5);
    expect(row("glass-contrast")?.textContent).toMatch(/\d+\.\d:1/);
    expect(row("glass-contrast")?.textContent).toContain("Your desktop shows through and Mini cannot see it");
    const before = Number(m.getAttribute("aria-valuenow"));
    slide("Clarity", 0);
    expect(Number(meter()!.getAttribute("aria-valuenow"))).toBeGreaterThan(before); // frosted glass reads better
  });
});
