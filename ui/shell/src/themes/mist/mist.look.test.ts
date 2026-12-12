// @vitest-environment happy-dom
// The Mist theme file (ui/shell/src/themes/mist/theme.json, spec section 8), parsed directly and not through the registry
// (Mist is not a built-in yet). It holds the numbers of spec 8.1 as thresholds, recomputed from the file with the repository's
// own contrast formula, so a change to a colour fails here; one snapshot table holds the 8.1 numbers as data so that such a
// change shows as a single reviewable diff. It also holds the compiled output of spec 3.3 and the Z6 difference between targets.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { blendOver, contrastRatio, parseColor, type Rgb } from "@mini/kit";
import { LOOK_SLOTS, compileLook } from "@mini/sdk/theme-look";
import { withBoot } from "../../frame/AppFrame";
import { contrastPref, setAppearanceDepsForTests } from "../../state/appearance";
import { themePref } from "../../state/store";
import { PACK_EDGE_MIN, packLook, parseThemePack, themePackCss, setThemePack, userPacks, type PackMode, type PackPalette, type ThemePack } from "../../state/themePack";

const raw: unknown = JSON.parse(readFileSync(join(__dirname, "theme.json"), "utf8"));
const parsed = parseThemePack(raw);
if (!parsed.ok) throw new Error(`mist/theme.json does not parse: ${parsed.errors.join("; ")}`);
const mist: ThemePack = parsed.pack;

const MODES: readonly PackMode[] = ["light", "dark"];
const SURFACES = ["ground", "raised", "raised2", "desk", "side", "wash", "field"] as const;
const INKS = ["ink", "ink2", "muted", "faint"] as const;
const TEXT_MIN = 4.5;
const MARK_MIN = 3;
const MARKS = ["tab-pill", "row-sel-ink", "row-sel-tile", "row-sel-badge", "chip-sh", "check-circle", "check-dashed", "ph-accent", "label-plain"];

/** The theme's own tokens for one mode, as `compileLook` reads them (the palette is already long hex). */
function tokens(p: PackPalette): Record<string, string> {
  const t: Record<string, string> = {};
  for (const s of SURFACES) t[s] = p[s];
  for (const k of INKS) t[k] = p[k];
  if (p.accent && p.onAccent) { t.accent = p.accent; t["on-accent"] = p.onAccent; }
  if (p.hair) t.hair = p.hair;
  for (const [k, v] of Object.entries(p.x)) t[k] = v;
  return t;
}
const ink = (p: PackPalette, k: (typeof INKS)[number]): string => p[k];
const rgbOf = (hex: string): Rgb => {
  const c = parseColor(hex);
  if (!c) throw new Error(`${hex} is not a colour`);
  return c.rgb;
};
const round2 = (n: number): number => Math.round(n * 100) / 100;
const worst = (p: PackPalette, fill: string, from: readonly (typeof INKS)[number][] = INKS): number[] => from.map((k) => contrastRatio(ink(p, k), fill));

/**
 * The chip's fill with the kit's washes over it (ui/kit/src/parts/chip.css, ui/kit/src/tokens.css): hover is --sel, press is --press
 * over --sel. White at .085 and .075 in dark, black at .06 and .065 in light; the theme cannot set them. Written out here, not read
 * from themePack, so a wrong constant there cannot hide a failing pair.
 */
