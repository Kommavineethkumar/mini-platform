import { describe, expect, it } from "vitest";
import { groupByDay, lastTitle, recordVisit, searchHistory, updateTitle } from "./history";
import { HISTORY_CAP, type HistoryEntry } from "./types";

const T0 = Date.parse("2026-11-07T10:00:00Z");

describe("a page that has not said its title yet", () => {
  const url = "https://food.example/soup";
  const DAY = 24 * 3600_000;
  it("keeps the last good name for its address, not the bare site name", () => {
    const first = recordVisit([], { url, title: "Lentil soup", at: T0 });
    for (const title of [undefined, "", "food.example", url]) {
      expect(recordVisit(first, { url, title, at: T0 + DAY }).map((h) => h.title)).toEqual(["Lentil soup", "Lentil soup"]);
      expect(recordVisit(first, { url, title, at: T0 + 5000 }).map((h) => h.title)).toEqual(["Lentil soup"]);
    }
    const again = recordVisit(first, { url, at: T0 + DAY });
    expect(updateTitle(again, url, "food.example")).toBe(again);
    expect(updateTitle(again, url, "Lentil soup, updated").at(-1)?.title).toBe("Lentil soup, updated");
  });
  it("takes no name from another page, another profile or the agent", () => {
    const list = recordVisit(recordVisit(recordVisit([], { url: "https://food.example/bread", title: "Bread", at: T0 }),
      { url, title: "Work soup", at: T0 + 1 }, { profile: "project-work" }), { url, title: "Agent soup", at: T0 + 2 }, { by: "agent" });
    expect(lastTitle(list, url, { by: "you" })).toBe("");
    expect(recordVisit(list, { url, title: "food.example", at: T0 + DAY }).at(-1)?.title).toBe("food.example");
  });
});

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

  it("does not overwrite a newer visit when a delayed visit of the same page is saved", () => {
    const url = "https://example.com/report";
    const newer = recordVisit([], { url, title: "Current report", at: T0 + 5000 });
    const recovered = recordVisit(newer, { url, title: "Earlier report", at: T0 });
    expect(searchHistory(recovered, "").map(row => row.title)).toEqual(["Current report", "Earlier report"]);
    expect(recovered.at(-1)?.visitedAt).toBe(T0 + 5000);
  });

  it("drops a late visit older than the entire retained range instead of evicting a recent page", () => {
    const current = recordVisit([], { url: "https://recent.example/", at: T0 });
    const recovered = recordVisit(current, { url: "https://earlier.example/", at: T0 - 1000 }, { cap: 1 });
    expect(recovered).toEqual(current);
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
  it("folds Greek sigma only for History matching and still applies the actor filter and limit", () => {
    const rows: HistoryEntry[] = [
      { url: "https://person.fixture.invalid/Case", title: "ΚΌΣΜΟΣ", visitedAt: 1, by: "you" },
      { url: "https://agent.fixture.invalid/page", title: "κόσμος", visitedAt: 2, by: "agent" },
    ];
    expect(searchHistory(rows, "κόσμοσ")).toEqual([rows[1], rows[0]]);
    expect(searchHistory(rows, "κόσμοσ", 1)).toEqual([rows[1]]);
    expect(searchHistory(rows, "κόσμοσ", 10, "you")).toEqual([rows[0]]);
    expect(searchHistory(rows, "κοσμοσ")).toEqual([]);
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

  it("keeps actual local dates separate and includes the year on older groups", () => {
    const currentDay = new Date(2026, 3, 1);
    const olderDay = new Date(2020, 3, 1);
    const latest = { url: "https://a.example/", title: "Recent", visitedAt: new Date(2026, 3, 1, 10).getTime(), by: "you" } as const;
    const sameDay = { ...latest, title: "Same day", visitedAt: new Date(2026, 3, 1, 8).getTime() };
    const older = { ...latest, title: "Older", visitedAt: new Date(2020, 3, 1, 10).getTime() };
    const labels = { weekday: "long", month: "short", day: "numeric" } as const;
    const groups = groupByDay([latest, sameDay, older], new Date(2026, 8, 30, 12).getTime());
    expect(groups).toEqual([
      { day: currentDay.getTime(), label: currentDay.toLocaleDateString(undefined, labels), entries: [latest, sameDay] },
      { day: olderDay.getTime(), label: olderDay.toLocaleDateString(undefined, { ...labels, year: "numeric" }), entries: [older] },
    ]);
  });

  it("relates Today and Yesterday to the local calendar, without treating future visits as Today", () => {
    const future = new Date(2026, 2, 10);
    const dates = [future, new Date(2026, 2, 9), new Date(2026, 2, 8)];
    const visits = dates.map((date): HistoryEntry => ({ url: "https://clock.example/", title: "", visitedAt: date.getTime(), by: "you" }));
    const groups = groupByDay(visits, new Date(2026, 2, 9, 12).getTime());
    expect(groups.map(g => g.day)).toEqual(dates.map(date => date.getTime()));
    expect(groups.map(g => g.label)).toEqual([
      future.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" }), "Today", "Yesterday",
    ]);
  });
});

describe("agent visits carry their run", () => {
  it("records the run and its name on agent visits only", () => {
    const a = recordVisit([], { url: "https://example.com/a", at: T0 }, { by: "agent", run: "run_1", runName: "Find a flight" });
    expect(a[0]).toEqual({ url: "https://example.com/a", title: "", visitedAt: T0, by: "agent", run: "run_1", runName: "Find a flight" });
    const you = recordVisit([], { url: "https://example.com/a", at: T0 }, { by: "you", run: "run_1", runName: "x" });
    expect(you[0]).not.toHaveProperty("run");
    expect(you[0]).not.toHaveProperty("runName");
  });

  it("does not fold a visit of another run into the entry of the first", () => {
    let l = recordVisit([], { url: "https://example.com/a", at: T0 }, { by: "agent", run: "run_1", runName: "One" });
    l = recordVisit(l, { url: "https://example.com/a", at: T0 + 1000 }, { by: "agent", run: "run_2", runName: "Two" });
    expect(l.map((e) => e.run)).toEqual(["run_1", "run_2"]);
    l = recordVisit(l, { url: "https://example.com/a", at: T0 + 2000 }, { by: "agent", run: "run_2", runName: "Two (renamed)" });
    expect(l).toHaveLength(2);
    expect(l[1]).toMatchObject({ run: "run_2", runName: "Two (renamed)" });
  });

  it("finds an agent visit by the name of its run, but never matches a person's visit on it", () => {
    let l = recordVisit([], { url: "https://example.com/a", title: "Fares", at: T0 }, { by: "agent", run: "run_1", runName: "Find a flight" });
    l = recordVisit(l, { url: "https://example.com/b", title: "Blog", at: T0 + 1 });
    expect(searchHistory(l, "flight").map((e) => e.url)).toEqual(["https://example.com/a"]);
    expect(searchHistory(l, "flight", 25, "you")).toEqual([]);
  });

  it("private tabs still never record, with or without a run", () => {
    expect(recordVisit([], { url: "https://example.com/a", at: T0 }, { private: true, by: "agent", run: "run_1" })).toEqual([]);
  });
});

it.each([
  ["https://example.com/Report", "https://example.com/report"],
  ["https://example.com/search?q=ABC", "https://example.com/search?q=abc"],
])("keeps %s distinct from %s and updates the matching visit title", (first, second) => {
  const before = recordVisit([], { url: first, at: T0 });
  const both = recordVisit(before, { url: second, title: "Other document", at: T0 + 1 });
  expect(both.map(row => row.url)).toEqual([first, second]);
  const titled = updateTitle(both, first, "First document");
  expect(titled.map(row => row.title)).toEqual(["First document", "Other document"]);
});

describe("searchHistory date window", () => {
  const one: HistoryEntry = { url: "https://a.example/one", title: "Flight one", visitedAt: 100, by: "you" };
  const two: HistoryEntry = { url: "https://a.example/two", title: "Hotel two", visitedAt: 200, by: "agent" };
  const three: HistoryEntry = { url: "https://a.example/three", title: "Flight three", visitedAt: 300, by: "you" };
  const four: HistoryEntry = { url: "https://a.example/four", title: "Flight four", visitedAt: 400, by: "agent" };
  const rows: HistoryEntry[] = [one, two, three, four];
  const times = (list: HistoryEntry[]) => list.map((h) => h.visitedAt);

  it("keeps only visits on or after since", () => {
    expect(times(searchHistory(rows, "", 25, undefined, { since: 200 }))).toEqual([400, 300, 200]);
  });

  it("keeps only visits on or before until", () => {
    expect(times(searchHistory(rows, "", 25, undefined, { until: 300 }))).toEqual([300, 200, 100]);
  });

  it("since and until together give an inclusive window", () => {
    expect(times(searchHistory(rows, "", 25, undefined, { since: 200, until: 300 }))).toEqual([300, 200]);
  });

  it("a window with nothing in it returns an empty list", () => {
    expect(searchHistory(rows, "", 25, undefined, { since: 500 })).toEqual([]);
  });

  it("window combines with the query words, the you/agent filter and the limit", () => {
    expect(times(searchHistory(rows, "flight", 25, undefined, { since: 200 }))).toEqual([400, 300]);
    expect(times(searchHistory(rows, "", 25, "agent", { since: 150, until: 450 }))).toEqual([400, 200]);
    // The limit counts only visits inside the window.
    expect(times(searchHistory(rows, "flight", 1, undefined, { until: 350 }))).toEqual([300]);
  });

  it("no window behaves exactly as before", () => {
    expect(searchHistory(rows, "flight", 2, "you", {})).toEqual(searchHistory(rows, "flight", 2, "you"));
    expect(searchHistory(rows, "", 25, undefined, { since: undefined, until: undefined })).toEqual(searchHistory(rows, ""));
  });

  it("does not assume the list is sorted", () => {
    const shuffled = [three, four, one, two];
    expect(times(searchHistory(shuffled, "", 25, undefined, { since: 100, until: 200 }))).toEqual([200, 100]);
  });
});
