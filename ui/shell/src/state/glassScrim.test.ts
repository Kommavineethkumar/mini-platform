// @vitest-environment happy-dom
// The inactive-window guarantee: with the native tint not drawn at all (macOS does that when the window is not key),
// the scrim liquid.css puts under glass keeps every ink the sidebar uses at 4.5:1 (text) over the worst backdrop for
// its scheme, pure white for dark and pure black for light. Computed from the tokens and the CSS, not from a capture.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { blendOver, contrastRatio } from "@mini/kit";
import { GLASS_KEY_ATTR, syncGlassKey, TINT_FLOOR, TINT_FLOOR_DENSE } from "./glassBridge";
import { must } from "../testSupport";

const css = readFileSync(resolve(process.cwd(), "src/frame/liquid.css"), "utf8");
const tokens = readFileSync(resolve(process.cwd(), "../kit/src/tokens.css"), "utf8");

/** Every declaration block whose selector is exactly `selector`, joined. */
function rule(src: string, selector: string): string {
  let out = "", from = 0;
  for (;;) {
    const i = src.indexOf(`${selector} {`, from);
    if (i < 0) break;
    const start = src.indexOf("{", i) + 1;
    out += `${src.slice(start, src.indexOf("}", i))};`;
    from = start;
  }
  if (!out) throw new Error(`no rule ${selector}`);
  return out;
}
function scrim(name: string, dark: boolean): { rgb: [number, number, number]; alpha: number } {
  const sel = dark ? ':root[data-material="liquid"].dark .shell' : ':root[data-material="liquid"] .shell';
  const m = new RegExp(`${name}:\\s*rgb\\((\\d+) (\\d+) (\\d+) / (\\.?[\\d.]+)\\)`).exec(rule(css, sel));
  if (!m) throw new Error(`no ${name} in ${sel}`);
  return { rgb: [+m[1], +m[2], +m[3]], alpha: +m[4] };
}
/** The ink a liquid glass root resolves: its own override if it has one, else the base scheme's. */
function ink(name: string, dark: boolean): string {
  const glass = dark ? ':root[data-material="liquid"].dark, [data-material="liquid"] .dark, [data-material="liquid"] .mini.dark' : ':root[data-material="liquid"], [data-material="liquid"] .mini';
  const base = dark ? ".dark, .mini.dark" : ":root, .mini";
  const re = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`);
  const m = re.exec(rule(tokens, glass)) ?? re.exec(rule(tokens, base));
  if (!m) throw new Error(`no ${name} for ${dark ? "dark" : "light"}`);
  return m[1];
}

describe("glass scrim while the window is not key", () => {
  for (const dark of [true, false]) {
    const worst: [number, number, number] = dark ? [255, 255, 255] : [0, 0, 0];
    for (const [kind, varName, floor] of [["chrome", "--lg-scrim", TINT_FLOOR_DENSE.chrome], ["content", "--lg-scrim-content", TINT_FLOOR_DENSE.content]] as const) {
      const s = scrim(varName, dark);
      it(`${dark ? "dark" : "light"} ${kind}: alpha equals the dense tint floor, base is the scheme's`, () => {
        expect(s.alpha).toBe(floor[dark ? "dark" : "light"]);
        expect(s.rgb).toEqual(dark ? [0, 0, 0] : [255, 255, 255]);
      });
      for (const name of ["--ink", "--ink2", "--muted", "--faint"]) {
        it(`${dark ? "dark" : "light"} ${kind}: ${name} is 4.5:1 over the worst backdrop`, () => {
          const bg = blendOver(s.rgb, s.alpha, worst);
          expect(contrastRatio(ink(name, dark), bg)).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }
  it("is applied to chrome glass and to content glass, only while the key attribute is off", () => {
    expect(css).toContain(':root[data-material="liquid"][data-glass-key="off"] .shell [data-glass]:not([data-glass-tint="content"]) { background-color: var(--lg-scrim); }');
    expect(css).toContain(':root[data-material="liquid"][data-glass-key="off"] .shell [data-glass][data-glass-tint="content"] { background-color: var(--lg-scrim-content); }');
  });
  it("the Tint pack's own sidebar, which reports no glass panel, carries the key floor at every key state", () => {
    expect(css).toContain(':root[data-material="liquid"][data-frame="tint"] .shell .tint-side { background-color: var(--lg-floor); }');
    for (const dark of [true, false]) expect(scrim("--lg-floor", dark).alpha).toBe(TINT_FLOOR.chrome[dark ? "dark" : "light"]);
  });
  it("syncGlassKey sets and restores the root attribute", () => {
    syncGlassKey(document, false);
    expect(document.documentElement.getAttribute(GLASS_KEY_ATTR)).toBe("off");
    syncGlassKey(document, true);
    expect(document.documentElement.getAttribute(GLASS_KEY_ATTR)).toBe("on");
  });
});

