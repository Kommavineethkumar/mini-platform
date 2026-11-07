import { describe, expect, it } from "vitest";
import { groupByDay, recordVisit, searchHistory, updateTitle } from "./history";
import { HISTORY_CAP, type HistoryEntry } from "./types";

const T0 = Date.parse("2026-11-07T10:00:00Z");

describe("recordVisit", () => {
  it("records web pages", () => {
    const l = recordVisit([], { url: "https://example.com/a", title: "A", at: T0 });
    expect(l).toEqual([{ url: "https://example.com/a", title: "A", visitedAt: T0, by: "you" }]);
  });

  it("never records private tabs", () => {
    const l = recordVisit([], { url: "https://example.com/a", at: T0 }, { private: true });
    expect(l).toEqual([]);
  });

  it("skips internal and non-web URLs", () => {
    expect(recordVisit([], { url: "mini://history", at: T0 })).toEqual([]);
    expect(recordVisit([], { url: "about:blank", at: T0 })).toEqual([]);
    expect(recordVisit([], { url: "", at: T0 })).toEqual([]);
  });

  it("marks agent visits", () => {
    expect(recordVisit([], { url: "https://example.com/", at: T0 }, { by: "agent" })[0]!.by).toBe("agent");
  });

  it("merges a quick re-visit of the same page into one entry", () => {
    let l = recordVisit([], { url: "https://example.com/a", title: "A", at: T0 });
    l = recordVisit(l, { url: "https://www.example.com/a#x", title: "A2", at: T0 + 5000 });
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ title: "A2", visitedAt: T0 + 5000 });
    l = recordVisit(l, { url: "https://example.com/a", at: T0 + 2 * 3600_000 });
    expect(l).toHaveLength(2);
  });

  it("caps at 5,000 entries and drops the oldest", () => {
    let l: HistoryEntry[] = [];
    for (let i = 0; i < HISTORY_CAP + 25; i++) l = recordVisit(l, { url: `https://example.com/p${i}`, title: `P${i}`, at: T0 + i * 1000 });
    expect(l).toHaveLength(HISTORY_CAP);
    expect(l[0]!.url).toBe("https://example.com/p25");
    expect(l[l.length - 1]!.url).toBe(`https://example.com/p${HISTORY_CAP + 24}`);
  });

  it("honours a smaller cap and does not mutate its input", () => {
    const input = [{ url: "https://a.com/", title: "", visitedAt: 1, by: "you" as const }];
    const out = recordVisit(input, { url: "https://b.com/", at: 2 }, { cap: 1 });
    expect(out.map((e) => e.url)).toEqual(["https://b.com/"]);
    expect(input).toHaveLength(1);
  });
});

describe("search and titles", () => {
  const list: HistoryEntry[] = [
    { url: "https://a.com/x", title: "Alpha page", visitedAt: 1, by: "you" },
    { url: "https://b.com/y", title: "Beta page", visitedAt: 2, by: "agent" },
    { url: "https://c.com/z", title: "Gamma", visitedAt: 3, by: "you" },
  ];
  it("returns newest first and filters", () => {
    expect(searchHistory(list, "page").map((h) => h.title)).toEqual(["Beta page", "Alpha page"]);
    expect(searchHistory(list, "", 10, "agent").map((h) => h.title)).toEqual(["Beta page"]);
    expect(searchHistory(list, "", 1)).toHaveLength(1);
  });
  it("fills in a late title", () => {
    const l = recordVisit([], { url: "https://a.com/", at: 1 });
    expect(updateTitle(l, "https://a.com/", "Late")[0]!.title).toBe("Late");
  });
  it("groups by day", () => {
    const now = Date.parse("2026-11-07T12:00:00");
    const g = groupByDay([
      { url: "https://a", title: "", visitedAt: Date.parse("2026-11-07T09:00:00"), by: "you" },
      { url: "https://b", title: "", visitedAt: Date.parse("2026-11-06T09:00:00"), by: "you" },
    ], now);
    expect(g.map((x) => x.label)).toEqual(["Today", "Yesterday"]);
  });
});
