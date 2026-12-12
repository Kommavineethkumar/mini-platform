// The form controls (ui/kit controls.css) in every bundled theme pack: field text and placeholder 4.5:1 on the field, and the
// parts that identify a control (unfilled track, thumb and swatch ring, picker icon, filled track and thumb) 3:1.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio, parseColor } from "@mini/kit";
import { packAccent, packTokens, parseThemePack, type PackMode } from "../state/themePack";

const dir = join(__dirname);
const packs = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

function rgb(tokens: Record<string, string>, name: string) {
  const raw = tokens[name];
  const p = raw ? parseColor(raw) : null;
  return p && p.alpha === 1 ? p.rgb : null;
}

describe("form controls in every theme pack", () => {
  it("finds the nine packs", () => { expect(packs.length).toBeGreaterThanOrEqual(9); });
  for (const id of packs) for (const mode of ["light", "dark"] as PackMode[]) {
    it(`${id} ${mode}`, () => {
      const parsed = parseThemePack(JSON.parse(readFileSync(join(dir, id, "theme.json"), "utf8")));
      if (!parsed.ok) throw new Error(parsed.errors.join("; "));
      const t = packTokens(parsed.pack, mode, { liquid: false, contrastMore: false });
      // A pack that does not set an accent lets the system accent through (measured by the kit's own matrix).
      const accent = packAccent(parsed.pack, mode)?.accent;
      if (accent) t.accent = accent;
      const low: string[] = [];
      const check = (fg: string, bg: string, min: number) => {
        const a = rgb(t, fg), b = rgb(t, bg);
        if (!a || !b) { low.push(`${fg} or ${bg} is not an opaque colour`); return; }
        const r = contrastRatio(a, b);
        if (r < min) low.push(`${fg} on ${bg}: ${r.toFixed(2)}:1 < ${min}`);
      };
      // The placeholder is --muted (controls.css): six packs' --faint is 4.19 to 4.49:1 on their field.
      for (const fg of ["ink", "muted"]) check(fg, "field", 4.5);
      for (const fg of accent ? ["faint", "muted", "accent"] : ["faint", "muted"]) for (const bg of ["field", "raised"]) check(fg, bg, 3);
      expect(low).toEqual([]);
    });
  }
});
