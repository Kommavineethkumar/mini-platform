// The sidebar at rest is calm (declutter spec §1.5): one type scale of three sizes, no borders on the search pill or the lens
// control, and every colour a kit token. Checked here from the two stylesheets that paint it, as written.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const SHEETS = ["../sidebar.css", "./sidebar/thread.css"] as const;

/** A declaration and whether its line carries a `style-ok:` note (the repo's mark for a reviewed exception, tools/lint-style.mjs). */
type Decl = { sheet: string; selector: string; prop: string; value: string; reviewed: boolean };

/** Every declaration of every innermost rule (rules inside @media come out on their own). */
function declarations(sheet: string): Decl[] {
  const raw = readFileSync(join(here, sheet), "utf8");
  const lines = raw.split("\n");
  // Comments blanked to spaces, so offsets still point at the written line.
  const css = raw.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  const out: Decl[] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (m[1] ?? "").trim();
    let offset = (m.index ?? 0) + (m[1] ?? "").length + 1;
    for (const part of (m[2] ?? "").split(";")) {
      const at = part.indexOf(":");
      const start = offset + part.length - part.trimStart().length;
      const line = lines[css.slice(0, start).split("\n").length - 1] ?? "";
      offset += part.length + 1;
      if (at < 0) continue;
      out.push({ sheet, selector, prop: part.slice(0, at).trim(), value: part.slice(at + 1).trim(), reviewed: line.includes("style-ok") });
    }
  }
  return out;
}

/** Drops each `var(...)` whole, fallback included: a fallback is a default for a missing token, not a colour of its own. */
function withoutVars(value: string): string {
  let out = "";
  let i = 0;
  while (i < value.length) {
    if (value.startsWith("var(", i)) {
      let depth = 0;
      let j = i + 3;
      for (; j < value.length; j++) {
        if (value[j] === "(") depth++;
        else if (value[j] === ")" && --depth === 0) break;
      }
      out += "V";
      i = j + 1;
    } else {
      out += value[i];
      i++;
    }
  }
  return out;
}

const all = SHEETS.flatMap(declarations);
const LITERAL_COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|\b(?:white|black)\b/i;

describe("sidebar visual calm", () => {
  it("uses only the three type sizes: title, body and meta", () => {
    const sizes = all.filter((d) => d.prop === "font-size");
    expect(sizes.length).toBeGreaterThan(0);
    const off = sizes.filter((d) => !/^var\(--fs-(?:title|body|meta)\)$/.test(d.value));
    expect(off.map((d) => `${d.sheet} ${d.selector}: ${d.value}`)).toEqual([]);
    const shorthand = all.filter((d) => d.prop === "font" && d.value !== "inherit");
    expect(shorthand.map((d) => `${d.sheet} ${d.selector}: ${d.value}`)).toEqual([]);
  });

  it("draws no border on the search pill or the lens control", () => {
    for (const selector of [".search-pill", ".th-lens"]) {
      const own = all.filter((d) => d.selector === selector);
      expect(own.length, selector).toBeGreaterThan(0);
      for (const d of own.filter((x) => /^border(?:-(?:top|right|bottom|left|width|style|color))?$/.test(x.prop))) {
        expect(d.value, `${selector} ${d.prop}`).toMatch(/^(?:0|none)$/);
      }
      for (const d of own.filter((x) => x.prop === "box-shadow" || x.prop === "outline")) {
        expect(d.value, `${selector} ${d.prop}`).toMatch(/^(?:0|none)$/);
      }
    }
  });

  it("paints with tokens only, no literal colours", () => {
    const literal = all.filter(
      (d) =>
        !d.reviewed &&
        !d.prop.startsWith("--") && // token definitions are where the colours live
        !/^(?:-webkit-)?mask-image$/.test(d.prop) && // mask stops are alpha, not colour
        LITERAL_COLOUR.test(withoutVars(d.value)),
    );
    expect(literal.map((d) => `${d.sheet} ${d.selector} { ${d.prop}: ${d.value} }`)).toEqual([]);
  });
});
