// The Library's pressed kind chip ("All 26") must keep its label and its count readable: 4.5:1 in light and dark.
// It used to keep the count `.muted` grey on the accent fill (about 1.9:1), and white on the system accent is only about 4:1.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@mini/kit";

const here = dirname(fileURLToPath(import.meta.url));
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const styles = strip(readFileSync(join(here, "../../styles.css"), "utf8"));
const tokens = strip(readFileSync(join(here, "../../../../kit/src/tokens.css"), "utf8"));
const page = readFileSync(join(here, "index.tsx"), "utf8");

/** Declarations of the rule whose selector is exactly `selector`. */
function rule(css: string, selector: string, has?: string): Map<string, string> {
  for (let at = css.indexOf(`${selector} {`); at >= 0; at = css.indexOf(`${selector} {`, at + 1)) {
    const open = css.indexOf("{", at);
    const out = new Map<string, string>();
    for (const m of css.slice(open + 1, css.indexOf("}", open)).matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) out.set(m[1]!, m[2]!.trim());
    if (!has || out.has(has)) return out;
  }
  throw new Error(`no rule "${selector}"`);
}
const themes = { light: rule(tokens, "\n:root, .mini", "--ink-fill"), dark: rule(tokens, "\n.dark, .mini.dark", "--ink-fill") };
function token(theme: keyof typeof themes, v: string, depth = 0): string {
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  if (!ref) return v;
  const next = themes[theme].get(ref[1]!);
  if (!next || depth > 8) throw new Error(`${theme}: ${ref[1]} is not a literal colour token`);
  return token(theme, next, depth + 1);
}

describe("Library kind chips", () => {
  const pressed = rule(styles, '.kind-chip[aria-pressed="true"]');

  it("the count inherits the chip's colour instead of keeping the muted grey", () => {
    expect(page).toMatch(/class="kind-chip"[^\n]*<span class="num">/);
    expect(page).not.toMatch(/class="kind-chip"[^\n]*class="num muted"/);
  });

  it.each(["light", "dark"] as const)("pressed label and count meet 4.5:1 in %s", (theme) => {
    const fg = token(theme, pressed.get("color")!);
    const bg = token(theme, pressed.get("background")!);
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });
});
