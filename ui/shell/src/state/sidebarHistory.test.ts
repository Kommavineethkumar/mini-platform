// Flows TAB-33 and TAB-11, the pure part: which rows are closed tabs, today's closed tabs, what was open at an hour, and how
// the ribbon is scrubbed by key and by pointer.
import { describe, expect, it } from "vitest";
import { buildThread } from "./threadModel";
import { clockLabel, closedRowsGrouped, closedToday, hourSpan, isClosedRow, openAtHour, scrubAtPoint, scrubKey } from "./sidebarHistory";
import type { SbEntry } from "./sidebarModel";

const t = (h: number, m = 0, day = 10) => new Date(2026, 11, day, h, m).getTime();
const NOW = t(15, 20);
const live = (id: string, opened: number, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, openedAt: opened, lastActiveAt: opened, ...extra });
const gone = (id: string, opened: number | undefined, closedAt: number, extra: Partial<SbEntry> = {}): SbEntry =>
  ({ appId: "browser", id: `closed:${id}`, kind: "tab", title: id, subtitle: "Closed", openedAt: opened ?? closedAt, lastActiveAt: closedAt, ...extra });

describe("closed rows", () => {
  it("are tabs whose id has the closed: prefix", () => {
    expect(isClosedRow(gone("a", t(9), t(10)))).toBe(true);
    expect(isClosedRow(live("a", t(9)))).toBe(false);
    expect(isClosedRow({ id: "closed:x", kind: "item" })).toBe(false);
  });
  it("today's are listed newest first; yesterday's and stray live rows are not", () => {
    const rows = [gone("old", t(9), t(23, 0, 9)), gone("b", t(9), t(10)), live("live", t(9)), gone("c", t(9), t(14))];
    expect(closedToday(rows, NOW).map((e) => e.title)).toEqual(["c", "b"]);
  });
  it("say their time on a 12-hour clock", () => {
    expect(clockLabel(t(11, 2))).toBe("11:02 AM");
    expect(clockLabel(t(0, 5))).toBe("12:05 AM");
    expect(clockLabel(t(13, 40))).toBe("1:40 PM");
  });
});

describe("what was open at an hour", () => {
  const rows = [live("since dawn", t(7)), live("after lunch", t(13, 30)), live("snoozed", t(8), { snoozedUntil: t(18) }), { ...live("chat", t(8)), kind: "chat" as const }];
  const closed = [gone("morning read", t(9, 10), t(10, 45)), gone("brief", t(10, 50), t(10, 55)), gone("never then", t(12), t(12, 30)), gone("no open time", undefined, t(10, 20))];

  it("lists tabs still open that were opened before the hour ended, and closed tabs open during it", () => {
    const { start, end } = hourSpan(NOW, 10);
    const hv = openAtHour(rows, closed, start, end, NOW);
    expect(hv.label).toBe("10 AM");
    expect(hv.live.map((e) => e.title)).toEqual(["since dawn"]);
    expect(hv.closed.map((e) => e.title)).toEqual(["brief", "morning read", "no open time"]);
  });

  it("the current hour ends now, and a later tab joins it", () => {
    const span = hourSpan(NOW, 15);
    expect(span).toEqual({ start: t(15), end: NOW });
    const hv = openAtHour(rows, closed, span.start, span.end, NOW);
    expect(hv.live.map((e) => e.title)).toEqual(["after lunch", "since dawn"]);
    expect(hv.closed).toEqual([]);
  });

  it("an hour before anything was opened is empty", () => {
    const { start, end } = hourSpan(NOW, 6);
    const hv = openAtHour(rows, closed, start, end, NOW);
    expect(hv.live).toEqual([]);
    expect(hv.closed).toEqual([]);
  });
});

describe("the ribbon counts closed tabs at the hour they closed", () => {
  it("in their stack's colour, or the loose tray's, and opens even when nothing live was touched today", () => {
    const group = { id: "g", title: "Trip", color: "teal" };
    const m = buildThread([live("y", t(9, 0, 9), { group })], NOW, undefined, undefined, undefined, [gone("a", t(9), t(10, 5), { group }), gone("b", t(9), t(11, 5))]);
    expect(m.ribbon.map((r) => r.label)).toEqual(["10 AM", "11 AM", "12 PM", "1 PM", "2 PM", "3 PM"]);
    expect(m.ribbon[0]?.segs).toEqual([{ id: "g:browser:g", color: expect.any(String), n: 1 }]);
    expect(m.ribbon[1]?.segs.map((s) => s.id)).toEqual(["loose"]);
    expect(buildThread([], NOW).ribbon).toEqual([]);
  });
});

