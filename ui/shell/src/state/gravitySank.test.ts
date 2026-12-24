// @vitest-environment happy-dom
// Gravity (lab, design hub sidebar.html#gravity): which sunk tabs the person has not been told about, and the words. UI: the
// notice in frame/sidebar/gravity.sank.ui.test.ts.
import { beforeEach, describe, expect, it } from "vitest";
import { SANK_SEEN_MAX, markSankSeen, newlySunk, parseSankSeen, resetSankSeenForTest, sankNoticeOf, sankSeen } from "./gravitySank";
import { labGravity } from "./labSignals";
import { keyOf, type SbEntry } from "./sidebarModel";

const DAY = 24 * 3_600_000;
const NOW = new Date(2026, 11, 9, 15).getTime();
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, ...extra });
const visits: Record<string, number> = { Old: NOW - 4 * DAY, Older: NOW - 6 * DAY, Oldest: NOW - 9 * DAY, Gone: NOW - 3 * DAY };
const lv = (e: SbEntry) => visits[e.id] ?? NOW;

beforeEach(() => { localStorage.clear(); resetSankSeenForTest(); labGravity.value = true; });

describe("newlySunk", () => {
  it("names every sunk tab the person was not told about, in the sink's order", () => {
    const rows = newlySunk([tab("Old"), tab("Older")], lv, {});
    expect(rows.map((r) => [r.entry.id, r.lastVisit])).toEqual([["Old", visits.Old], ["Older", visits.Older]]);
  });

  it("leaves out a tab told with the same last visit, but not one that came back up and sank again", () => {
    const seen = { [keyOf(tab("Old"))]: visits.Old, [keyOf(tab("Older"))]: visits.Older - DAY };
    expect(newlySunk([tab("Old"), tab("Older")], lv, seen).map((r) => r.entry.id)).toEqual(["Older"]);
  });

  it("never names a private or redacted row, nor one its app declares private", () => {
    const rows = newlySunk([tab("Old", { private: true }), tab("Older", { redacted: true }), tab("Oldest", { appId: "vault" })], lv, {}, (e) => e.appId === "vault");
    expect(rows).toEqual([]);
  });
});

describe("sankNoticeOf", () => {
  it("says what sank and why, one tab by name", () => {
    const n = sankNoticeOf(newlySunk([tab("Old")], lv, {}), NOW);
    expect(n?.sentence).toBe("“Old” moved to Later. You had not opened it for 4 days, and nothing was closed.");
  });

  it("counts several, with the fewest days, and names at most three", () => {
    const n = sankNoticeOf(newlySunk([tab("Old"), tab("Older"), tab("Oldest"), tab("Gone")], lv, {}), NOW);
    expect(n?.sentence).toBe("4 tabs moved to Later. You had not opened them for 3 days or more, and nothing was closed.");
    expect(n?.named.map((r) => r.entry.id)).toEqual(["Old", "Older", "Oldest"]);
    expect(n?.rows).toHaveLength(4);
  });

  it("is null when nothing new sank", () => {
    expect(sankNoticeOf([], NOW)).toBeNull();
  });
});

describe("markSankSeen", () => {
  it("adds told tabs, or with replace keeps only these, and is read back", () => {
    markSankSeen(newlySunk([tab("Old")], lv, {}));
    markSankSeen(newlySunk([tab("Older")], lv, {}));
    expect(Object.keys(sankSeen.value).length).toBe(2);
    markSankSeen(newlySunk([tab("Oldest")], lv, {}), true);
    expect(sankSeen.value).toEqual({ [keyOf(tab("Oldest"))]: visits.Oldest });
    resetSankSeenForTest();
    expect(sankSeen.value).toEqual({ [keyOf(tab("Oldest"))]: visits.Oldest });
  });

  it("writes nothing with the lab off, and never a private row", () => {
    labGravity.value = false;
    markSankSeen(newlySunk([tab("Old")], lv, {}));
    expect(localStorage.getItem("mini.sidebar.gravity.sankSeen")).toBeNull();
    labGravity.value = true;
    markSankSeen([{ entry: tab("Old", { private: true }), lastVisit: 1 }]);
    expect(sankSeen.value).toEqual({});
  });

  it("keeps at most the newest SANK_SEEN_MAX", () => {
    const rows = Array.from({ length: SANK_SEEN_MAX + 5 }, (_, i) => ({ entry: tab(`t${i}`), lastVisit: i }));
    markSankSeen(rows, true);
    expect(Object.keys(sankSeen.value)).toHaveLength(SANK_SEEN_MAX);
    expect(sankSeen.value[keyOf(tab("t0"))]).toBeUndefined();
  });

  it("parses only well-formed pairs", () => {
    expect(parseSankSeen({ a: 1, b: "x", c: Number.NaN })).toEqual({ a: 1 });
    expect(parseSankSeen([1])).toEqual({});
    expect(parseSankSeen(null)).toEqual({});
  });
});
