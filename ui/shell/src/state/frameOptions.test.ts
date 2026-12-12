// Frame options (state/frameOptions.ts): what a pack may tune on its frame, read by the frame's own table of options.
import { afterEach, describe, expect, it } from "vitest";
import { FRAME_FIELD, FRAME_OPTIONS, PACK_FRAMES, frameOptionAttrs, frameOptionCss, parseFrameOptions, type OptionSpec } from "./frameOptions";

const specs: Record<string, OptionSpec> = {
  gap: { kind: "px", min: 2, max: 20, def: 8 },
  edge: { kind: "choice", values: ["top", "bottom"], def: "top" },
  glow: { kind: "bool", def: false },
};
const saved = FRAME_OPTIONS.lamp;
afterEach(() => { FRAME_OPTIONS.lamp = saved; });
const withSpecs = () => { FRAME_OPTIONS.lamp = specs; };
const errorsOf = (raw: unknown): string[] => { const r = parseFrameOptions("lamp", raw); return r.ok ? [] : r.errors; };

describe("the frames", () => {
  it("are ten, each with a table of options that starts empty until its frame's task fills it", () => {
    expect(PACK_FRAMES).toEqual(["classic", "lamp", "ruler", "leaf", "wall", "poster", "island", "dial", "sheet", "tint"]);
    const built = new Set(["lamp", "ruler", "leaf", "wall", "island", "dial", "sheet", "tint"]);
    for (const f of PACK_FRAMES) if (!built.has(f)) expect(FRAME_OPTIONS[f]).toEqual({});
  });
  it("give the ruler its closed and open widths, held to the mock's ranges", () => {
    expect(FRAME_OPTIONS.ruler).toEqual({ width: { kind: "px", min: 48, max: 72, def: 56 }, open: { kind: "px", min: 240, max: 360, def: 300 } });
    expect(parseFrameOptions("ruler", undefined)).toEqual({ ok: true, options: { width: 56, open: 300 } });
    expect(parseFrameOptions("ruler", { width: 20, open: 999 })).toEqual({ ok: true, options: { width: 48, open: 360 } });
    expect(frameOptionCss({ width: 60, open: 280 }, FRAME_OPTIONS.ruler)).toEqual({ "fo-width": "60px", "fo-open": "280px" });
    const r = parseFrameOptions("ruler", { open: "wide" });
    expect(r.ok ? [] : r.errors).toEqual(["frameOptions.open must be a number"]);
  });
  it("give the leaf its width, held to the mock's range", () => {
    expect(FRAME_OPTIONS.leaf).toEqual({ width: { kind: "px", min: 200, max: 280, def: 236 } });
    expect(parseFrameOptions("leaf", undefined)).toEqual({ ok: true, options: { width: 236 } });
    expect(parseFrameOptions("leaf", { width: 999 })).toEqual({ ok: true, options: { width: 280 } });
    expect(frameOptionCss({ width: 220 }, FRAME_OPTIONS.leaf)).toEqual({ "fo-width": "220px" });
  });
  it("give the wall its width, held to the mock's range", () => {
    expect(FRAME_OPTIONS.wall).toEqual({ width: { kind: "px", min: 240, max: 300, def: 272 } });
    expect(parseFrameOptions("wall", undefined)).toEqual({ ok: true, options: { width: 272 } });
    expect(parseFrameOptions("wall", { width: 100 })).toEqual({ ok: true, options: { width: 240 } });
    expect(frameOptionCss({ width: 280 }, FRAME_OPTIONS.wall)).toEqual({ "fo-width": "280px" });
  });
  it("give the lamp one option, glow, on unless a pack turns it off", () => {
    expect(FRAME_OPTIONS.lamp).toEqual({ glow: { kind: "bool", def: true } });
    expect(parseFrameOptions("lamp", undefined)).toEqual({ ok: true, options: { glow: true } });
    expect(parseFrameOptions("lamp", { glow: false })).toEqual({ ok: true, options: { glow: false } });
    expect(errorsOf({ glow: "yes" })).toEqual(["frameOptions.glow must be true or false"]);
  });
  it("give the dial one choice, its corner, bottom-left unless a pack says bottom-right, marked on the root for its stylesheet", () => {
    expect(FRAME_OPTIONS.dial).toEqual({ corner: { kind: "choice", values: ["bottom-left", "bottom-right"], def: "bottom-left" } });
    expect(parseFrameOptions("dial", undefined)).toEqual({ ok: true, options: { corner: "bottom-left" } });
    expect(parseFrameOptions("dial", { corner: "bottom-right" })).toEqual({ ok: true, options: { corner: "bottom-right" } });
    expect(parseFrameOptions("dial", { corner: "top-left" })).toEqual({ ok: false, errors: ["frameOptions.corner must be one of bottom-left, bottom-right"] });
    expect(frameOptionAttrs({ corner: "bottom-right" }, FRAME_OPTIONS.dial)).toEqual({ "data-fo-corner": "bottom-right" });
  });

  it("give the island one option, glass, on unless a pack turns it off, marked on the root for its stylesheet", () => {
    expect(FRAME_OPTIONS.island).toEqual({ glass: { kind: "bool", def: true } });
    expect(parseFrameOptions("island", undefined)).toEqual({ ok: true, options: { glass: true } });
    expect(parseFrameOptions("island", { glass: false })).toEqual({ ok: true, options: { glass: false } });
    expect(frameOptionAttrs({ glass: false }, FRAME_OPTIONS.island)).toEqual({ "data-fo-glass": "false" });
  });
  it("give the tint one choice, its preset, lilac unless a pack names another, marked on the root for its stylesheet", () => {
    expect(FRAME_OPTIONS.tint).toEqual({ preset: { kind: "choice", values: ["lilac", "peach", "mint", "sky", "graphite"], def: "lilac" } });
    expect(parseFrameOptions("tint", undefined)).toEqual({ ok: true, options: { preset: "lilac" } });
    for (const preset of ["lilac", "peach", "mint", "sky", "graphite"]) expect(parseFrameOptions("tint", { preset })).toEqual({ ok: true, options: { preset } });
    expect(parseFrameOptions("tint", { preset: "teal" })).toEqual({ ok: false, errors: ["frameOptions.preset must be one of lilac, peach, mint, sky, graphite"] });
    expect(parseFrameOptions("tint", { preset: 3 }).ok).toBe(false);
    expect(parseFrameOptions("tint", { accent: "#fff" })).toEqual({ ok: false, errors: ["frameOptions.accent is not an option of the tint frame"] });
    expect(frameOptionAttrs({ preset: "mint" }, FRAME_OPTIONS.tint)).toEqual({ "data-fo-preset": "mint" });
  });
  it("give the sheet two options, the bar's dock and the grain, bottom and on unless a pack says otherwise", () => {
    expect(FRAME_OPTIONS.sheet).toEqual({ dock: { kind: "choice", values: ["bottom", "top"], def: "bottom" }, grain: { kind: "bool", def: true } });
    expect(parseFrameOptions("sheet", undefined)).toEqual({ ok: true, options: { dock: "bottom", grain: true } });
    expect(parseFrameOptions("sheet", { dock: "top", grain: false })).toEqual({ ok: true, options: { dock: "top", grain: false } });
    expect(parseFrameOptions("sheet", { dock: "left" })).toEqual({ ok: false, errors: ["frameOptions.dock must be one of bottom, top"] });
    expect(frameOptionAttrs({ dock: "top", grain: false }, FRAME_OPTIONS.sheet)).toEqual({ "data-fo-dock": "top", "data-fo-grain": "false" });
  });
  it("say which field of the page each one reads", () => {
    expect(FRAME_FIELD).toEqual({ classic: "none", lamp: "pane", ruler: "pane", leaf: "pane", wall: "pane", poster: "pane", island: "focused", dial: "pane", sheet: "focused", tint: "pane" });
  });
});