describe("scrubbing", () => {
  it("moves an hour at a time with the arrow keys, and forward past the last past hour is now", () => {
    expect(scrubKey("ArrowLeft", null, 6)).toBe(4);
    expect(scrubKey("ArrowDown", 4, 6)).toBe(3);
    expect(scrubKey("ArrowLeft", 0, 6)).toBe(0);
    expect(scrubKey("ArrowRight", 3, 6)).toBe(4);
    expect(scrubKey("ArrowUp", 4, 6)).toBeNull();
    expect(scrubKey("PageDown", null, 6)).toBe(2);
    expect(scrubKey("PageUp", 1, 6)).toBe(4);
  });
  it("Home goes to the first hour; End and Escape come back to now; other keys are not the ribbon's", () => {
    expect(scrubKey("Home", null, 6)).toBe(0);
    expect(scrubKey("End", 2, 6)).toBeNull();
    expect(scrubKey("Escape", 2, 6)).toBeNull();
    expect(scrubKey("Enter", 2, 6)).toBeUndefined();
    expect(scrubKey("a", null, 6)).toBeUndefined();
  });
  it("a ribbon of one hour has nothing to go back to", () => {
    expect(scrubKey("ArrowLeft", null, 1)).toBeUndefined();
    expect(scrubKey("Escape", null, 1)).toBeNull();
  });
  it("by pointer: the column under it, clamped, and the last column is now", () => {
    expect(scrubAtPoint(10, 0, 120, 6)).toBe(0);
    expect(scrubAtPoint(45, 0, 120, 6)).toBe(2);
    expect(scrubAtPoint(-30, 0, 120, 6)).toBe(0);
    expect(scrubAtPoint(119, 0, 120, 6)).toBeNull();
    expect(scrubAtPoint(500, 0, 120, 6)).toBeNull();
    expect(scrubAtPoint(150, 100, 120, 6)).toBe(2);
    expect(scrubAtPoint(10, 0, 0, 6)).toBeNull();
    expect(scrubAtPoint(10, 0, 120, 1)).toBeNull();
  });
});

describe("closedRowsGrouped", () => {
  const g = (id: string, closedAt: number, group?: { id: string; title: string; color?: string }, extra: Partial<SbEntry> = {}) =>
    gone(id, undefined, closedAt, { ...(group ? { group } : {}), ...extra });
  const trip = { id: "g1", title: "Trip", color: "teal" };

  it("turns 2 or more closed tabs of one group into one group row at the place of the newest, members newest first", () => {
    const list = [g("a", t(14), trip), g("b", t(13)), g("c", t(12), trip), g("d", t(11), trip)];
    const items = closedRowsGrouped(list);
    expect(items.map((i) => (i.kind === "tab" ? i.e.title : `group ${i.title}`))).toEqual(["group Trip", "b"]);
    const first = items[0];
    expect(first?.kind === "group" && first.members.map((e) => e.title)).toEqual(["a", "c", "d"]);
    expect(first?.kind === "group" && first.color).toBe("teal");
  });

  it("keeps a group with a single closed tab as a plain tab row, and tabs with no group", () => {
    const items = closedRowsGrouped([g("a", t(14), trip), g("b", t(13), { id: "g2", title: "Solo" }), g("c", t(12))]);
    expect(items.every((i) => i.kind === "tab")).toBe(true);
    expect(items).toHaveLength(3);
  });

  it("never merges groups across apps, or two groups that share a name", () => {
    const items = closedRowsGrouped([
      g("a", t(14), trip), g("b", t(13), trip, { appId: "other" }),
      g("c", t(12), { id: "g9", title: "Trip" }), g("d", t(11), { id: "g8", title: "Trip" }),
    ]);
    expect(items.every((i) => i.kind === "tab")).toBe(true);
  });

  it("lists two groups in the order their newest tab closed, and returns nothing for nothing", () => {
    const other = { id: "g2", title: "Other" };
    const items = closedRowsGrouped([g("a", t(14), other), g("b", t(13), trip), g("c", t(12), other), g("d", t(11), trip)]);
    expect(items.map((i) => (i.kind === "group" ? i.id : "tab"))).toEqual(["g2", "g1"]);
    expect(closedRowsGrouped([])).toEqual([]);
  });
});
