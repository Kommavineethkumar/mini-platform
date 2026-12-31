import { describe, expect, it } from "vitest";
import { changedAgo, changedAt, isOldLogin, sortItems } from "../src/age";
import { filterItems, visibleFilters, type Item } from "../src/core";

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 24);
const login = (id: string, daysAgo?: number): Item => ({ id, name: id, kind: "login", hasTotp: false, ...(daysAgo === undefined ? {} : { updatedAt: Date.now() - daysAgo * DAY }) });

describe("when an item was last changed", () => {
  it("says it in plain words", () => {
    const cases: [number, string][] = [[0, "today"], [1, "1 day ago"], [13, "13 days ago"], [14, "2 weeks ago"], [59, "8 weeks ago"], [61, "2 months ago"], [427, "14 months ago"], [800, "2 years ago"]];
    for (const [days, words] of cases) expect(changedAgo(now - days * DAY, now), `${days} days`).toBe(words);
  });
  it("goes by the calendar: what was changed last night is not from today", () => {
    const at = new Date(2026, 11, 31, 22).getTime();
    expect([changedAgo(at, new Date(2026, 11, 31, 23, 59).getTime()), changedAgo(at, new Date(2027, 0, 1, 0, 5).getTime()), changedAgo(at, new Date(2027, 0, 1, 9).getTime())]).toEqual(["today", "1 day ago", "1 day ago"]);
  });
  it("never names a time to come, and reads no time from anything that is not one", () => {
    expect(changedAgo(now + 5 * DAY, now)).toBe("today");
    expect([changedAt(1_700_000_000_000), changedAt(0), changedAt(-1), changedAt("1"), changedAt(Number.NaN), changedAt(1e20), changedAt(undefined)]).toEqual([1_700_000_000_000, undefined, undefined, undefined, undefined, undefined, undefined]);
  });
});

describe("the order of the list", () => {
  const items = [login("a", 10), login("b"), login("c", 400), login("d", 1)];
  const ids = (list: Item[]) => list.map(i => i.id).join("");
  it("keeps Mini's order by name, or sorts by the last change with undated items last both ways", () => {
    expect(ids(sortItems(items, "name"))).toBe("abcd");
    expect(ids(sortItems(items, "recent"))).toBe("dacb");
    expect(ids(sortItems(items, "oldest"))).toBe("cadb");
    expect(ids(items)).toBe("abcd");
  });
});

describe("logins not changed for over a year", () => {
  it("counts logins only, and none without a time", () => {
    expect([366, 364, undefined].map(days => isOldLogin(login("a", days)))).toEqual([true, false, false]);
    expect(isOldLogin({ ...login("n", 900), kind: "note" })).toBe(false);
  });
  it("offers the filter when there are some, also when they all are, and not otherwise", () => {
    expect(visibleFilters([login("a", 400), login("b", 2)], "all")).toEqual(["all", "old"]);
    expect(visibleFilters([login("a", 400)], "all")).toEqual(["all", "old"]);
    expect(visibleFilters([login("a", 2), login("b")], "all")).toEqual(["all"]);
    expect(filterItems([login("a", 400), login("b", 2)], "", "old").map(i => i.id)).toEqual(["a"]);
  });
});
