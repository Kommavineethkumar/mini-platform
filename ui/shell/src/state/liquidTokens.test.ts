// The kit's Liquid Glass surfaces (ui/kit/src/tokens.css, `[data-material="liquid"]`) measured where they really sit: on
// the stage's glass, whose content floor (glassBridge.ts floorTint) lies over the worst wallpaper for the theme (white
// behind dark theme, black behind light). Ink must keep 4.5:1 and muted ink 3:1 on the bare glass and on every
// translucent surface laid over it; under Increase Contrast muted ink keeps 4.5:1 too.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { blendOver, contrastRatio, parseColor, type Rgb } from "@mini/kit";
import { floorTint } from "./glassBridge";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../kit/src/tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function decls(selector: string): Map<string, string> {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`tokens.css has no rule "${selector}"`);
  const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  return new Map([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}
const base = { light: decls(":root, .mini"), dark: decls(".dark, .mini.dark") };
const liquid = {
  light: decls(':root[data-material="liquid"], [data-material="liquid"] .mini'),
  dark: decls(':root[data-material="liquid"].dark, [data-material="liquid"] .dark, [data-material="liquid"] .mini.dark'),
};
type Theme = keyof typeof base;
const WORST: Record<Theme, Rgb> = { dark: [1, 1, 1], light: [0, 0, 0] };
const SURFACES = ["--raised", "--raised2", "--wash", "--field", "--pill"] as const;

/** The colour the eye sees under a surface: the content floor (no Tint chosen) over the worst wallpaper. */
function glass(theme: Theme, contrast: boolean): Rgb {
  const [r, g, b, a] = floorTint(null, "content", { contrast, dark: theme === "dark" });
  return blendOver([r, g, b], a, WORST[theme]);
}
function on(theme: Theme, ground: Rgb, surface: string): Rgb {
  const p = parseColor(liquid[theme].get(surface)!);
  if (!p) throw new Error(`${surface} does not parse in the ${theme} theme`);
  return blendOver(p.rgb, p.alpha, ground);
}

describe("Liquid Glass surfaces on the stage's glass", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const contrast of [false, true]) {
      it(`keeps ink and muted ink readable in the ${theme} theme${contrast ? " under Increase Contrast" : ""}`, () => {
        const ground = glass(theme, contrast);
        const grounds: [string, Rgb][] = [["glass", ground], ...SURFACES.map((s): [string, Rgb] => [s, on(theme, ground, s)])];
        for (const [what, bg] of grounds) {
          expect(contrastRatio(base[theme].get("--ink")!, bg), `ink on ${what}`).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(base[theme].get("--muted")!, bg), `muted on ${what}`).toBeGreaterThanOrEqual(contrast ? 4.5 : 3);
        }
      });
    }
  }
});