describe("reading frame options", () => {
  it("gives nothing for a frame with no options, and refuses a name it does not have", () => {
    expect(parseFrameOptions("classic", undefined)).toEqual({ ok: true, options: {} });
    expect(errorsOf({ gap: 4 })).toEqual(["frameOptions.gap is not an option of the lamp frame"]);
  });
  it("takes the default for every option left out", () => {
    withSpecs();
    expect(parseFrameOptions("lamp", {})).toEqual({ ok: true, options: { gap: 8, edge: "top", glow: false } });
    expect(parseFrameOptions("lamp", undefined)).toEqual({ ok: true, options: { gap: 8, edge: "top", glow: false } });
  });
  it("clamps a px value into its range instead of refusing it", () => {
    withSpecs();
    expect(parseFrameOptions("lamp", { gap: 99 })).toMatchObject({ ok: true, options: { gap: 20 } });
    expect(parseFrameOptions("lamp", { gap: -3 })).toMatchObject({ ok: true, options: { gap: 2 } });
    expect(parseFrameOptions("lamp", { gap: 12 })).toMatchObject({ ok: true, options: { gap: 12 } });
  });
  it("refuses a px value that is not a number, a choice outside its values, and a bool that is not one", () => {
    withSpecs();
    expect(errorsOf({ gap: "wide" })).toEqual(["frameOptions.gap must be a number"]);
    expect(errorsOf({ gap: Number.NaN })).toEqual(["frameOptions.gap must be a number"]);
    expect(errorsOf({ edge: "left" })).toEqual(["frameOptions.edge must be one of top, bottom"]);
    expect(errorsOf({ glow: "yes" })).toEqual(["frameOptions.glow must be true or false"]);
  });
  it("refuses options that are not an object", () => {
    expect(errorsOf([1])).toEqual(["frameOptions must be an object"]);
    expect(errorsOf("x")).toEqual(["frameOptions must be an object"]);
  });
});

describe("writing frame options out", () => {
  const options = { gap: 12, edge: "bottom", glow: true };
  it("writes px values as --fo-* custom properties", () => {
    expect(frameOptionCss(options, specs)).toEqual({ "fo-gap": "12px" });
  });
  it("writes choices and bools as data-fo-* attributes", () => {
    expect(frameOptionAttrs(options, specs)).toEqual({ "data-fo-edge": "bottom", "data-fo-glow": "true" });
  });
});
