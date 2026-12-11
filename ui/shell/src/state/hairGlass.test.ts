// The faint --hair-0 line over glass. Vibrancy and glass are composited by the OS, so a capture cannot measure them; what the
// app does control is the floor it washes over the backdrop (TINT_FLOOR_DENSE, the scrim liquid.css draws) and the line itself.
// Over that floor, on the worst backdrop for the scheme, the half-strength line must still read as a line: as strongly as the
// 1.04:1 it keeps over the opaque surfaces (ui/kit/src/tokens.test.ts).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { blendOver, contrastRatio, parseColor, type Rgb } from "@mini/kit";
import { TINT_FLOOR_DENSE } from "./glassBridge";

const tokens = readFileSync(resolve(process.cwd(), "../kit/src/tokens.css"), "utf8");
const liquid = readFileSync(resolve(process.cwd(), "src/frame/liquid.css"), "utf8");

/** The `--hair` value of the scheme's own colour block (`:root, .mini {` light, `.dark, .mini.dark {` dark), the first declaration after it. */
function hair(dark: boolean): { rgb: Rgb; alpha: number } {
  const open = tokens.indexOf(dark ? ".dark, .mini.dark {" : ":root, .mini {");
  const m = /--hair:\s*(rgba?\([^)]*\))/.exec(tokens.slice(open));
  const parsed = open >= 0 && m ? parseColor(m[1]) : null;
  if (!parsed) throw new Error(`no --hair in the ${dark ? "dark" : "light"} block`);
  return parsed;
}
/** The scrim a glass root declares: the first block for the scheme's `.shell` that declares it, found by its own custom property. */
function scrim(name: "--lg-scrim" | "--lg-scrim-content", dark: boolean): { rgb: Rgb; alpha: number } {
  const sel = dark ? ':root[data-material="liquid"].dark .shell {' : ':root[data-material="liquid"] .shell {';
  const block = liquid.split("\n").find((line) => line.startsWith(sel) && line.includes(`${name}:`));
  const m = block && new RegExp(`${name}:\\s*(rgb\\([^)]*\\))`).exec(block);
  const parsed = m ? parseColor(m[1]) : null;
  if (!parsed) throw new Error(`no ${name} in ${sel}`);
  return parsed;
}

describe("--hair-0 over glass", () => {
  for (const dark of [true, false]) {
    // A white line over white is the worst case for dark, a black line over black for light: the backdrop that matches the line.
    const worst: Rgb = dark ? [1, 1, 1] : [0, 0, 0];
    for (const [kind, name] of [["chrome", "--lg-scrim"], ["content", "--lg-scrim-content"]] as const) {
      it(`${dark ? "dark" : "light"} ${kind}: the half-strength line is 1.04:1 or more over the dense floor on the worst backdrop`, () => {
        const floor = scrim(name, dark);
        expect(floor.alpha, "the scrim is the dense tint floor").toBe(TINT_FLOOR_DENSE[kind][dark ? "dark" : "light"]);
        const panel = blendOver(floor.rgb, floor.alpha, worst);
        const line = hair(dark);
        expect(contrastRatio(blendOver(line.rgb, line.alpha / 2, panel), panel)).toBeGreaterThanOrEqual(1.04);
      });
    }
  }
});
