import { describe, expect, it } from "vitest";
import { countLine, readSort, readView, saveSort, saveView, sortCatalog } from "./catalogSort";

const e = (name: string) => ({ name, packageId: `dev.${name.toLowerCase()}` });
const list = [e("timer"), e("Atlas"), e("notes 10"), e("notes 2")];

describe("ordering the catalogue", () => {
  it("keeps the catalogue's order for Suggested, and sorts by name without caring for case or digits", () => {
    expect(sortCatalog(list, "suggested").map((x) => x.name)).toEqual(["timer", "Atlas", "notes 10", "notes 2"]);
    expect(sortCatalog(list, "name").map((x) => x.name)).toEqual(["Atlas", "notes 2", "notes 10", "timer"]);
  });
  it("puts the most opened first, then the rest by name", () => {
    const opens = new Map([["dev.timer", 3], ["dev.notes 2", 9]]);
    expect(sortCatalog(list, "used", opens).map((x) => x.name)).toEqual(["notes 2", "timer", "Atlas", "notes 10"]);
  });
  it("remembers the choice, and falls back to Suggested", () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(readSort(store)).toBe("suggested");
    saveSort("used", store);
    expect(readSort(store)).toBe("used");
    m.set("mini.library.sort", "nonsense");
    expect(readSort(store)).toBe("suggested");
  });
  it("remembers cards or a list, and falls back to cards", () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(readView(store)).toBe("cards");
    saveView("list", store);
    expect(readView(store)).toBe("list");
    m.set("mini.library.view", "nonsense");
    expect(readView(store)).toBe("cards");
  });
  it("counts what shows, and out of how many while narrowed", () => {
    expect(countLine(4, 4, false)).toBe("4 apps");
    expect(countLine(1, 4, true)).toBe("1 of 4 apps");
    expect(countLine(1, 1, true)).toBe("1 app");
  });
});
