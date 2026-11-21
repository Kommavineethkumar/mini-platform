// The kit's Liquid Glass tokens (ui/kit/src/tokens.css, `[data-material="liquid"]`) measured where they really sit: on
// glass whose legibility floor (glassBridge.ts floorTint) lies over the worst wallpaper for the theme (white behind dark
// theme, black behind light), with the glass itself assumed to add nothing. Every ink used for text (ink, ink2, muted,
// faint, link, the status inks) must keep the kit's 4.5:1 there: on chrome (the sidebar, band capsules, island), bare
// and under a selected or hovered row, and on the stage, bare and under every translucent kit surface. Plain and under
// Increase Contrast. The person's Tint lies under the floor, so it cannot make any of this worse (glassBridge.test.ts).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { blendOver, contrastRatio, parseColor, type Rgb } from "@mini/kit";
import { floorTint, type PanelKind } from "./glassBridge";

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

function glass(theme: Theme, kind: PanelKind, contrast: boolean): Rgb {
  const [r, g, b, a] = floorTint(null, kind, { contrast, dark: theme === "dark" });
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
        it(`keeps every text ink at 4.5:1 on ${kind} in the ${theme} theme${contrast ? " under Increase Contrast" : ""}`, () => {
          const ground = glass(theme, kind, contrast);
          const grounds: [string, Rgb][] = [["glass", ground], ...LAYERS[kind].map((s): [string, Rgb] => [s, on(theme, ground, s)])];
          for (const [what, bg] of grounds) {
            for (const ink of INKS) expect(contrastRatio(token(theme, ink), bg), `${ink} on ${what}`).toBeGreaterThanOrEqual(4.5);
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
