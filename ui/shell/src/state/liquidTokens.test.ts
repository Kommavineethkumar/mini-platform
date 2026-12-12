// The kit's Liquid Glass tokens (ui/kit/src/tokens.css, `[data-material="liquid"]`) measured where they really sit: on
// glass whose legibility floor (glassBridge.ts floorTint) lies over the worst wallpaper for the theme (white behind dark
// theme, black behind light), with the glass itself assumed to add nothing. Every ink used for text (ink, ink2, muted,
// faint, link, the status inks) must keep the kit's 4.5:1 there: on chrome (the sidebar, band capsules, island), bare
// and under a selected or hovered row, and on the stage, bare and under every translucent kit surface. At every
// clarity the person can set, plain and under Increase Contrast. The person's Tint lies under the floor, so it cannot
// make any of this worse (glassBridge.test.ts).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { blendOver, contrastRatio, parseColor, type Rgb } from "@mini/kit";
import { floorTint, tintRgba, type PanelKind } from "./glassBridge";
import { CHROME_FAINT, withTint } from "./glassFog";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../kit/src/tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function decls(selector: string): Map<string, string> {
  const out = new Map<string, string>();
  for (let at = css.indexOf(`${selector} {`); at >= 0; at = css.indexOf(`${selector} {`, at + 1)) {
    const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
    for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out.set(m[1]!, m[2]!.trim());
  }
  if (!out.size) throw new Error(`tokens.css has no rule "${selector}"`);
  return out;
}
const base = { light: decls(":root, .mini"), dark: decls(".dark, .mini.dark") };
const liquid = {
  light: decls(':root[data-material="liquid"], [data-material="liquid"] .mini'),
  dark: decls(':root[data-material="liquid"].dark, [data-material="liquid"] .dark, [data-material="liquid"] .mini.dark'),
};
type Theme = keyof typeof base;
/**
 * A token's value under Liquid Glass, as the cascade resolves it: the light Liquid rule also matches in dark theme and
 * outranks `.dark`, so in dark theme a token the dark Liquid rule leaves out takes the light Liquid value.
 */
const token = (theme: Theme, name: string): string =>
  liquid[theme].get(name) ?? liquid.light.get(name) ?? base[theme].get(name)!;
const WORST: Record<Theme, Rgb> = { dark: [1, 1, 1], light: [0, 0, 0] };
const INKS = ["--ink", "--ink2", "--muted", "--faint", "--link", "--agent-ink", "--ok-ink", "--warn-ink", "--danger-ink"] as const;
/** What can lie between the glass and the text, per panel kind. */
const LAYERS: Record<PanelKind, readonly string[]> = {
  chrome: ["--hover", "--sel", "--sel-strong"],
  content: ["--raised", "--raised2", "--wash", "--field", "--pill", "--hover", "--sel"],
};

/** Every fifth step of the Clarity slider. 100 is the thinnest glass, so the hardest case. */
const CLARITIES = Array.from({ length: 21 }, (_, i) => i * 5);
/** The glass over the worst wallpaper: at clarity 100 unless a test says otherwise. */
function glass(theme: Theme, kind: PanelKind, contrast: boolean, clarity = 100): Rgb {
  const [r, g, b, a] = floorTint(null, kind, { contrast, dark: theme === "dark", clarity });
  return blendOver([r, g, b], a, WORST[theme]);
}
function on(theme: Theme, ground: Rgb, layer: string): Rgb {
  const p = parseColor(token(theme, layer));
  if (!p) throw new Error(`${layer} does not parse in the ${theme} theme`);
  return blendOver(p.rgb, p.alpha, ground);
}

describe("Liquid Glass ink on glass over the worst wallpaper", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const kind of ["chrome", "content"] as const) {
      for (const contrast of [false, true]) {
        it(`keeps every text ink at 4.5:1 on ${kind} in the ${theme} theme at every clarity${contrast ? " under Increase Contrast" : ""}`, () => {
          for (const clarity of CLARITIES) {
            const ground = glass(theme, kind, contrast, clarity);
            const grounds: [string, Rgb][] = [["glass", ground], ...LAYERS[kind].map((s): [string, Rgb] => [s, on(theme, ground, s)])];
            for (const [what, bg] of grounds) {
              for (const ink of INKS) expect(contrastRatio(token(theme, ink), bg), `${ink} on ${what} at clarity ${clarity}`).toBeGreaterThanOrEqual(4.5);
            }
          }
        });
      }
    }
    it(`keeps the ink hierarchy in the ${theme} theme: ink, then ink2, then muted, then faint`, () => {
      const ground = glass(theme, "chrome", false);
      const ratios = ["--ink", "--ink2", "--muted", "--faint"].map((n) => contrastRatio(token(theme, n), ground));
      for (let i = 1; i < ratios.length; i++) expect(ratios[i]!).toBeLessThan(ratios[i - 1]!);
    });
  }
  it("never lets a light Liquid value leak into dark theme", () => {
    for (const name of liquid.light.keys()) expect(liquid.dark.has(name), name).toBe(true);
  });
  it("keeps the theme's body ink: only the secondary and status inks move", () => {
    for (const theme of ["light", "dark"] as const) {
      for (const ink of ["--ink", "--ink2"]) expect(token(theme, ink)).toBe(base[theme].get(ink));
    }
  });
});

