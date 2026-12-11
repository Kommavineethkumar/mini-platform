import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readCssTree } from "../../kit/src/kitMotion.scan";

// Radius grammar (design decision D6): one kind of control has one corner radius, and it comes from the scale.
//   button, input, search field        --r-md
//   selectable row in a list           --r-md   (sidebar item, settings nav row, palette row, widget row)
//   tile (sidebar pin, app button)     --r-lg
//   menu row                           --r-xs
// Each row names the rule by its exact selector; the rule's own `border-radius` must be exactly `var(<token>)`. A selector that is
// not found fails the test, so a renamed rule cannot pass silently.
const here = dirname(fileURLToPath(import.meta.url));
const kit = join(here, "../../kit/src");
const css = [...readCssTree(kit).map((c) => ({ ...c, f: `kit/${c.f}` })), ...readCssTree(here).map((c) => ({ ...c, f: `shell/${c.f}` }))];

const GRAMMAR: [file: string, selector: string, token: string][] = [
  ["kit/tokens.css", ".btn", "--r-md"],
  ["kit/tokens.css", ".btn.lg", "--r-md"],
  ["kit/tokens.css", ".inp", "--r-md"],
  ["shell/sidebar.css", ".search-pill", "--r-md"],
  ["shell/sidebar.css", ".sb-item", "--r-md"],
  ["shell/sidebar.css", ".sb-r", "--r-md"],
  ["shell/sidebar.css", ".sb-lay", "--r-md"],
  ["shell/sidebar.css", ".sb-lay-go", "--r-md"],
  ["shell/sidebar.css", ".sb-allapps", "--r-md"],
  ["shell/styles.css", ".set-layout > nav .row", "--r-md"],
  ["shell/styles.css", ".pal-item", "--r-md"],
  ["kit/widgets.css", ".wv-row", "--r-md"],
  ["shell/sidebar.css", ".sb-pin", "--r-lg"],
  ["shell/sidebar.css", ".app-btn.sb-pin", "--r-lg"],
  ["kit/tokens.css", ".mi", "--r-xs"],
];

const norm = (s: string) => s.replace(/\s+/g, " ").trim();
/** Every `border-radius` value declared by a rule whose selector is exactly `selector` in `file` (several rules may name it). */
function radiiOf(records: { f: string; text: string }[], file: string, selector: string): string[] {
  const out: string[] = [];
  for (const { f, text } of records) {
    if (f !== file) continue;
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (norm(m[1] ?? "") !== selector) continue;
      for (const decl of (m[2] ?? "").split(";")) {
        const [prop, ...rest] = decl.split(":");
        if (norm(prop ?? "") === "border-radius") out.push(norm(rest.join(":")));
      }
    }
  }
  return out;
}

describe("radius grammar: a kind of control has one radius, from the scale", () => {
  for (const [file, selector, token] of GRAMMAR) {
    it(`${file} ${selector} is var(${token})`, () => {
      const radii = radiiOf(css, file, selector);
      expect(radii.length, `no rule "${selector}" with a border-radius in ${file}`).toBeGreaterThan(0);
      expect(radii).toEqual(radii.map(() => `var(${token})`));
    });
  }

  it("the Toggle in components.tsx has no numeric inline borderRadius", () => {
    const src = readFileSync(join(kit, "components.tsx"), "utf8");
    const at = src.indexOf("export function Toggle(");
    expect(at).toBeGreaterThan(-1);
    const next = src.indexOf("\nexport ", at + 1);
    const body = src.slice(at, next < 0 ? undefined : next);
    expect(body).not.toMatch(/borderRadius\s*:\s*[\d.]/);
  });

  it("the scanner reads a literal, a token and a missing selector", () => {
    const run = (text: string) => radiiOf([{ f: "kit/x.css", text }], "kit/x.css", ".a");
    expect(run(".a { border-radius: 7px; }")).toEqual(["7px"]);
    expect(run(".a{border-radius:var(--r-md)}")).toEqual(["var(--r-md)"]);
    expect(run(".b { border-radius: 7px; }")).toEqual([]);
  });
});
