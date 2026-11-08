import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(`${import.meta.dirname}/../src/styles.css`, "utf8");

describe("motion", () => {
  it("every transition or animation is switched off for reduced motion", () => {
    const moving = css.split("\n").filter((l) => /\b(transition|animation)\s*:/.test(l) && !/:\s*none/.test(l));
    expect(moving.length).toBeGreaterThan(0);
    for (const l of moving) {
      const sel = l.trim().split("{")[0]!.trim();
      const off = css.split("\n").some((x) => x.includes(sel.replace(/^\./, "")) && /(transition|animation)\s*:\s*none/.test(x));
      expect(off, sel).toBe(true);
    }
    expect(css).toMatch(/prefers-reduced-motion: reduce/);
    expect(css).toMatch(/data-motion="reduced"/);
  });
});
