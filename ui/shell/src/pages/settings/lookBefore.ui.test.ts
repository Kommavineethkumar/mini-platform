// @vitest-environment happy-dom
// Settings › Appearance › Before and now: shows once a look choice differs from when the page was opened, and puts one row back at a time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { setTextFont, setTextSize } from "@mini/kit";
import { api } from "../../api/client";
import { accentPref, densityPref, setAppearanceDepsForTests } from "../../state/appearance";
import { ICON_PACKS, iconPack } from "../../state/iconPacks";
import { labA11yPreview } from "../../state/labSignals";
import { sidebarCollapsed } from "../../state/store";
import { BUILTIN_PACKS, setThemePack, themePackPref } from "../../state/themePack";
import { must } from "../../testSupport";
import { Appearance } from "./Appearance";
import { lookChanges, lookNow, putLookBack, sampleStyle } from "./lookBeforeModel";

let root: HTMLElement;
const card = () => root.querySelector<HTMLElement>('[data-testid="look-before"]');
const rows = () => [...(card()?.querySelectorAll(".lb-row") ?? [])].map((r) => [...r.querySelectorAll("span")].map((s) => s.textContent).join(": "));
const button = (name: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name), name);
const press = (name: string) => act(() => { button(name).focus(); button(name).click(); });
const reset = () => { accentPref.value = "system"; densityPref.value = "comfortable"; sidebarCollapsed.value = false; setThemePack(null); setTextSize("default"); setTextFont("default"); document.documentElement.removeAttribute("style"); };

beforeEach(async () => {
  labA11yPreview.value = false;
  setAppearanceDepsForTests({ save: vi.fn(async () => ({})) });
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  reset();
  document.documentElement.style.setProperty("--accent-fill", "rgb(1, 2, 3)");
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Appearance, { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root); });
  await vi.waitFor(() => must(root.querySelector('[data-setting="accent"]')));
});
afterEach(() => { act(() => render(null, root)); root.remove(); reset(); vi.restoreAllMocks(); });

describe("before and now", () => {
  it("is not there until something changed, then names each row with what it was", () => {
    expect(card()).toBeNull();
    act(() => { accentPref.value = "green"; });
    act(() => setTextSize("large"));
    expect(rows()).toEqual(["Accent colour: System → Green", "Text size: Default → Large"]);
  });

  it("keeps the sample of before as it was while the other follows the look", () => {
    document.documentElement.style.setProperty("--accent-fill", "rgb(9, 9, 9)");
    act(() => { accentPref.value = "green"; });
    const [before, now] = [...must(card()).querySelectorAll<HTMLElement>(".lb-sample")];
    expect(before?.style.getPropertyValue("--lb-fill")).toBe("rgb(1, 2, 3)");
    expect(now?.style.getPropertyValue("--lb-fill")).toBe("");
    expect(sampleStyle()["--lb-fill"]).toBe("rgb(9, 9, 9)");
  });

  it("puts back one row and leaves the others, with the keyboard on the next and then on the setting", () => {
    act(() => { accentPref.value = "green"; densityPref.value = "compact"; });
    press("Put back Accent colour");
    expect([accentPref.value, densityPref.value]).toEqual(["system", "compact"]);
    expect(rows()).toEqual(["Density: Comfortable → Compact"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Put back Density");
    expect([...root.querySelectorAll('[role="status"]')].map((s) => s.textContent)).toContain("Accent colour is back to System.");
    press("Put back Density");
    expect(card()).toBeNull();
    expect(document.activeElement?.closest("[data-setting]")?.getAttribute("data-setting")).toBe("density");
  });

  it("puts the app icons back too", () => {
    const was = iconPack.value, other = must(ICON_PACKS.find((p) => p.id !== was));
    act(() => { iconPack.value = other.id; });
    expect(rows()).toEqual([`App icons: ${ICON_PACKS.find((p) => p.id === was)?.name} → ${other.name}`]);
    press("Put back App icons");
    expect(iconPack.value).toBe(was);
  });

  it("puts everything back at once, or closes and compares from here on", () => {
    act(() => { accentPref.value = "green"; densityPref.value = "compact"; });
    press("Put all back");
    expect([accentPref.value, densityPref.value]).toEqual(["system", "comfortable"]);
    act(() => { accentPref.value = "pink"; });
    press("Done");
    expect(card()).toBeNull();
    expect(accentPref.value).toBe("pink");
    act(() => { accentPref.value = "blue"; });
    expect(rows()).toEqual(["Accent colour: Pink → Blue"]);
  });
});

describe("the example in the first card", () => {
  it("follows the choices above it by itself, and nothing in it can be reached or is read out", () => {
    const example = must(root.querySelector('[data-testid="look-example"]'));
    const first = must(root.querySelector('[data-setting="theme"]')).closest(".set-group");
    expect(example.closest(".set-group")).toBe(first);
    expect([...must(first).querySelectorAll("[data-setting]")].map((r) => r.getAttribute("data-setting"))).toEqual(["theme", "accent", "text-size"]);
    const win = must(example.querySelector(".lx-win"));
    expect([win.getAttribute("aria-hidden"), win.hasAttribute("inert")]).toEqual(["true", true]);
    // The kit's own parts and no values of its own: what recolours Mini recolours it.
    expect([win.querySelectorAll(".btn.primary").length, win.querySelectorAll(".row").length, win.querySelectorAll("[style]:not(svg)").length]).toEqual([1, 3, 0]);
  });
  it("stays while Accessibility has Text size in its own card", () => {
    act(() => { labA11yPreview.value = true; });
    expect(root.querySelector('[data-testid="look-example"]')).not.toBeNull();
    expect(root.querySelectorAll('[data-setting="text-size"]').length).toBe(1);
    act(() => { labA11yPreview.value = false; });
  });
});

it("a theme pack goes back with the sidebar it set", () => {
  const from = lookNow();
  const pack = must(BUILTIN_PACKS[0]);
  setThemePack(pack.id); sidebarCollapsed.value = true;
  expect(lookChanges(from, lookNow())).toEqual([{ field: "pack", id: "theme-pack", title: "Theme pack", from: "Mini", to: pack.name }]);
  putLookBack("pack", from);
  expect([themePackPref.value, sidebarCollapsed.value]).toEqual([null, false]);
});
