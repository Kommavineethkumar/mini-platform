import { describe, expect, it } from "vitest";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { missingReduced, movingSelectors, readCssTree } from "./kitMotion.scan";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

// docs/design/design-system/motion.md §2: reduced motion (Mini's own setting or the system's) allows fades and colour changes
// and nothing that travels. Every kit rule whose transition moves something needs a reduced entry, in both forms.
const dir = dirname(fileURLToPath(import.meta.url));
const files = readCssTree(dir);
const FORM_A = ':root[data-motion="reduced"] ';
const rules = files.flatMap(({ f, text }) => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ f, sel: present(m[1]).trim(), body: present(m[2]) })));

describe("the kit's transitions under reduced motion", () => {
  const moving = movingSelectors(files);

  it("finds the transitions that move something (the scan itself works)", () => {
    expect(moving.length).toBeGreaterThan(10);
    expect(moving.map((m) => m.sel)).toContain(".btn");
  });
  for (const [name, form] of [["Mini's own Reduced", "own"], ["the system's reduce setting", "system"]] as const) {
    it(`every one has an entry for ${name}`, () => {
      expect(missingReduced(files.filter((x) => !x.f.includes("/")), form)).toEqual([]);
    });
  }
  const KNOWN_GAPS: string[] = []; // "<file>: <selector>", may only shrink
  for (const form of ["own", "system"] as const)
    it(`every moving rule in the kit, parts included, has a reduced entry (${form})`, () => {
      expect(missingReduced(files, form)).toEqual(KNOWN_GAPS);
    });
  it("the scan reaches parts/", () => {
    expect(files.some((x) => x.f.startsWith("parts/"))).toBe(true);
  });
  it("a control keeps its colour fade under reduced, but not its press and release", () => {
    const css = rules.find((r) => r.sel.startsWith(FORM_A) && r.sel.includes(".btn") && /transition-property/.test(r.body));
    expect(css?.body).toMatch(/background-color/);
    expect(css?.body).not.toMatch(/transform/);
  });
});
