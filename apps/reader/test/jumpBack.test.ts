// Which places the way back keeps (src/jumpBack.ts), and when its button is offered.
import { describe, expect, it } from "vitest";
import { LOOKING_MS, SETTLED_PAGES, STOPS_MAX, type Stop, jumped, offered } from "../src/jumpBack";

const LATER = LOOKING_MS;
const from = (stops: readonly Stop[]) => stops.map((s) => s.from.page);

describe("jumped", () => {
  it("keeps where the person was, and each place they stopped to read on the way", () => {
    const a = jumped([], { page: 12, at: { page: 12, y: 0.4 } }, 80, "go", 0);
    expect(a).toEqual([{ from: { page: 12, at: { page: 12, y: 0.4 } }, to: 80, why: "go", when: 0 }]);
    expect(from(jumped(a, { page: 81 }, 200, "go", 100))).toEqual([12, 81]); // read on a page, then left
    expect(from(jumped(a, { page: 80 }, 200, "go", LATER))).toEqual([12, 80]); // stayed a while, then left
  });
  it("looking for the right page keeps the first place: a jump straight on from the last one", () => {
    const a = jumped([], { page: 12 }, 80, "go", 0);
    const b = jumped(a, { page: 80 }, 95, "go", LATER - 1);
    expect(b).toMatchObject([{ from: { page: 12 }, to: 95 }]);
    expect(jumped(b, { page: 95 }, 12, "go", LATER)).toEqual([]); // back where it all started
  });
  it("stepping through find results, however slowly, goes back to where the search began", () => {
    let s = jumped([], { page: 5 }, 9, "find", 0);
    for (const [i, p] of [20, 31, 44].entries()) s = jumped(s, { page: s[0]?.to ?? 0 }, p, "find", (i + 1) * 60_000);
    expect(s).toMatchObject([{ from: { page: 5 }, to: 44 }]);
  });
  it("a jump that stays on the page changes nothing, and the oldest places are let go", () => {
    const none: Stop[] = [];
    expect(jumped(none, { page: 5 }, 5, "go", 0)).toBe(none);
    let s: readonly Stop[] = [];
    for (let i = 1; i <= STOPS_MAX + 5; i++) s = jumped(s, { page: i * 10 }, i * 10 + 5, "go", i * LATER);
    expect(s).toHaveLength(STOPS_MAX);
    expect(s[0]?.from.page).toBe(60);
  });
});

describe("offered", () => {
  const s = jumped([], { page: 12 }, 80, "go", 0);
  it("while the person is near where the jump landed", () => {
    expect(offered(s, 80)?.from.page).toBe(12);
    expect(offered(s, 80 + SETTLED_PAGES - 1)).not.toBeNull();
  });
  it("not once they have read on, are back already, or never jumped", () => {
    expect(offered(s, 80 + SETTLED_PAGES)).toBeNull();
    expect(offered(s, 80 - SETTLED_PAGES)).toBeNull();
    expect(offered(jumped([], { page: 12 }, 14, "go", 0), 12)).toBeNull();
    expect(offered([], 1)).toBeNull();
  });
});