// Fog (glassFog.ts) thins the chrome floor over a wallpaper kinder than the worst one. Whatever is behind the panel,
// as long as each channel stays within what fog was told (no brighter than `hostile` behind the dark theme, no darker
// than 1 − `hostile` behind the light one), and whatever the person's tint under the floor, every ink keeps 4.5:1.
describe("Liquid Glass ink on fogged glass", () => {
  const HOSTILE = Array.from({ length: 20 }, (_, i) => (i + 1) / 20);
  const BACKDROPS = (theme: Theme, h: number): Rgb[] => {
    const edge = theme === "dark" ? h : 1 - h;
    const calm = theme === "dark" ? 0 : 1;
    return [[edge, edge, edge], [edge, calm, calm], [calm, edge, calm], [calm, calm, edge], [edge, edge, calm]];
  };
  const TINTS = [null, ...(["dark", "light", "accent"] as const).flatMap((t) => [50, 100].map((s) => tintRgba(t, s, { contrast: false, dark: false, accent: [0, 0.48, 1] })))];
  for (const theme of ["light", "dark"] as const) {
    it(`keeps every text ink at 4.5:1 on fogged chrome in the ${theme} theme, under any tint, at every clarity`, () => {
      const dark = theme === "dark";
      for (const user of TINTS) for (const h of HOSTILE) for (const clarity of [0, 50, 100]) {
        const o = { contrast: false, dark, clarity, hostile: withTint(h, user, dark) };
        const [r, g, b, a] = floorTint(user, "chrome", o);
        const floor = floorTint(null, "chrome", o);
        for (const back of BACKDROPS(theme, h)) {
          // As composed: the person's tint over the wallpaper, then the floor over that.
          const under = user ? blendOver([user[0], user[1], user[2]], user[3], back) : back;
          const ground = blendOver([floor[0], floor[1], floor[2]], floor[3], under);
          // The one merged colour that is sent paints the same picture.
          const merged = blendOver([r, g, b], a, back);
          for (let i = 0; i < 3; i++) expect(merged[i]!).toBeCloseTo(ground[i]!, 2);
          const grounds: Rgb[] = [ground, ...LAYERS.chrome.map((s) => on(theme, ground, s))];
          for (const bg of grounds) for (const ink of INKS) expect(contrastRatio(token(theme, ink), bg), `${ink} at hostile ${h}, clarity ${clarity}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
    it(`measures the meter's ink, the faintest on chrome, from the ${theme} Liquid tokens`, () => {
      expect(CHROME_FAINT[theme].map((c) => Math.round(c * 255))).toEqual([...parseColor(token(theme, "--faint"))!.rgb].map((c) => Math.round(c * 255)));
    });
  }
});

// The accent-tinted glyphs on chrome (liquid.css: band status chips, the sidebar's audio glyph) mix the system accent
// toward the theme's ink in OKLab. Measured with the raw macOS accents (before the kit clamps them, so the worst case).
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
function toOklab([r, g, b]: Rgb): Rgb {
  const [R, G, B] = [linear(r), linear(g), linear(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab([L, A, B]: Rgb): Rgb {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const c = (v: number) => gamma(Math.min(1, Math.max(0, v)));
  return [c(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), c(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), c(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}
function mixOklab(a: Rgb, b: Rgb, p: number): Rgb {
  const [x, y] = [toOklab(a), toOklab(b)];
  const at = (i: 0 | 1 | 2) => x[i] * p + y[i] * (1 - p);
  return fromOklab([at(0), at(1), at(2)]);
}
const shellCss = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../frame/liquid.css"), "utf8");
const ACCENTS: Record<Theme, string[]> = {
  light: ["#007aff", "#953d96", "#f74f9e", "#e0383e", "#f7821b", "#ffc726", "#62ba46", "#989898"],
  dark: ["#0a84ff", "#a550a7", "#f74f9e", "#e0383e", "#f7821b", "#ffc726", "#62ba46", "#8c8c8c", "#bf5af2", "#ff375f", "#ff453a", "#ff9f0a", "#ffd60a", "#32d74b"],
};

describe("Liquid Glass accent glyphs on chrome", () => {
  for (const theme of ["light", "dark"] as const) {
    it(`keeps every macOS accent at 3:1 on the chrome floor over the worst wallpaper in the ${theme} theme`, () => {
      const sel = theme === "dark" ? '.dark .sb-gly.acc { color: color-mix(in oklab, var(--sys-accent) ' : '.sb-gly.acc { color: color-mix(in oklab, var(--sys-accent) ';
      const at = shellCss.indexOf(sel);
      expect(at, sel).toBeGreaterThan(-1);
      const pct = Number(/^(\d+)%, var\(--ink\)\)/.exec(shellCss.slice(at + sel.length))![1]) / 100;
      const ink = parseColor(token(theme, "--ink"))!.rgb;
      const ground = glass(theme, "chrome", false);
      for (const a of ACCENTS[theme]) expect(contrastRatio(mixOklab(parseColor(a)!.rgb, ink, pct), ground), a).toBeGreaterThanOrEqual(3);
    });
  }
});
