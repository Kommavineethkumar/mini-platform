// What is off can still be read (tokens.css --op-disabled): measured from the stylesheet, light and dark. WCAG exempts disabled controls;
// Mini does not, since the label is how a person learns what they could do next.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { blendOver, contrastRatio, parseColor, type Rgb } from "./contrast";

const here = dirname(fileURLToPath(import.meta.url));
const read = (f: string) => readFileSync(join(here, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const css = read("tokens.css");
const block = (from: string) => { const at = css.indexOf(from); return css.slice(at, css.indexOf("}", at)); };
const themes = { light: block(":root, .mini {\n  --desk:"), dark: block(".dark, .mini.dark {\n") };
const token = (t: keyof typeof themes, name: string) => {
  const v = parseColor(new RegExp(`${name}:([^;]+);`).exec(themes[t])?.[1] ?? "");
  if (!v) throw new Error(`${t} ${name}`);
  return v;
};
const op = Number(/--op-disabled: ([\d.]+);/.exec(css)?.[1]);
/** `ink` on `fill` over the surface, the whole control dimmed as one. */
function dimmed(t: keyof typeof themes, ink: string, surface: string, fill?: string): number {
  const page = token(t, surface).rgb;
  const over = (c: { rgb: Rgb; alpha: number }, b: Rgb) => blendOver(c.rgb, c.alpha, b);
  const ground = fill ? blendOver(over(token(t, fill), page), op, page) : page;
  return contrastRatio(blendOver(token(t, ink).rgb, op, ground), ground);
}

describe("disabled controls", () => {
  for (const t of ["light", "dark"] as const) for (const s of ["--ground", "--raised", "--side"]) {
    it(`${t} on ${s}: the label keeps 4.5:1 and a second line 3:1`, () => {
      expect(dimmed(t, "--ink", s)).toBeGreaterThanOrEqual(4.5);
      expect(dimmed(t, "--muted", s)).toBeGreaterThanOrEqual(3);
      expect(dimmed(t, "--ink", s, "--fill2"), "a primary or danger button").toBeGreaterThanOrEqual(4.5);
    });
  }
  it("a primary or danger button that is off drops its fill for the grey one, and is the system's grey under forced colours", () => {
    expect(css).toMatch(/\.btn\.primary:disabled, \.btn\.danger:disabled\{background:var\(--fill2\);color:var\(--ink\);box-shadow:none\}/);
    expect(css).toMatch(/\.btn\.primary:disabled \{ background: ButtonFace; color: GrayText; \}/);
  });
});

describe("the setup list's tick", () => {
  it("is white on a green that keeps 3:1 in both themes (it was 1.74:1 in dark)", () => {
    expect(read("tactile.css")).toMatch(/\.mk-setup-item\.done \.mk-setup-mark \{ background: var\(--ok-fill\)/);
    for (const t of ["light", "dark"] as const) {
      const fill = /--ok-fill:var\(--ok\)/.test(themes[t]) ? "--ok" : "--ok-fill";
      expect(contrastRatio([1, 1, 1], token(t, fill).rgb), t).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("states drawn in the kit's own sheets", () => {
  it("a finished setup list is not faded: its done steps are already in the muted ink", () => {
    expect(read("tactile.css")).not.toMatch(/\.mk-setup\.complete[^{]*\{[^}]*opacity/);
  });
  it("the white tick of a done widget row sits on the green made for white", () => {
    expect(read("widgets.css")).toMatch(/\.wv-bullet\[data-tint="ok"\] \{[^}]*var\(--ok-fill\)/);
  });
});
