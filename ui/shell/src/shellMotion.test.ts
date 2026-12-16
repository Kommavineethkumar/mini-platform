import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { missingReduced, movingSelectors, readCssTree } from "../../kit/src/kitMotion.scan";

// docs/design/design-system/motion.md §2, the shell's half: every shell CSS rule whose transition moves something has a
// reduced entry, in both forms. The kit's own stylesheets are guarded by ui/kit/src/kitMotion.test.ts.
const files = readCssTree(dirname(fileURLToPath(import.meta.url)));

// "<file>: <selector>" per form, sorted. Each entry is a rule opened and read, and carries one of two labels:
//   // no reduced form                 no reduced form of this kind exists in any shape: a gap in the product CSS, none fixed here.
//   // scan cannot read: <shape>       a reduced form exists but in a shape the scan does not match; NOT a product bug.
// May only shrink.
const KNOWN_GAPS: Record<"own" | "system", string[]> = {
  own: [
    "frame/frames/lamp/lamp.css: :root[data-frame=\"lamp\"] .lamp-light[data-ready]", // scan cannot read: reduced form reaches the element through its parent (.lamp-tabs > .lamp-light); the moving rule adds [data-ready]
    "frame/frames/leaf/leaf.css: :root[data-frame=\"leaf\"] .leaf[data-open]", // scan cannot read: reduced form is the base selector (.leaf); the moving rule adds a state ([data-open]), same specificity, reduced form later
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-list", // scan cannot read: reduced form is scoped under the parent (.mt-under .mt-list); .mt-list only exists inside .mt-under (SheetFrame.tsx)
    "styles.css: .shell[data-stage=\"full-shell\"]:not(.sb-live) .topband", // scan cannot read: reduced form omits the state qualifier (:not(.sb-live)) the moving rule has; reduced form is as or more specific and later
  ],
  system: [
    "frame/frames/lamp/lamp.css: :root[data-frame=\"lamp\"] .lamp-light[data-ready]", // scan cannot read: reduced form reaches the element through its parent (.lamp-tabs > .lamp-light); the moving rule adds [data-ready]
    "frame/frames/leaf/leaf.css: :root[data-frame=\"leaf\"] .leaf[data-open]", // scan cannot read: reduced form is the base selector (.leaf); the moving rule adds a state ([data-open]), same specificity, reduced form later
    "styles.css: .shell[data-stage=\"full-shell\"]:not(.sb-live) .topband", // scan cannot read: reduced form omits the state qualifier (:not(.sb-live)) the moving rule has; reduced form is as or more specific and later
  ],
};

describe("the shell's transitions under reduced motion", () => {
  it("finds the transitions that move something (the scan itself works)", () => {
    expect(movingSelectors(files).length).toBeGreaterThan(10);
  });
  for (const form of ["own", "system"] as const)
    it(`every moving rule in the shell CSS has a reduced entry (${form})`, () => {
      expect(missingReduced(files, form)).toEqual(KNOWN_GAPS[form]);
    });
});
