// @vitest-environment happy-dom
// The named parts inside a long group in Settings › Labs.
import { describe, expect, it } from "vitest";
import { CANVAS_APP, LABS, TERMINAL_APP, labPlaceOf } from "./labs";
import { LAB_SETS, setsFor } from "./labSets";
import { LAB_SHELVES, labShelves } from "./labShelves";

const of = (place: string) => LABS.filter((l) => labPlaceOf(l) === place);

describe("the parts of a long group", () => {
  // Somebody who opens a group looks through names, not forty rows. A few new labs may wait under More.
  it("are there for every mini app with more than fifteen labs, with little left under More", () => {
    for (const place of new Set(LABS.map((l) => labPlaceOf(l) ?? "").filter((p) => p.includes(".")))) {
      const labs = of(place);
      if (labs.length <= 15) continue;
      const more = labShelves(place, labs).find((s) => !s.name || s.name === "More")?.labs.map((l) => l.id) ?? [];
      expect(more.length, `${place} needs parts in labShelves.ts for ${more.join(", ")}`).toBeLessThanOrEqual(6);
    }
  });

  it("name only labs of that group, each once, in parts of two or more", () => {
    for (const [place, shelves] of Object.entries(LAB_SHELVES)) {
      const ids = shelves.flatMap(([, labs]) => labs);
      expect(new Set(ids).size, place).toBe(ids.length);
      const here = new Set<string>(of(place).map((l) => l.id));
      expect(ids.filter((id) => !here.has(id)), place).toEqual([]);
      for (const [name, labs] of shelves) expect(labs.length, `${place}: ${name}`).toBeGreaterThan(1);
      expect(new Set(shelves.map(([name]) => name)).size).toBe(shelves.length);
    }
  });

  it("show every lab of the group once, one that has no part last under More", () => {
    const labs = of(CANVAS_APP);
    const extra = { ...labs[0], id: "brand-new" } as unknown as (typeof labs)[number];
    const shown = labShelves(CANVAS_APP, [extra, ...labs]);
    expect(shown.flatMap((s) => s.labs.map((l) => l.id as string)).sort()).toEqual(["brand-new", ...labs.map((l) => l.id)].sort());
    expect(shown.at(-1)).toMatchObject({ name: "More" });
    expect(shown.at(-1)?.labs.map((l) => l.id as string)).toContain("brand-new");
  });

  it("leave a short group as one list with no name", () => {
    expect(labShelves(TERMINAL_APP, of(TERMINAL_APP))).toEqual([{ name: null, labs: of(TERMINAL_APP) }]);
  });
});

describe("the sets", () => {
  it("name labs that are there, each once", () => {
    const known = new Map(LABS.map((l) => [l.id, l]));
    for (const set of LAB_SETS) {
      expect(new Set(set.labs).size, set.id).toBe(set.labs.length);
      expect(set.labs.filter((id) => !known.has(id)), set.id).toEqual([]);
    }
  });

  it("offer the one for a team only to somebody who has company", () => {
    expect(setsFor(true).map((s) => s.id)).toEqual(["papers", "web", "day", "notes", "team", "coding"]);
    expect(setsFor(false).map((s) => s.id)).toEqual(["papers", "web", "day", "notes", "coding"]);
  });
});