const KIT_WASH: Record<PackMode, { rgb: Rgb; sel: number; press: number }> = {
  light: { rgb: [0, 0, 0], sel: 0.06, press: 0.065 },
  dark: { rgb: [1, 1, 1], sel: 0.085, press: 0.075 },
};
/** The same constants read from the kit's own tokens, so an edit to --sel or --press in tokens.css fails here and not only at parse time. */
describe("Mist's chip washes are the kit's", () => {
  const css = readFileSync(join(__dirname, "../../../../kit/src/tokens.css"), "utf8");
  for (const [mode, opener] of [["light", ":root, .mini {"], ["dark", ".dark, .mini.dark {"]] as const) {
    it(`${mode}: --sel and --press in tokens.css are KIT_WASH`, () => {
      const at = css.indexOf(opener);
      expect(at).toBeGreaterThanOrEqual(0);
      const b = css.slice(at, css.indexOf("\n}", at));
      for (const name of ["sel", "press"] as const) {
        const m = new RegExp(`--${name}:rgba\\((\\d+),(\\d+),(\\d+),([\\d.]+)\\)`).exec(b);
        expect(m, `--${name}`).not.toBeNull();
        expect([Number(m?.[1]) / 255, Number(m?.[2]) / 255, Number(m?.[3]) / 255]).toEqual(KIT_WASH[mode].rgb);
        expect(Number(m?.[4])).toBe(KIT_WASH[mode][name]);
      }
    });
  }
});
function chipStates(mode: PackMode): [string, string][] {
  const w = KIT_WASH[mode];
  const paint = (under: string, a: number): string => `#${blendOver(w.rgb, a, rgbOf(under)).map((n) => Math.round(n * 255).toString(16).padStart(2, "0")).join("")}`;
  const rest = packLook(mist, mode).c["chip-c"] as string;
  const hovered = paint(rest, w.sel);
  return [["hovered", hovered], ["pressed", paint(hovered, w.press)]];
}

