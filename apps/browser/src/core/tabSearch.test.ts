// Tab search (everyday basics, round two): "finds an open tab by title or address and switches to it".
import { describe, expect, it } from "vitest";
import { TAB_SEARCH_LIMIT, moreLine, searchTabs } from "./tabSearch";
import type { Tab } from "./types";

const tab = (id: string, title: string, url: string, extra: Partial<Tab> = {}): Tab =>
  ({ id, title, url, pinned: false, private: false, agent: false, lastActive: 0, ...extra }) as Tab;

const list = [
  tab("a", "Train times to Leeds", "https://rail.example/leeds", { lastActive: 5 }),
  tab("b", "Inbox", "https://mail.example/inbox", { lastActive: 9 }),
  tab("c", "Leeds weather", "https://weather.example/uk/ls1", { lastActive: 7 }),
  tab("d", "", "https://news.example/leeds-united", { lastActive: 1 }),
  tab("e", "Budget", "https://sheets.example/1", { name: "Leeds trip costs", lastActive: 2 }),
];

describe("searchTabs", () => {
  it("finds an open tab by title or address and names it for switching", () => {
    expect(searchTabs(list, "inbox").rows.map((r) => r.id)).toEqual(["b"]);
    expect(searchTabs(list, "weather.example").rows.map((r) => r.id)).toEqual(["c"]);
    expect(searchTabs(list, "inbox").rows[0]).toEqual({ id: "b", title: "Inbox", url: "https://mail.example/inbox", sub: "mail.example" });
  });

  it("matches every word, in any order and any letter case, across the title, the person's own name and the address", () => {
    expect(searchTabs(list, "LEEDS train").rows.map((r) => r.id)).toEqual(["a"]);
    expect(searchTabs(list, "costs").rows.map((r) => r.id)).toEqual(["e"]);
    expect(searchTabs(list, "rail leeds").rows.map((r) => r.id)).toEqual(["a"]);
    expect(searchTabs(list, "nothing here").rows).toEqual([]);
  });

  it("puts a title that starts with the words first, then other titles, then addresses; ties go to the tab used last", () => {
    expect(searchTabs(list, "leeds").rows.map((r) => r.id)).toEqual(["c", "e", "a", "d"]);
  });

  it("with nothing typed lists every tab, the one used last first", () => {
    expect(searchTabs(list, "  ").rows.map((r) => r.id)).toEqual(["b", "c", "a", "e", "d"]);
  });

  it("shows the person's name for a renamed tab and the address for a page with no title", () => {
    expect(searchTabs(list, "costs").rows[0]?.title).toBe("Leeds trip costs");
    expect(searchTabs(list, "united").rows[0]?.title).toBe("news.example/leeds-united");
  });

  it("marks the tab in front", () => {
    expect(searchTabs(list, "inbox", "b").rows[0]?.current).toBe(true);
    expect(searchTabs(list, "inbox", "a").rows[0]?.current).toBeUndefined();
  });

  it("a very large number of tabs: at most TAB_SEARCH_LIMIT rows, the count of the rest, and a plain line", () => {
    const many = Array.from({ length: 10_000 }, (_, i) => tab(`t${i}`, `Page ${i}`, `https://big.example/${i}`, { lastActive: i }));
    const t0 = performance.now();
    const found = searchTabs(many, "page");
    expect(performance.now() - t0).toBeLessThan(500);
    expect(found.rows).toHaveLength(TAB_SEARCH_LIMIT);
    expect(found.rows[0]?.id).toBe("t9999");
    expect(found.more).toBe(10_000 - TAB_SEARCH_LIMIT);
    expect(moreLine(found.more)).toBe(`${(10_000 - TAB_SEARCH_LIMIT).toLocaleString()} more tabs match. Type more to narrow them down.`);
    expect(moreLine(1)).toBe("1 more tab matches. Type more to narrow them down.");
    expect(moreLine(0)).toBe("");
  });

  it("a very long query is cut, not refused", () => {
    expect(searchTabs(list, `inbox ${"x".repeat(5000)}`).rows).toEqual([]);
    expect(searchTabs(list, "a b c d e f g h i j k l").rows).toEqual([]);
  });
});
