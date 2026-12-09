import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { must } from "../../../testSupport";

// Dial's own colours (themes/dial/theme.json): every text colour must reach 4.5:1 on every surface it sits on, in both schemes.
// `faint` was #6c6e74 in light: 4.19:1 on the `field` fill that a hovered or selected row and the dial's wells use.
const here = dirname(fileURLToPath(import.meta.url));
const tokens = JSON.parse(readFileSync(join(here, "../../../themes/dial/theme.json"), "utf8")).theme.tokens as Record<string, Record<string, string>>;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

describe("Dial text colours", () => {
  for (const scheme of ["light", "dark"] as const) {
    it(`keep 4.5:1 on ground, raised and field in ${scheme}`, () => {
      const t = must(tokens[scheme]);
      const low: string[] = [];
      for (const fg of ["ink", "muted", "faint"]) for (const bg of ["ground", "raised", "field"]) {
        const r = ratio(must(t[fg]), must(t[bg]));
        if (r < 4.5) low.push(`${fg} on ${bg} ${r.toFixed(2)}`);
      }
      expect(low).toEqual([]);
    });
  }
});