/** The fills of the look (every `fill` slot Mist sets) other than the accent-derived tile, as compiled for an app. */
function plainFills(mode: PackMode): [string, string][] {
  const c = packLook(mist, mode).c;
  return LOOK_SLOTS.flatMap((s) => (s.kind === "fill" && s.variable !== null && s.variable !== "tilea-c" && s.variable in c ? [[`${s.component}.${s.state}.${s.slot}`, c[s.variable] as string] as [string, string]] : []));
}
/** `tile-accent.rest.fill` under the two extreme accents (spec 1.6 C1, C4): per ink, the worse of the two. */
function accentFillWorst(mode: PackMode): number[] {
  const p = mist[mode];
  const fills = ["#000000", "#ffffff"].map((accent) => compileLook(mist.look, tokens(p), { target: "app", accent }).c["tilea-c"] as string);
  return INKS.map((k) => Math.min(...fills.map((f) => contrastRatio(ink(p, k), f))));
}
/** The edge layer of a field shadow: not inset, blur 0, spread 1 or more. Its colour is the edge, see-through or not. */
function edgeOf(shadow: string): string {
  const edge = shadow.split(", ").map((l) => /^0px 0px 0px ([1-9]\d*)px (#[0-9a-f]{6}(?:[0-9a-f]{2})?)$/.exec(l)).find((m) => m !== null);
  if (!edge?.[2]) throw new Error(`no edge layer in ${shadow}`);
  return edge[2];
}
/** A colour that may be see-through, as it is drawn on an opaque one. */
function drawnOn(colour: string, under: string): string {
  const c = parseColor(colour);
  if (!c) throw new Error(`${colour} is not a colour`);
  return `#${blendOver(c.rgb, c.alpha, rgbOf(under)).map((n) => Math.round(n * 255).toString(16).padStart(2, "0")).join("")}`;
}
/** How far a field's edge stands from the surface it is drawn on, at its faintest. */
const edgeWorst = (mode: PackMode, shadow: string): number => Math.min(...SURFACES.map((s) => contrastRatio(drawnOn(edgeOf(shadow), mist[mode][s]), mist[mode][s])));

const EXPECTED: Record<PackMode, { c: Record<string, string>; m: string[] }> = {
  light: {
    c: {
      "tab-sel-c": "#eeeeee",
      "seg-c": "#f4f4f4",
      "seg-r": "999px",
      "thumb-c": "#ffffff",
      "thumb-r": "999px",
      "thumb-sh": "0px 1px 3px 0px #1111111f",
      "row-r": "14px",
      "row-hov-c": "#f2f2f2",
      "row-sel-c": "#eeeeee",
      "row-sel-ink-c": "#111111",
      "row-sel-tile-c": "#ffffff",
      "row-sel-badge-c": "#ffffff",
      "tile-c": "#f4f4f4",
      "tile-r": "10px",
      "tile-sh": "none",
      "tilea-c": "#eff3fb",
      "tilea-sh": "inset 0px 0px 0px 1px #2f6bd024, inset 0px -2px 0px 0px #2f6bd038",
      "badge-c": "#f4f4f4",
      "badge-r": "999px",
      "chip-c": "#ffffff",
      "chip-r": "999px",
      "chip-sh": "0px 0px 0px 1px #0000000f, 0px 1px 2px 0px #11111114",
      "btn-c": "#f4f4f4",
      "btn-r": "12px",
      "btn-sh": "none",
      "btn-hov-sh": "0px 1px 3px 0px #1111111f",
      "field-r": "34px",
      "field-sh": "0px 0px 0px 1px #0000000f, 0px 8px 40px 0px #2f6bd029",
      "field-hov-sh": "0px 0px 0px 1px #11111124, 0px 8px 40px 0px #2f6bd038",
      "card-r": "16px",
      "card-sh": "0px 0px 0px 1px #0000000f, 0px 1px 1px 0px #1111110f",
      "group-c": "#f4f4f4",
      "group-r": "26px",
      "group-sh": "none",
      "label-wt": "500",
      "pop-c": "#ffffff",
      "pop-r": "16px",
      "pop-sh": "0px 0px 0px 1px #0000000f, 0px 12px 32px 0px #11111129",
      "dlg-r": "26px",
    },
    m: MARKS,
  },
  dark: {
    c: {
      "tab-sel-c": "#282828",
      "seg-c": "#1f1f1f",
      "seg-r": "999px",
      "thumb-c": "#2e2e2e",
      "thumb-r": "999px",
      "thumb-sh": "0px 1px 3px 0px #0000001f",
      "row-r": "14px",
      "row-hov-c": "#222222",
      "row-sel-c": "#282828",
      "row-sel-ink-c": "#f2f2f2",
      "row-sel-tile-c": "#2e2e2e",
      "row-sel-badge-c": "#2e2e2e",
      "tile-c": "#1f1f1f",
      "tile-r": "10px",
      "tile-sh": "none",
      "tilea-c": "#1c1f25",
      "tilea-sh": "inset 0px 0px 0px 1px #7ba5ee24, inset 0px -2px 0px 0px #7ba5ee38",
      "badge-c": "#1f1f1f",
      "badge-r": "999px",
      "chip-c": "#1a1a1a",
      "chip-r": "999px",
      "chip-sh": "0px 0px 0px 1px #ffffff1a, 0px 1px 2px 0px #00000014",
      "btn-c": "#1f1f1f",
      "btn-r": "12px",
      "btn-sh": "none",
      "btn-hov-sh": "0px 1px 3px 0px #0000001f",
      "field-r": "34px",
      "field-sh": "0px 0px 0px 1px #ffffff1a, 0px 8px 40px 0px #7ba5ee29",
      "field-hov-sh": "0px 0px 0px 1px #f2f2f224, 0px 8px 40px 0px #7ba5ee38",
      "card-r": "16px",
      "card-sh": "0px 0px 0px 1px #ffffff1a, 0px 1px 1px 0px #0000000f",
      "group-c": "#1f1f1f",
      "group-r": "26px",
      "group-sh": "none",
      "label-wt": "500",
      "pop-c": "#141414",
      "pop-r": "16px",
      "pop-sh": "0px 0px 0px 1px #ffffff1a, 0px 12px 32px 0px #00000029",
      "dlg-r": "26px",
    },
    m: MARKS,
  },
};


describe("Mist: the file", () => {
  it("parses with no errors, as a format 2, classic-frame, full-sidebar, solid theme", () => {
    expect(parsed.ok).toBe(true);
    expect(mist.id).toBe("mist");
    expect(mist.format).toBe(2);
    expect(mist.frame).toBe("classic");
    expect(mist.layout.sidebar).toBe("full");
    expect(mist.material).toBe("solid");
    expect(mist.look).toBeDefined();
  });

  it("has seven own tokens in each mode (the limit is 24)", () => {
    for (const mode of MODES) expect(Object.keys(mist[mode].x).sort()).toEqual(["x-check-ring", "x-chip", "x-fill", "x-lift", "x-pick", "x-shade", "x-soft"]);
  });

  it("draws the selected tab and row from x-pick, and hover from x-soft", () => {
    for (const mode of MODES) {
      const c = packLook(mist, mode).c;
      expect(c["tab-sel-c"]).toBe(mist[mode].x["x-pick"]);
      expect(c["row-sel-c"]).toBe(mist[mode].x["x-pick"]);
      expect(c["row-hov-c"]).toBe(mist[mode].x["x-soft"]);
    }
  });
});

describe("Mist: contrast (spec 8.1 as thresholds)", () => {
  it("every plain fill keeps ink, ink2, muted and faint at 4.5 or more", () => {
    for (const mode of MODES) {
      const fills = plainFills(mode);
      expect(fills.length, mode).toBeGreaterThanOrEqual(10);
      for (const [name, fill] of fills) for (const [i, r] of worst(mist[mode], fill).entries()) expect(r, `${mode} ${name} ${fill} ${INKS[i]}`).toBeGreaterThanOrEqual(TEXT_MIN);
    }
  });

  it("every accent fill's worst case keeps ink, ink2 and muted at 4.5 or more and faint at 3 or more", () => {
    for (const mode of MODES) {
      const [a, b, c, d] = accentFillWorst(mode);
      for (const [name, r] of [["ink", a], ["ink2", b], ["muted", c]] as const) expect(r, `${mode} ${name}`).toBeGreaterThanOrEqual(TEXT_MIN);
      expect(d, `${mode} faint`).toBeGreaterThanOrEqual(MARK_MIN);
    }
  });

  it("the seven surfaces keep all four inks at 4.5 or more", () => {
    for (const mode of MODES) for (const s of SURFACES) for (const [i, r] of worst(mist[mode], mist[mode][s]).entries()) expect(r, `${mode} ${s} ${INKS[i]}`).toBeGreaterThanOrEqual(TEXT_MIN);
  });

  it("the field edge is a hairline: PACK_EDGE_MIN or more against every surface, and stronger on hover", () => {
    for (const mode of MODES) {
      const c = packLook(mist, mode).c;
      const rest = edgeWorst(mode, c["field-sh"] as string);
      expect(rest, `${mode} rest`).toBeGreaterThanOrEqual(PACK_EDGE_MIN);
      expect(edgeWorst(mode, c["field-hov-sh"] as string), `${mode} hover`).toBeGreaterThan(rest);
    }
  });

  it("the popover edge is a hairline against every surface, the card's own line, and the popover is deeper than a card", () => {
    for (const mode of MODES) {
      const c = packLook(mist, mode).c;
      expect(edgeWorst(mode, c["pop-sh"] as string), mode).toBeGreaterThanOrEqual(PACK_EDGE_MIN);
      expect(edgeOf(c["pop-sh"] as string), mode).toBe(edgeOf(c["card-sh"] as string));
      const blur = (shadow: string) => Math.max(...shadow.split(", ").map((l) => Number(/^\S+ \S+ (\d+)px /.exec(l)?.[1] ?? 0)));
      expect(blur(c["pop-sh"] as string), mode).toBeGreaterThan(blur(c["card-sh"] as string));
    }
  });

  it("a popover is drawn on the raised surface, at the card's radius, and a dialog at the group's", () => {
    for (const mode of MODES) {
      const c = packLook(mist, mode).c;
      expect(c["pop-c"], mode).toBe(mist[mode].raised);
      expect(c["pop-r"], mode).toBe(c["card-r"]);
      expect(c["dlg-r"], mode).toBe(c["group-r"]);
    }
  });

  it("a selected row's ink keeps 4.5 on its fill", () => {
    for (const mode of MODES) {
      const c = packLook(mist, mode).c;
      expect(contrastRatio(c["row-sel-ink-c"] as string, c["row-sel-c"] as string), mode).toBeGreaterThanOrEqual(TEXT_MIN);
    }
  });

  it("sets no chip glyph, so a chip's icon takes the chip's ink (C16)", () => {
    expect(JSON.stringify(raw)).not.toContain("glyph");
    for (const mode of MODES) {
      const look = packLook(mist, mode);
      expect(look.c, mode).not.toHaveProperty("chip-glyph-c");
      expect(look.m, mode).not.toContain("chip-glyph");
    }
  });

  it("a chip keeps 4.5 for ink, ink2 and muted on its hovered and its pressed fill, in both modes (C2)", () => {
    for (const mode of MODES) {
      const p = mist[mode];
      for (const [state, fill] of chipStates(mode)) for (const k of ["ink", "ink2", "muted"] as const) expect(contrastRatio(ink(p, k), fill), `${mode} chip ${state} ${k}`).toBeGreaterThanOrEqual(TEXT_MIN);
    }
  });

  it("a hovered row differs from the sidebar plane by at least 1.05, in both modes", () => {
    for (const mode of MODES) expect(contrastRatio(packLook(mist, mode).c["row-hov-c"] as string, mist[mode].side), mode).toBeGreaterThanOrEqual(1.05);
  });

  it("a selected row stands further from the ground than a hovered one, and neither is the grouping grey", () => {
    for (const mode of MODES) {
      const c = packLook(mist, mode).c;
      const away = (fill: string) => contrastRatio(fill, mist[mode].ground);
      expect(away(c["row-sel-c"] as string), mode).toBeGreaterThan(away(c["row-hov-c"] as string));
      expect(c["row-hov-c"]).not.toBe(mist[mode].x["x-fill"]);
      expect(c["row-sel-c"]).not.toBe(mist[mode].x["x-fill"]);
    }
  });
});


/** Spec 8.1 as data: the ratios of ink, ink2, muted, faint on each surface and fill, to two decimals. A change to a Mist colour shows here as one diff. */
const TABLE: Record<PackMode, Record<string, number[]>> = {
  light: {
    "ground": [18.88, 15.52, 6.29, 5.25],
    "raised": [18.88, 15.52, 6.29, 5.25],
    "raised2": [17.17, 14.11, 5.72, 4.77],
    "desk": [17.17, 14.11, 5.72, 4.77],
    "side": [17.94, 14.74, 5.97, 4.99],
    "wash": [17.17, 14.11, 5.72, 4.77],
    "field": [18.88, 15.52, 6.29, 5.25],
    "tab.selected.fill": [16.28, 13.38, 5.42, 4.53],
    "seg.rest.fill": [17.17, 14.11, 5.72, 4.77],
    "seg-thumb.rest.fill": [18.88, 15.52, 6.29, 5.25],
    "row.hover.fill": [16.87, 13.87, 5.62, 4.69],
    "row.selected.fill": [16.28, 13.38, 5.42, 4.53],
    "row.selected.tile-fill": [18.88, 15.52, 6.29, 5.25],
    "row.selected.badge-fill": [18.88, 15.52, 6.29, 5.25],
    "tile.rest.fill": [17.17, 14.11, 5.72, 4.77],
    "badge.rest.fill": [17.17, 14.11, 5.72, 4.77],
    "chip.rest.fill": [18.88, 15.52, 6.29, 5.25],
    "chip.rest.fill while hovered": [16.57, 13.62, 5.52, 4.61],
    "chip.rest.fill while pressed": [14.30, 11.76, 4.76, 3.98],
    "button.rest.fill": [17.17, 14.11, 5.72, 4.77],
    "group.rest.fill": [17.17, 14.11, 5.72, 4.77],
    "popover.rest.fill": [18.88, 15.52, 6.29, 5.25],
    "tile-accent.rest.fill (worst accent)": [15.84, 13.02, 5.27, 4.40],
    "field edge (rest, hover) against the worst surface": [1.13, 1.35],
    "popover edge against the worst surface": [1.13],
    "row.selected.ink on row.selected.fill": [16.28],
    "row.hover.fill, row.selected.fill against side; selected against ground": [1.06, 1.10, 1.16],
  },
  dark: {
    "ground": [16.46, 13.96, 7.75, 6.47],
    "raised": [16.46, 13.96, 7.75, 6.47],
    "raised2": [15.39, 13.05, 7.24, 6.05],
    "desk": [13.52, 11.46, 6.36, 5.31],
    "side": [15.06, 12.77, 7.09, 5.92],
    "wash": [14.72, 12.49, 6.93, 5.79],
    "field": [16.46, 13.96, 7.75, 6.47],
    "tab.selected.fill": [13.17, 11.17, 6.20, 5.17],
    "seg.rest.fill": [14.72, 12.49, 6.93, 5.79],
    "seg-thumb.rest.fill": [12.13, 10.29, 5.71, 4.77],
    "row.hover.fill": [14.21, 12.05, 6.69, 5.58],
    "row.selected.fill": [13.17, 11.17, 6.20, 5.17],
    "row.selected.tile-fill": [12.13, 10.29, 5.71, 4.77],
    "row.selected.badge-fill": [12.13, 10.29, 5.71, 4.77],
    "tile.rest.fill": [14.72, 12.49, 6.93, 5.79],
    "badge.rest.fill": [14.72, 12.49, 6.93, 5.79],
    "chip.rest.fill": [15.55, 13.18, 7.32, 6.11],
    "chip.rest.fill while hovered": [12.30, 10.43, 5.79, 4.83],
    "chip.rest.fill while pressed": [9.70, 8.23, 4.57, 3.81],
    "button.rest.fill": [14.72, 12.49, 6.93, 5.79],
    "group.rest.fill": [14.72, 12.49, 6.93, 5.79],
    "popover.rest.fill": [16.46, 13.96, 7.75, 6.47],
    "tile-accent.rest.fill (worst accent)": [13.52, 11.46, 6.36, 5.31],
    "field edge (rest, hover) against the worst surface": [1.32, 1.46],
    "popover edge against the worst surface": [1.32],
    "row.selected.ink on row.selected.fill": [13.17],
    "row.hover.fill, row.selected.fill against side; selected against ground": [1.06, 1.14, 1.25],
  },
};

function measured(mode: PackMode): Record<string, number[]> {
  const p = mist[mode];
  const c = packLook(mist, mode).c;
  const rows: Record<string, number[]> = {};
  for (const s of SURFACES) rows[s] = worst(p, p[s]);
  for (const [name, fill] of plainFills(mode)) rows[name] = worst(p, fill);
  rows["tile-accent.rest.fill (worst accent)"] = accentFillWorst(mode);
  rows["field edge (rest, hover) against the worst surface"] = [edgeWorst(mode, c["field-sh"] as string), edgeWorst(mode, c["field-hov-sh"] as string)];
  rows["popover edge against the worst surface"] = [edgeWorst(mode, c["pop-sh"] as string)];
  rows["row.selected.ink on row.selected.fill"] = [contrastRatio(c["row-sel-ink-c"] as string, c["row-sel-c"] as string)];
  for (const [state, fill] of chipStates(mode)) rows[`chip.rest.fill while ${state}`] = worst(p, fill);
  rows["row.hover.fill, row.selected.fill against side; selected against ground"] = [contrastRatio(c["row-hov-c"] as string, p.side), contrastRatio(c["row-sel-c"] as string, p.side), contrastRatio(c["row-sel-c"] as string, p.ground)];
  return Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.map(round2)]));
}

