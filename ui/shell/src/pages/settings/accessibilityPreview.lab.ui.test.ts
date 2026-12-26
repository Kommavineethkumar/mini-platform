// @vitest-environment happy-dom
// labs.a11ypreview in Settings › Appearance: off, the plain Text size / Motion / Transparency / Contrast rows are there and work;
// turning it off mid-preview puts the page back and forgets the one step back; a preview never fights an accent change; the
// minute puts the page back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { Appearance } from "./Appearance";
import { accentPref, colorFilterPref, contrastPref, setAccent, setAppearanceDepsForTests, targetsPref, transparencyPref } from "../../state/appearance";
import { labA11yPreview } from "../../state/labSignals";
import { a11yApplied, a11yPreview, applyA11yPreview, previewA11y, resetA11yPreviewForTest } from "../../state/a11yPreviewStore";
import { PREVIEW_MS } from "../../state/a11yPreview";

const props = { navigate: () => {}, openApp: () => {}, toast: () => {} };
const html = () => document.documentElement;
const ATTRS = ["data-contrast", "data-transparency", "data-targets", "data-filter", "data-vision", "data-motion", "data-accent"];
let root: HTMLDivElement;
const save = vi.fn(async () => ({}));
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const tab = (group: string, label: string) => {
  const list = root.querySelector<HTMLElement>(`[role="radiogroup"][aria-label="${group}"]`);
  return [...(list?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])].find((b) => b.textContent === label);
};
const selected = (group: string) => root.querySelector(`[role="radiogroup"][aria-label="${group}"] [aria-checked="true"]`)?.textContent;

beforeEach(async () => {
  localStorage.clear();
  for (const a of ATTRS) html().removeAttribute(a);
  html().style.removeProperty("--text-scale");
  accentPref.value = "system"; transparencyPref.value = "system"; contrastPref.value = "system"; targetsPref.value = "default"; colorFilterPref.value = "none";
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", json: async () => ({}), text: async () => "{}" }));
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  setAppearanceDepsForTests({ save });
  resetA11yPreviewForTest();
  labA11yPreview.value = true;
  root = document.createElement("div");
  document.body.appendChild(root);
  await act(() => { render(h(Appearance as never, props as never), root); });
  await settle();
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  save.mockClear();
  resetA11yPreviewForTest();
  labA11yPreview.value = true;
  for (const a of ATTRS) html().removeAttribute(a);
});

describe("lab off", () => {
  it("keeps the plain rows, with no preview group, and they change the setting at once", async () => {
    await act(() => { labA11yPreview.value = false; });
    expect(root.querySelector(".a11y")).toBeNull();
    for (const g of ["Text size", "Motion", "Reduce transparency", "Increase contrast"]) {
      expect(root.querySelector(`[role="radiogroup"][aria-label="${g}"]`), g).not.toBeNull();
    }
    // The settings only this lab adds stay out while it is off (and show if one is set, so it can be turned off).
    for (const g of ["Bigger targets", "Colour filter", "Check colour vision"]) {
      expect(root.querySelector(`[role="radiogroup"][aria-label="${g}"]`), g).toBeNull();
    }
    await act(() => { tab("Reduce transparency", "On")?.click(); });
    await act(() => { tab("Increase contrast", "On")?.click(); });
    expect(transparencyPref.value).toBe("reduced");
    expect(contrastPref.value).toBe("more");
    expect(html().getAttribute("data-transparency")).toBe("reduced");
    expect(selected("Increase contrast")).toBe("On");
    expect(a11yPreview.value).toBeNull();
    expect(root.querySelector('[aria-label="Accessibility preview"]')).toBeNull();
  });
});

describe("turning the lab off", () => {
  it("mid-preview puts the page back and ends the preview", async () => {
    await act(() => { previewA11y({ contrast: "more", transparency: "reduced", targets: "large", filter: "greyscale", vision: "protanopia", textSize: "larger" }); });
    expect(html().getAttribute("data-contrast")).toBe("more");
    expect(html().getAttribute("data-vision")).toBe("protanopia");
    await act(() => { labA11yPreview.value = false; });
    for (const a of ["data-contrast", "data-transparency", "data-targets", "data-filter", "data-vision"]) expect(html().hasAttribute(a), a).toBe(false);
    expect(html().style.getPropertyValue("--text-scale")).not.toBe("1.3");
    expect(a11yPreview.value).toBeNull();
    expect(selected("Increase contrast")).toBe("System");
  });

  it("forgets the one step back, so turning it on again does not offer to undo later choices", async () => {
    await act(() => { previewA11y({ contrast: "more" }); });
    expect(applyA11yPreview()).toBe(true);
    expect(a11yApplied.value).not.toBeNull();
    await act(() => { labA11yPreview.value = false; });
    expect(a11yApplied.value).toBeNull();
    await act(() => { labA11yPreview.value = true; });
    expect(root.querySelector('[aria-label="Accessibility kept"]')).toBeNull();
    expect(contrastPref.value).toBe("more");
  });
});

describe("a preview and the rest of the look", () => {
  it("an accent choice made during a preview neither wipes the preview nor is undone by putting it back", async () => {
    await act(() => { previewA11y({ transparency: "reduced" }); });
    await act(() => { setAccent("green" as never); });
    await act(async () => { await Promise.resolve(); });
    expect(html().getAttribute("data-transparency")).toBe("reduced");
    expect(html().getAttribute("data-accent")).toBe(accentPref.value === "system" ? null : accentPref.value);
    await act(() => { root.querySelector<HTMLButtonElement>('[aria-label="Accessibility preview"] button')?.click(); });
    expect(html().hasAttribute("data-transparency")).toBe(false);
    expect(html().getAttribute("data-accent")).toBe(accentPref.value === "system" ? null : accentPref.value);
    expect(accentPref.value).not.toBe("system");
  });

  it("a choice kept elsewhere during a preview stays when the preview is put back", async () => {
    await act(() => { previewA11y({ contrast: "more" }); });
    await act(() => { targetsPref.value = "large"; html().setAttribute("data-targets", "large"); });
    await act(() => { root.querySelector<HTMLButtonElement>('[aria-label="Accessibility preview"] button')?.click(); });
    expect(html().hasAttribute("data-contrast")).toBe(false);
    expect(html().getAttribute("data-targets")).toBe("large");
  });

  it("puts the page back by itself after the minute", async () => {
    vi.useFakeTimers();
    resetA11yPreviewForTest();
    previewA11y({ contrast: "more", filter: "greyscale", textSize: "large" });
    expect(html().getAttribute("data-filter")).toBe("greyscale");
    vi.advanceTimersByTime(PREVIEW_MS - 1);
    expect(html().getAttribute("data-filter")).toBe("greyscale");
    vi.advanceTimersByTime(2);
    expect(html().hasAttribute("data-filter")).toBe(false);
    expect(html().hasAttribute("data-contrast")).toBe(false);
    expect(a11yPreview.value).toBeNull();
  });
});
