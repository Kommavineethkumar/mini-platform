// @vitest-environment happy-dom
// The numbers beside Transparency and the colour filter (labs.a11ypreview): read from what the real page computes, left out
// when the page cannot say (a colour-vision check is an SVG filter and has no number).
import { afterEach, beforeEach, expect, it } from "vitest";
import { diffMeasures, parseBlur, parseColourPct } from "./a11yPreview";
import { measureA11ySample } from "./a11yPreviewStore";

it("reads the blur of a backdrop filter, and 0 for none", () => {
  expect(parseBlur("blur(16px) saturate(1.6)")).toBe(16);
  expect(parseBlur("none")).toBe(0);
  expect(parseBlur("")).toBeUndefined();
  expect(parseBlur(undefined)).toBeUndefined();
});

it("reads how much colour a filter leaves, and nothing for an SVG filter", () => {
  expect(parseColourPct("none")).toBe(100);
  expect(parseColourPct("grayscale(1)")).toBe(0);
  expect(parseColourPct("grayscale(0.25)")).toBe(75);
  expect(parseColourPct("grayscale(50%)")).toBe(50);
  expect(parseColourPct('url("#mini-cvd-protanopia")')).toBeUndefined();
  expect(parseColourPct("")).toBeUndefined();
});

it("lists the new numbers when they changed, and skips an unreadable side", () => {
  const rows = diffMeasures({ blurPx: 16, glassPct: 96, colourPct: 100 }, { blurPx: 0, glassPct: 100, colourPct: 0 });
  expect(rows.map((r) => [r.id, r.from, r.to])).toEqual([
    ["blurPx", "16 px", "0 px"], ["glassPct", "96 %", "100 %"], ["colourPct", "100 %", "0 %"],
  ]);
  expect(diffMeasures({ colourPct: 100 }, {})).toEqual([]);
});

// The shell's own rules for these (kit/tokens.css and styles.css), reduced to what the sample reads.
const CSS = `
:root { --mat-regular: rgba(250,250,252,.96); --mat-regular-filter: blur(16px) saturate(1.6); filter: none; }
:root[data-transparency="reduced"] { --mat-regular: rgb(250,250,252); --mat-regular-filter: none; }
:root[data-filter="greyscale"] { filter: grayscale(1); }
:root[data-vision="protanopia"] { filter: url(#mini-cvd-protanopia); }
.g { background: var(--mat-regular); backdrop-filter: var(--mat-regular-filter); }`;
let style: HTMLStyleElement;
let sample: HTMLElement;
beforeEach(() => {
  style = document.createElement("style");
  style.textContent = CSS;
  document.head.appendChild(style);
  sample = document.createElement("div");
  sample.innerHTML = '<div data-m="glass" class="g">Menu</div>';
  document.body.appendChild(sample);
});
afterEach(() => {
  style.remove();
  sample.remove();
  for (const a of ["data-transparency", "data-filter", "data-vision"]) document.documentElement.removeAttribute(a);
});

it("measures glass opacity, blur and colour on the real page, before and after the attributes change", () => {
  const before = measureA11ySample(sample);
  document.documentElement.setAttribute("data-transparency", "reduced");
  document.documentElement.setAttribute("data-filter", "greyscale");
  const after = measureA11ySample(sample);
  expect(diffMeasures(before, after).map((r) => `${r.id} ${r.from} -> ${r.to}`)).toEqual([
    "blurPx 16 px -> 0 px", "glassPct 96 % -> 100 %", "colourPct 100 % -> 0 %",
  ]);
});

it("gives a colour-vision check no number", () => {
  const before = measureA11ySample(sample);
  document.documentElement.setAttribute("data-vision", "protanopia");
  const after = measureA11ySample(sample);
  expect(after.colourPct).toBeUndefined();
  expect(diffMeasures(before, after).some((r) => r.id === "colourPct")).toBe(false);
});