describe("Mist: the 8.1 table", () => {
  it("holds the numbers of the file, to two decimals (one diff when a colour changes)", () => {
    for (const mode of MODES) expect(measured(mode), mode).toEqual(TABLE[mode]);
  });
});

describe("Mist: compiled output (spec 3.3)", () => {
  it("is the 3.3 block for an app in both modes: 39 variables and 9 marks", () => {
    for (const mode of MODES) {
      const look = packLook(mist, mode);
      expect(Object.keys(look.c), mode).toHaveLength(39);
      expect(look.m, mode).toHaveLength(9);
      expect(look, mode).toEqual(EXPECTED[mode]);
    }
  });

  it("is the same for an app as through compileLook with the pack's own accent (the default)", () => {
    for (const mode of MODES) expect(compileLook(mist.look, tokens(mist[mode]), { target: "app", accent: mist[mode].accent ?? undefined }), mode).toEqual(EXPECTED[mode]);
  });

  it("differs between the app and css targets in exactly the four variables that use $accent (Z6)", () => {
    for (const mode of MODES) {
      const app = compileLook(mist.look, tokens(mist[mode]), { target: "app" });
      const css = compileLook(mist.look, tokens(mist[mode]), { target: "css" });
      expect(css.m, mode).toEqual(app.m);
      expect(Object.keys(css.c), mode).toEqual(Object.keys(app.c));
      const differing = Object.keys(app.c).filter((k) => app.c[k] !== css.c[k]);
      expect(differing, mode).toEqual(["tilea-c", "tilea-sh", "field-sh", "field-hov-sh"]);
      expect(css.c["tilea-c"], mode).toMatch(/^color-mix\(in srgb, var\(--sys-accent\) 8%, #[0-9a-f]{6}\)$/);
      for (const k of ["tilea-sh", "field-sh", "field-hov-sh"]) expect(css.c[k], `${mode} ${k}`).toContain("var(--sys-accent)");
      for (const k of differing) expect(app.c[k], `${mode} ${k}`).not.toContain("var(");
    }
  });
});

describe("Mist: what an app is sent", () => {
  beforeEach(() => { setAppearanceDepsForTests({ save: async () => ({}), now: () => 1_000_000 }); });
  afterEach(() => { userPacks.value = userPacks.value.filter((u) => u.id !== mist.id); setThemePack(null); });

  /** The `mb` parameter `withBoot` puts on an app frame's address, with Mist chosen (it is not a built-in, so it goes in as a person's own pack for the test). */
  function bootParam(mode: PackMode): string {
    const before = [themePref.value, contrastPref.value] as const;
    userPacks.value = [...userPacks.value.filter((u) => u.id !== mist.id), mist];
    setThemePack(mist.id);
    themePref.value = mode;
    contrastPref.value = "system";
    try { return withBoot("http://x/app?view=a", "dev.c.app").split("&mb=")[1] ?? ""; } finally { themePref.value = before[0]; contrastPref.value = before[1]; }
  }

  it("keeps the encoded boot parameter below 4096 in both modes (spec 4.5)", () => {
    for (const mode of MODES) expect(bootParam(mode).length, mode).toBeLessThan(4096);
  });

  it("carries the whole look beside the scheme and the tokens", () => {
    for (const mode of MODES) {
      const mb = JSON.parse(decodeURIComponent(bootParam(mode))) as { d: number; t: unknown; c: Record<string, string>; m: string[] };
      expect(mb.d).toBe(mode === "dark" ? 1 : 0);
      expect(mb.t).not.toBeNull();
      expect(mb.c).toEqual(EXPECTED[mode].c);
      expect(mb.m).toEqual(MARKS);
    }
  });
});

describe("Mist unchecked check ring and field edge", () => {
  const KIT = readFileSync(join(__dirname, "../../../../kit/src/tokens.css"), "utf8");
  const ringRule = /check-dashed"\]:not\(\[data-contrast="more"\]\) \.mini-check > \.box:not\(\[data-checked\]\) \{([^}]*)\}/.exec(KIT)?.[1] ?? "";
  it("the kit draws the unchecked ring from --x-check-ring, falling back to the hairline it had", () => {
    expect(ringRule).toContain("border: 1.5px dashed var(--x-check-ring, var(--hair3))");
    expect(KIT).not.toMatch(/check-dashed[^{]*\.dark[^{]*\{[^}]*border-color/);
  });
  it("the ring reaches 3:1 on every surface and fill of its mode", () => {
    for (const mode of MODES) {
      const ring = mist[mode].x["x-check-ring"] as string;
      for (const s of SURFACES) expect(contrastRatio(ring, mist[mode][s]), `${mode} ${s}`).toBeGreaterThanOrEqual(MARK_MIN);
      for (const [name, fill] of plainFills(mode)) expect(contrastRatio(ring, fill), `${mode} ${name}`).toBeGreaterThanOrEqual(MARK_MIN);
    }
  });
  it("the field edge at rest is the theme's hairline, the line a card and a chip carry, and no heavier in either mode", () => {
    for (const mode of MODES) {
      const c = packLook(mist, mode).c;
      const edge = edgeOf(c["field-sh"] as string);
      expect(edge, `${mode} rest`).toBe(mist[mode].hair);
      expect(edgeOf(c["card-sh"] as string), `${mode} card`).toBe(edge);
      expect(edgeOf(c["chip-sh"] as string), `${mode} chip`).toBe(edge);
      expect(JSON.stringify(mist[mode].x), mode).not.toContain("x-ring");
    }
  });
  it("Increase contrast takes the look's field edge away, so the kit's own ring draws", () => {
    const rules = themePackCss(mist);
    expect(rules).toMatch(/\[data-contrast="more"\]\{[^}]*--c-field-sh:initial[^}]*--c-field-hov-sh:initial/);
    expect(rules).toMatch(/@media \(prefers-contrast: more\)\{[^}]*\{[^}]*--c-field-sh:initial/);
  });
});
