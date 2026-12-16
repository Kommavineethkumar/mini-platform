// @vitest-environment happy-dom
// Accessibility that previews, the live part (state/a11yPreviewStore.ts): a preview paints the real <html> without storing,
// Put back and the one-minute timer undo it, Apply keeps it through the real setters (saved like any other choice), the
// colour-vision check is never kept, and after Apply one step puts the old settings back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getMotion, getTextSize, onTextSize, setTextSize } from "@mini/kit";
import { colorFilterPref, contrastPref, setAppearanceDepsForTests, setContrast, targetsPref, transparencyPref } from "./appearance";
import { PREVIEW_MS, PUT_BACK_MS } from "./a11yPreview";
import {
  a11yApplied, a11yPreview, applyA11yPreview, committedA11y, measureA11ySample, previewA11y, putBackApplied, putBackPreview, resetA11yPreviewForTest, setA11yMeasure,
} from "./a11yPreviewStore";
import { toasts } from "./store";
import { labA11yPreview } from "./labSignals";
import { clearLabUse } from "./labUse";

const root = () => document.documentElement;
let t = 5_000_000;
let timers: { f: () => void; at: number; id: number }[] = [];
let seq = 0;
const save = vi.fn(async (_k: string, _v: unknown) => ({}));
const advance = (ms: number) => {
  t += ms;
  for (const x of timers.filter((x) => x.at <= t)) { timers = timers.filter((y) => y !== x); x.f(); }
};

beforeEach(() => {
  localStorage.clear();
  for (const a of ["data-contrast", "data-transparency", "data-targets", "data-filter", "data-vision", "data-motion"]) root().removeAttribute(a);
  root().style.removeProperty("--text-scale");
  transparencyPref.value = "system"; contrastPref.value = "system"; targetsPref.value = "default"; colorFilterPref.value = "none";
  t = 5_000_000; timers = []; save.mockClear(); toasts.value = [];
  setAppearanceDepsForTests({ save, now: () => t });
  resetA11yPreviewForTest({
    now: () => t,
    setTimer: (f, ms) => { const id = ++seq; timers.push({ f, at: t + ms, id }); return id as unknown as ReturnType<typeof setTimeout>; },
    clearTimer: (id) => { timers = timers.filter((x) => x.id !== (id as unknown as number)); },
  });
});
afterEach(() => { resetA11yPreviewForTest(); });

describe("a preview", () => {
  it("paints the real document without storing anything", () => {
    previewA11y({ textSize: "larger", contrast: "more", targets: "large", filter: "greyscale", motion: "reduced" });
    expect(root().style.getPropertyValue("--text-scale")).toBe("1.3");
    expect(root().getAttribute("data-contrast")).toBe("more");
    expect(root().getAttribute("data-targets")).toBe("large");
    expect(root().getAttribute("data-filter")).toBe("greyscale");
    expect(root().getAttribute("data-motion")).toBe("reduced");
    expect(getTextSize()).toBe("default");
    expect(getMotion()).toBe("system");
    expect(contrastPref.value).toBe("system");
    expect(localStorage.getItem("mini.contrast")).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(a11yPreview.value?.endsAt).toBe(t + PREVIEW_MS);
  });

  it("Put back redraws the kept settings and keeps nothing", () => {
    previewA11y({ contrast: "more" });
    previewA11y({ transparency: "reduced" });
    expect(root().getAttribute("data-transparency")).toBe("reduced");
    expect(putBackPreview("asked")).toBe(true);
    expect(root().hasAttribute("data-contrast")).toBe(false);
    expect(root().hasAttribute("data-transparency")).toBe(false);
    expect(a11yPreview.value).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(putBackPreview()).toBe(false);
  });

  it("going back to the kept value ends the preview", () => {
    previewA11y({ targets: "large" });
    previewA11y({ targets: "default" });
    expect(a11yPreview.value).toBeNull();
    expect(root().hasAttribute("data-targets")).toBe(false);
  });

  it("puts itself back after a minute, and each change restarts the minute", () => {
    previewA11y({ contrast: "more" });
    advance(PREVIEW_MS - 1000);
    previewA11y({ textSize: "large" });
    advance(PREVIEW_MS - 1000);
    expect(a11yPreview.value).not.toBeNull();
    advance(2000);
    expect(a11yPreview.value).toBeNull();
    expect(root().hasAttribute("data-contrast")).toBe(false);
    expect(root().style.getPropertyValue("--text-scale")).toBe("");
    expect(toasts.value.at(-1)?.text).toMatch(/put itself back/);
  });

  it("the colour-vision check adds its filters once and is never kept", () => {
    previewA11y({ vision: "deuteranopia" });
    expect(root().getAttribute("data-vision")).toBe("deuteranopia");
    expect(document.querySelectorAll("#mini-cvd-filters")).toHaveLength(1);
    expect(document.getElementById("mini-cvd-deuteranopia")?.querySelector("feColorMatrix")?.getAttribute("values")?.split(" ")).toHaveLength(20);
    expect(applyA11yPreview()).toBe(false);
    previewA11y({ vision: "tritanopia", filter: "greyscale" });
    expect(document.querySelectorAll("#mini-cvd-filters")).toHaveLength(1);
    expect(applyA11yPreview()).toBe(true);
    expect(root().hasAttribute("data-vision")).toBe(false);
    expect(colorFilterPref.value).toBe("greyscale");
    expect(committedA11y().vision).toBe("none");
  });

  it("measures the sample before and after", () => {
    let n = 0;
    setA11yMeasure(() => ({ textPx: n++ === 0 ? 13 : 16.9 }));
    previewA11y({ textSize: "larger" });
    expect(a11yPreview.value?.before).toEqual({ textPx: 13 });
    expect(a11yPreview.value?.after).toEqual({ textPx: 16.9 });
    previewA11y({ contrast: "more" });
    expect(a11yPreview.value?.before).toEqual({ textPx: 13 });
  });
});

