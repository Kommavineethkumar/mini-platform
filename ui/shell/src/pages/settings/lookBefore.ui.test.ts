// @vitest-environment happy-dom
// Settings › Appearance › Before and now: shows once a look choice differs from when the page was opened, and puts one row back at a time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { setTextFont, setTextSize } from "@mini/kit";
import { api } from "../../api/client";
import { accentPref, densityPref, setAppearanceDepsForTests } from "../../state/appearance";
import { labA11yPreview } from "../../state/labSignals";
import { sidebarCollapsed } from "../../state/store";
import { BUILTIN_PACKS, setThemePack, themePackPref } from "../../state/themePack";
import { must } from "../../testSupport";
import { Appearance } from "./Appearance";
import { lookChanges, lookNow, putLookBack, sampleStyle } from "./lookBeforeModel";

let root: HTMLElement;
const card = () => root.querySelector<HTMLElement>('[data-testid="look-before"]');
const rows = () => [...(card()?.querySelectorAll(".lb-row") ?? [])].map((r) => [...r.querySelectorAll(":scope > span")].map((s) => s.textContent).join(": "));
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
    expect(rows()).toEqual(["Accent colour: System →  to Green", "Text size: Default →  to Large"]);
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
    expect(rows()).toEqual(["Density: Comfortable →  to Compact"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Put back Density");
    expect([...root.querySelectorAll('[role="status"]')].map((s) => s.textContent)).toContain("Accent colour is back to System.");
    press("Put back Density");
    expect(card()).toBeNull();
    expect(document.activeElement?.closest("[data-setting]")?.getAttribute("data-setting")).toBe("density");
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
    expect(rows()).toEqual(["Accent colour: Pink →  to Blue"]);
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
