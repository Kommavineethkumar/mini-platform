import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The Settings nav paints its current section with a fill; a held current row keeps it (the hover rule above the press already excludes it).
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].map(([, s]) => (s ?? "").trim());

describe("the Settings nav rows", () => {
  it("the press and the hover both leave the current section alone", () => {
    for (const state of [":hover", ":active"]) {
      const found = selectors.filter((s) => s.startsWith(".set-layout > nav .row") && s.includes(state));
      expect(found.length, `a ${state} rule on the nav row`).toBeGreaterThan(0);
      for (const s of found) expect(s, `${state} selector`).toContain(":not([aria-current])");
    }
  });
});