// The ten theme packs under Liquid Glass: a pack recolours the ink (and, when solid, the surfaces), so the guarantee is
// recomputed from each pack's own tokens: its ink, ink2, muted and faint over the scrim's worst backdrop. (A pack's faint
// on its own field/wash surfaces is the pack's choice, not glass's: dial, night, pearl and pencil sit at 4.2 to 4.5 there.)
import { readdirSync } from "node:fs";
import { parseThemePack, packTokens } from "./themePack";

describe("theme packs under glass", () => {
  const dir = resolve(process.cwd(), "src/themes");
  for (const id of readdirSync(dir).filter((d) => !d.startsWith("."))) {
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(resolve(dir, id, "theme.json"), "utf8")); } catch { continue; }
    const res = parseThemePack(raw);
    if (!res.ok) continue;
    for (const mode of ["light", "dark"] as const) {
      const t = packTokens(res.pack, mode, { liquid: true, contrastMore: false });
      const dark = mode === "dark";
      const s = scrim("--lg-scrim", dark);
      const worstBd: [number, number, number] = dark ? [255, 255, 255] : [0, 0, 0];
      const grounds = [blendOver(s.rgb, s.alpha, worstBd)];
      for (const name of ["ink", "ink2", "muted", "faint"]) {
        it(`${id} ${mode}: ${name} is 4.5:1 over the not-key scrim`, () => {
          const fg = t[name] ?? ink(`--${name}`, dark);
          for (const g of grounds) expect(contrastRatio(fg, g), `${name} ${fg} on ${JSON.stringify(g)}`).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }
});

// Settings → Liquid Glass at its extremes: whatever the clarity (0 or 100), tint (none/dark/light/accent), strength (0 or
// 100) and Increase Contrast, the tint the native layer is sent (the person's tint over the floor) keeps every sidebar ink
// at 4.5:1 over the worst backdrop for the scheme. Clear and Regular glass send the same tint, so the style is not a case.
import { floorTint, tintRgba } from "./glassBridge";
import type { GlassTint } from "./glass";

describe("Liquid Glass settings at their extremes", () => {
  const accents: ([number, number, number] | null)[] = [null, [1, 0.84, 0], [0, 0.48, 1], [0.04, 0.52, 1], [1, 1, 1], [0, 0, 0]];
  for (const dark of [true, false]) for (const contrast of [false, true]) for (const clarity of [0, 100]) for (const strength of [0, 100])
    for (const tint of ["none", "dark", "light", "accent"] as GlassTint[]) for (const accent of tint === "accent" ? accents : [null]) for (const kind of ["chrome", "content"] as const)
      it(`${dark ? "dark" : "light"}${contrast ? " +contrast" : ""} ${kind} clarity ${clarity} ${tint}${accent ? ` ${accent.join(",")}` : ""} ${strength}%`, () => {
        const t = floorTint(tintRgba(tint, strength, { contrast, dark, accent }), kind, { contrast, dark, clarity });
        const under: [number, number, number] = dark ? [255, 255, 255] : [0, 0, 0];
        const bg = blendOver([t[0] * 255, t[1] * 255, t[2] * 255], t[3], under);
        for (const name of ["--ink", "--ink2", "--muted", "--faint"]) expect(contrastRatio(ink(name, dark), bg), name).toBeGreaterThanOrEqual(4.5);
      });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Every frame's chrome under Liquid Glass. A pack draws its own frame, and a frame's rail, strip or island sat on the bare
// window with no glass or scrim under it, so its text read 1.0 to 1.4:1 over a bright or dark desktop (real window, Night,
// Shapes and Pearl). Each chrome region either is a [data-glass] panel (native glass while the window is key, the scrim
// above while it is not) or paints its own solid pack surface; none may be neither. Read from the frames' markup and CSS.
import { frameDirs } from "./glassScrim.frames";

const frameFile = (dir: string, file: string) => readFileSync(resolve(process.cwd(), "src/frame/frames", dir, file), "utf8");
/** The opening tag of the element carrying `class="cls"`, as far as its first attributes. */
function openingTag(src: string, cls: string): string {
  const at = src.indexOf(`class="${cls}"`);
  if (at < 0) throw new Error(`no element with class "${cls}"`);
  return src.slice(src.lastIndexOf("<", at), at + 420);
}
/** The frames' chrome regions that are glass panels: [frame dir, source, class of the region's root element]. */
const GLASS_REGIONS: [string, string, string][] = [
  ["lamp", "LampFrame.tsx", "lamp-rail"], ["lamp", "LampFrame.tsx", "lamp-strip"],
  ["island", "IslandFrame.tsx", "is-isle"],
  ["dial", "DialFrame.tsx", "dl-glass"],
];
/** The frames' chrome regions that paint their own solid pack surface under Liquid: [frame dir, stylesheet, the rule's selector]. */
const SOLID_REGIONS: [string, string, string][] = [
  ["ruler", "ruler.css", ':root[data-frame="ruler"] .ruler'], ["leaf", "leaf.css", ':root[data-frame="leaf"] .leaf'],
  ["poster", "poster.css", ':root[data-frame="poster"] .po-field'], ["sheet", "sheet.css", ':root[data-frame="sheet"] .mt-under'],
  ["wall", "wall.css", ':root[data-frame="wall"][data-material="liquid"] .shell'],
];

describe("every frame's chrome region has a floor under Liquid Glass", () => {
  for (const [dir, file, cls] of GLASS_REGIONS) {
    it(`${dir}: .${cls} is a glass panel`, () => {
      expect(openingTag(frameFile(dir, file), cls)).toContain('data-glass=""');
    });
  }
  for (const [dir, file, sel] of SOLID_REGIONS) {
    it(`${dir}: ${sel} paints a solid surface of its own`, () => {
      const src = frameFile(dir, file);
      const head = `${sel} {`;
      const i = src.indexOf(head);
      expect(i, head).toBeGreaterThanOrEqual(0);
      const block = src.slice(i, src.indexOf("}", i));
      expect(block).toMatch(/(?:^|[\s;])background:\s*var\(--(?:ground|desk|c|wall-ultra)\)/);
    });
  }
  it("Shapes' white ink on its ultramarine wall holds 4.5:1 in both modes (the wall is a solid surface under Liquid)", () => {
    const pack = parseThemePack(JSON.parse(readFileSync(resolve(process.cwd(), "src/themes/shapes/theme.json"), "utf8")));
    if (!pack.ok) throw new Error("shapes pack");
    for (const mode of ["light", "dark"] as const) {
      const ultra = hexRgb(pack.pack[mode].x["x-ultra"]);
      expect(contrastRatio([255, 255, 255], ultra), `${mode} ink`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(blendOver([255, 255, 255], 0.72, ultra), ultra), `${mode} hint`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("Tint's own sidebar carries the scrim (its rule is checked above)", () => {
    expect(frameFile("tint", "tint.css")).toContain(".tint-side {");
  });
  it("every frame is covered: glass, solid, or Tint's sidebar", () => {
    const covered = new Set([...GLASS_REGIONS, ...SOLID_REGIONS].map((r) => r[0]).concat("tint"));
    expect([...frameDirs()].filter((d) => !covered.has(d))).toEqual([]);
  });
  it("a frame with a transparent stage ground keeps the stage scrim while the window is not key", () => {
    const transparent = frameDirs().filter((d) => {
      const css = readFileSync(resolve(process.cwd(), "src/frame/frames", d, `${d}.css`), "utf8");
      return /--frame-ground:\s*transparent/.test(css);
    }).sort();
    expect(transparent.length).toBeGreaterThan(0);
    const rules = [...css.matchAll(/([^{}]+)\{\s*background-color: var\(--lg-scrim-content\);\s*\}/g)].map((m) => must(m[1]));
    const listed = rules.flatMap((r) => r.split(",")).map((x) => /\[data-glass-key="off"\]\[data-frame="([a-z]+)"\] body \.shell \.main\[data-glass\]\[data-glass-tint="content"\]/.exec(x.trim())?.[1]).filter((x): x is string => !!x).sort();
    expect(listed).toEqual(transparent);
  });
  // Pack by pack, in both schemes: every ink the frame draws on its chrome holds 4.5:1 over the scrim's worst backdrop
  // (ink, ink2, muted, faint above) and a control's boundary or icon holds 3:1 (the kit's muted and faint are icon inks too).
  for (const id of readdirSync(resolve(process.cwd(), "src/themes")).filter((d) => !d.startsWith("."))) {
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(resolve(process.cwd(), "src/themes", id, "theme.json"), "utf8")); } catch { continue; }
    const res = parseThemePack(raw);
    if (!res.ok) continue;
    for (const mode of ["light", "dark"] as const) {
      it(`${id} (${res.pack.frame}) ${mode}: chrome icons keep 3:1 and labels 4.5:1 over the not-key scrim`, () => {
        const t = packTokens(res.pack, mode, { liquid: true, contrastMore: false });
        const dark = mode === "dark";
        const s = scrim("--lg-scrim", dark);
        const bg = blendOver(s.rgb, s.alpha, dark ? [255, 255, 255] : [0, 0, 0]);
        for (const name of ["ink", "ink2", "muted", "faint"]) expect(contrastRatio(t[name] ?? ink(`--${name}`, dark), bg), name).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// The Classic look (not Liquid) on macOS draws the sidebar on native vibrancy with nothing of ours over it, so sidebar
// text, icons and the timeline read 1.2 to 2.8:1 over a white desktop in the dark scheme and a black one in the light one.
// native.css now washes the pack's --side over it at --vibrant-floor. The vibrancy itself, measured on the real window
// (macOS 26, key or not): rgb(127,126,125) under the dark scheme over a pure white desktop, rgb(147,147,146) under the
// light scheme over a pure black one. Computed from the tokens, not from a capture.
const native = readFileSync(resolve(process.cwd(), "src/frame/native.css"), "utf8");
function classic(name: string, dark: boolean): string {
  const m = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(rule(tokens, dark ? ".dark, .mini.dark" : ":root, .mini"));
  if (!m) throw new Error(`no ${name}`);
  return m[1];
}
function hexRgb(h: string): [number, number, number] { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
function vibrantFloor(dark: boolean): number {
  const m = /--vibrant-floor:\s*(\d+)%/.exec(rule(tokens, dark ? ".dark, .mini.dark" : ":root, .mini"));
  if (!m) throw new Error("no --vibrant-floor");
  return +m[1] / 100;
}
describe("Classic look on native vibrancy", () => {
  it("the default wash is --side at --vibrant-floor; a transparency the person chose still stands", () => {
    expect(native).toContain("--shell-vibrant-base: color-mix(in srgb, var(--side) var(--vibrant-floor, 0%), transparent);");
    expect(native).toContain("--shell-vibrant-base: color-mix(in srgb, var(--side) calc(100% - var(--sidebar-transparency)), transparent);");
  });
  for (const dark of [true, false]) {
    const vibrancy: [number, number, number] = dark ? [127, 126, 125] : [147, 147, 146];
    it(`${dark ? "dark" : "light"}: the floor is a wash, not an opaque sidebar`, () => {
      expect(vibrantFloor(dark)).toBeGreaterThan(0.5);
      expect(vibrantFloor(dark)).toBeLessThanOrEqual(0.9);
    });
    for (const name of ["--ink", "--ink2", "--muted", "--faint"]) {
      it(`${dark ? "dark" : "light"}: ${name} is 4.5:1 over the worst desktop`, () => {
        const bg = blendOver(hexRgb(classic("--side", dark)), vibrantFloor(dark), vibrancy);
        expect(contrastRatio(classic(name, dark), bg)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