describe("Apply and the one step back", () => {
  it("Apply keeps the draft through the real setters and saves it", () => {
    previewA11y({ textSize: "large", motion: "reduced", contrast: "more", targets: "large" });
    expect(applyA11yPreview()).toBe(true);
    expect(getTextSize()).toBe("large");
    expect(getMotion()).toBe("reduced");
    expect(contrastPref.value).toBe("more");
    expect(targetsPref.value).toBe("large");
    expect(JSON.parse(localStorage.getItem("mini.targets") ?? "null")).toBe("large");
    expect(save).toHaveBeenCalledWith("general.motion", "reduced");
    expect(save).toHaveBeenCalledWith("appearance.contrast", "more");
    expect(save).toHaveBeenCalledWith("appearance.targets", "large");
    expect(a11yPreview.value).toBeNull();
    expect(a11yApplied.value?.until).toBe(t + PUT_BACK_MS);
    expect(toasts.value.at(-1)).toMatchObject({ action: "Put back" });
    expect(timers.some((x) => x.at === t + PREVIEW_MS)).toBe(false);
  });

  it("Put back how it was restores the settings from before Apply, once", () => {
    previewA11y({ textSize: "larger", contrast: "more" });
    applyA11yPreview();
    expect(putBackApplied()).toBe(true);
    expect(getTextSize()).toBe("default");
    expect(contrastPref.value).toBe("system");
    expect(root().hasAttribute("data-contrast")).toBe(false);
    expect(save).toHaveBeenLastCalledWith("appearance.contrast", "system");
    expect(putBackApplied()).toBe(false);
  });

  it("only puts back what Apply changed", () => {
    previewA11y({ contrast: "more" });
    applyA11yPreview();
    targetsPref.value = "large"; // chosen elsewhere afterwards
    putBackApplied();
    expect(contrastPref.value).toBe("system");
    expect(targetsPref.value).toBe("large");
  });

  it("consumes the step without saving or claiming success when every applied setting changed elsewhere", () => {
    previewA11y({ textSize: "larger", contrast: "more" });
    expect(applyA11yPreview()).toBe(true);
    setTextSize("small"); setContrast("system"); // the Look panel's setters
    const savedCalls = save.mock.calls.length;
    const paintSize = vi.fn();
    const off = onTextSize(paintSize);
    try {
      expect(putBackApplied()).toBe(false);
      expect(getTextSize()).toBe("small");
      expect(contrastPref.value).toBe("system");
      expect(save).toHaveBeenCalledTimes(savedCalls);
      expect(paintSize).not.toHaveBeenCalled();
      expect(a11yApplied.value).toBeNull();
      expect(toasts.value.at(-1)?.text).toBe("These accessibility settings changed after Apply. Nothing was put back.");
      const notices = toasts.value;
      expect(putBackApplied()).toBe(false);
      expect(toasts.value).toBe(notices);
    } finally { off(); }
  });

  it("the toast's Put back does the same", () => {
    previewA11y({ filter: "greyscale" });
    applyA11yPreview();
    toasts.value.at(-1)?.onAction?.();
    expect(colorFilterPref.value).toBe("none");
  });

  it("is offered for ten minutes", () => {
    previewA11y({ contrast: "more" });
    applyA11yPreview();
    advance(PUT_BACK_MS + 1);
    expect(a11yApplied.value).toBeNull();
    expect(putBackApplied()).toBe(false);
    expect(contrastPref.value).toBe("more");
  });
});

describe("measuring the sample", () => {
  it("reads the marked parts of the real UI", () => {
    const el = document.createElement("div");
    el.setAttribute("data-m", "hair");
    el.style.borderTop = "1px solid rgb(0, 0, 0)";
    el.innerHTML = `<span data-m="text" style="font-size: 13px">a</span><p data-m="muted" style="color: rgb(118, 118, 118)">b</p>`;
    document.body.appendChild(el);
    const m = measureA11ySample(el);
    expect(m.textPx).toBe(13);
    expect(m.mutedRatio).toBeCloseTo(4.54, 1);
    el.remove();
  });
  it("a preview is a use of the lab: it is recorded while the lab is on, not while it is off", () => {
    clearLabUse();
    labA11yPreview.value = false;
    previewA11y({ contrast: "more" });
    expect(localStorage.getItem("mini.labuse.v1")).toBeNull();
    putBackPreview("asked");
    labA11yPreview.value = true;
    previewA11y({ contrast: "more" });
    expect(Object.keys(JSON.parse(localStorage.getItem("mini.labuse.v1") ?? "{}"))).toEqual(["a11ypreview"]);
    clearLabUse();
  });
});
