// Seen on screen in the r2 pass: in the strip, a long action form pushed Cancel and Run out of view, and a raw number
// input showed the browser's steppers.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
describe("remote action sheet", () => {
  it("keeps Cancel and Run in view while the strip's fields scroll", () => {
    expect(read("../src/styles.css")).toMatch(/\.sheet\.compact \.sheet-actions \{[^}]*position: sticky; right: 0/);
  });
  it("draws number fields with the kit NumberField", () => {
    const src = read("../src/ui/ActionSheet.tsx");
    expect(src).toContain("<NumberField");
    expect(src).not.toContain('type={numeric ? "number"');
  });
  it("draws selects with the kit chevron", () => {
    expect(read("../src/styles.css")).toMatch(/select \{[^}]*linear-gradient\(45deg, transparent 38%/s);
  });
});
