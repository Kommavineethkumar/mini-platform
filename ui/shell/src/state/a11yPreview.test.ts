// Accessibility that previews (state/a11yPreview.ts): what differs between two settings, what Apply keeps (never the
// colour-vision check), the sentences the preview bar says, the numbers measured before and after, and the parsers that
// read them off the real UI.
import { describe, expect, it } from "vitest";
import {
  A11Y_FIELDS, CVD_MATRICES, KEPT_FIELDS, changeLabel, changedFields, describeChanges, diffMeasures, effectiveMotion, feMatrix,
  flattenLayers, formatCountdown, hasKeepable, keepable, motionDraft, parseDuration, parsePx, ratioOver, readColor, type A11ySettings,
} from "./a11yPreview";

const base: A11ySettings = { textSize: "default", motion: "system", transparency: "system", contrast: "system", targets: "default", filter: "none", vision: "none" };

describe("what changed", () => {
  it("lists the fields that differ, in row order", () => {
    expect(changedFields(base, base)).toEqual([]);
    expect(changedFields(base, { ...base, contrast: "more", textSize: "larger" })).toEqual(["textSize", "contrast"]);
    expect(A11Y_FIELDS).toHaveLength(7);
  });
  it("keeps every field but the colour-vision check", () => {
    expect(KEPT_FIELDS).not.toContain("vision");
    expect(hasKeepable(base, { ...base, vision: "deuteranopia" })).toBe(false);
    expect(hasKeepable(base, { ...base, vision: "deuteranopia", filter: "greyscale" })).toBe(true);
    expect(keepable(base, { ...base, vision: "tritanopia", targets: "large" })).toEqual({ ...base, targets: "large" });
  });
  it("says it in short names joined like a sentence", () => {
    expect(describeChanges(base, base)).toBe("");
    expect(describeChanges(base, { ...base, textSize: "larger" })).toBe("Larger text");
    expect(describeChanges(base, { ...base, textSize: "larger", contrast: "more" })).toBe("Larger text and Increase contrast");
    expect(describeChanges(base, { ...base, textSize: "small", motion: "reduced", targets: "large" })).toBe("Small text, Reduce motion and Bigger targets");
    expect(changeLabel("filter", { ...base, filter: "greyscale" })).toBe("Greyscale");
    expect(changeLabel("vision", { ...base, vision: "protanopia" })).toMatch(/^Check: .*red-blind/);
    expect(changeLabel("motion", base, true)).toBe("Motion as your system (reduced)");
    expect(changeLabel("transparency", { ...base, transparency: "reduced" })).toBe("Reduce transparency");
  });
});

describe("motion", () => {
  it("follows the OS under system", () => {
    expect(effectiveMotion("system", true)).toBe("reduced");
    expect(effectiveMotion("system", false)).toBe("full");
    expect(effectiveMotion("full", true)).toBe("full");
  });
  it("picking what system already gives stays system, so it is not a change", () => {
    expect(motionDraft("system", "reduced", true)).toBe("system");
    expect(motionDraft("system", "reduced", false)).toBe("reduced");
    expect(motionDraft("full", "full", true)).toBe("full");
    expect(motionDraft("reduced", "full", false)).toBe("full");
  });
});

describe("the numbers on the real UI", () => {
  it("lists only the numbers that changed, formatted", () => {
    const rows = diffMeasures({ textPx: 13, mutedRatio: 5.12, hairRatio: 1.4, targetPx: 28, durMs: 220 }, { textPx: 16.9, mutedRatio: 8.31, hairRatio: 1.4, targetPx: 44, durMs: 90 });
    expect(rows).toEqual([
      { id: "textPx", label: "Body text", from: "13 px", to: "16.9 px" },
      { id: "mutedRatio", label: "Secondary text contrast", from: "5.1:1", to: "8.3:1" },
      { id: "targetPx", label: "Button height", from: "28 px", to: "44 px" },
      { id: "durMs", label: "Animation length", from: "220 ms", to: "90 ms" },
    ]);
  });
  it("leaves out a number missing on either side, and tiny drifts", () => {
    expect(diffMeasures({ textPx: 13 }, {})).toEqual([]);
    expect(diffMeasures({ targetPx: 28.2 }, { targetPx: 28.4 })).toEqual([]);
    expect(diffMeasures({ durMs: NaN }, { durMs: 90 })).toEqual([]);
  });
  it("parses CSS times, px lengths and colours", () => {
    expect(parseDuration("90ms")).toBe(90);
    expect(parseDuration(" 0.2s")).toBe(200);
    expect(parseDuration("var(--x)")).toBeUndefined();
    expect(parseDuration(undefined)).toBeUndefined();
    expect(parsePx("13px")).toBe(13);
    expect(parsePx("1em")).toBeUndefined();
    expect(readColor("rgb(255, 0, 0)")).toEqual({ rgb: [1, 0, 0], alpha: 1 });
    expect(readColor("color(srgb 1 1 1 / 0.5)")).toEqual({ rgb: [1, 1, 1], alpha: 0.5 });
    expect(readColor("color(srgb 0 0 0)")).toEqual({ rgb: [0, 0, 0], alpha: 1 });
    expect(readColor("oklch(50% 0.1 200)")).toBeNull();
    expect(readColor("")).toBeNull();
  });
  it("flattens see-through layers onto the page and measures contrast over them", () => {
    expect(flattenLayers([], [1, 1, 1])).toEqual([1, 1, 1]);
    expect(flattenLayers([{ rgb: [0, 0, 0], alpha: 0.5 }], [1, 1, 1])).toEqual([0.5, 0.5, 0.5]);
    // The innermost layer is first: a half-black film over a solid red card.
    expect(flattenLayers([{ rgb: [0, 0, 0], alpha: 0.5 }, { rgb: [1, 0, 0], alpha: 1 }], [1, 1, 1])).toEqual([0.5, 0, 0]);
    expect(ratioOver({ rgb: [0, 0, 0], alpha: 1 }, [1, 1, 1])).toBeCloseTo(21, 5);
    expect(ratioOver(null, [1, 1, 1])).toBeUndefined();
    expect(ratioOver({ rgb: [0, 0, 0], alpha: 0 }, [1, 1, 1])).toBeCloseTo(1, 5);
  });
});

describe("colour-vision matrices", () => {
  it("are 3×3, keep white white (rows sum to 1) and become 4×5 feColorMatrix values", () => {
    for (const m of Object.values(CVD_MATRICES)) {
      expect(m).toHaveLength(9);
      for (let r = 0; r < 3; r++) expect(m[r * 3]! + m[r * 3 + 1]! + m[r * 3 + 2]!).toBeCloseTo(1, 2);
      expect(feMatrix(m).split(" ")).toHaveLength(20);
    }
    expect(feMatrix([1, 0, 0, 0, 1, 0, 0, 0, 1])).toBe("1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0");
  });
});

it("formats the countdown", () => {
  expect(formatCountdown(60_000)).toBe("1:00");
  expect(formatCountdown(44_100)).toBe("0:45");
  expect(formatCountdown(-5)).toBe("0:00");
});
