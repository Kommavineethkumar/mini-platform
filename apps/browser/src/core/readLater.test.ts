import { describe, expect, it } from "vitest";
import {
  LATER_MAX, LATER_URL_MAX, addLater, emptyLater, findLater, isWaiting, laterKey, laterTitle, laterUrl, minutesWords, orderLater,
  readLaterList, readLaterPrefs, removeLater, restoreLater, savedWords, setLaterMinutes, setLaterRead, undoAddLater, waitingLater, type LaterAdded, type LaterItem, type LaterList,
} from "./readLater";

const item = (n: number, extra: Partial<LaterItem> = {}): LaterItem => ({ id: `l${n}`, url: `https://harbour.example/${n}`, title: `Story ${n}`, addedAt: 1000 + n, ...extra });
const list = (...items: LaterItem[]): LaterList => ({ v: 1, items });
const saved = (r: LaterAdded) => { if (r.kind === "full") throw new Error("the list was full"); return r; };

describe("what may be kept", () => {
  it("keeps web addresses only, without a name and password, and none too long", () => {
    expect(laterUrl("https://harbour.example/ferries?day=2")).toBe("https://harbour.example/ferries?day=2");
    expect(laterUrl("https://ada:secret@harbour.example/x")).toBe("https://harbour.example/x");
    expect(laterUrl("https://harbour.example/@ada")).toBe("https://harbour.example/@ada");
    for (const bad of ["mini://history", "file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "", "https://"]) expect(laterUrl(bad), bad).toBeNull();
    expect(laterUrl(`https://harbour.example/${"a".repeat(LATER_URL_MAX)}`)).toBeNull();
  });
  it("keeps a title as one plain line, and none that only repeats the address", () => {
    expect(laterTitle("  Ferry\n\ttimes\u202e now ", "https://a.example/")).toBe("Ferry times now");
    expect(laterTitle("a.example", "https://a.example/")).toBe("");
    expect(laterTitle("x".repeat(900), "https://a.example/")).toHaveLength(300);
  });
  it("calls a jump inside a page the same page, but not a site that keeps its pages behind #/", () => {
    expect(laterKey("https://www.harbour.example/a/#comments")).toBe(laterKey("http://harbour.example/a"));
    expect(laterKey("https://app.example/#/inbox")).not.toBe(laterKey("https://app.example/#/sent"));
    expect(laterKey("https://a.example/?p=1")).not.toBe(laterKey("https://a.example/?p=2"));
  });
});

describe("reading a stored list back", () => {
  it("answers an empty list for nothing stored, and nothing at all for a value it does not know", () => {
    expect(readLaterList(undefined)).toEqual(emptyLater());
    for (const bad of [[], "x", 3, {}, { v: 2, items: [] }, { v: 1, items: {} }]) expect(readLaterList(bad)).toBeUndefined();
  });
  it("leaves out rows that cannot be pages, second copies and unknown parts", () => {
    const good = item(1, { minutes: 4, readAt: 5000, profile: "project-harbour-1" });
    const raw = { v: 1, items: [
      { ...good, extra: "x" }, null, "x", { ...item(2), url: "javascript:alert(1)" }, { ...item(3), addedAt: "now" }, { ...item(4), id: "" },
      { ...item(5), id: "l1" }, { ...item(6), url: "https://harbour.example/1#top" }, { ...item(7), minutes: -3, readAt: "x", profile: "../agent" },
    ] };
    expect(readLaterList(raw)).toEqual(list(good, item(7)));
  });
  it("never reads more rows than it keeps", () => {
    expect(readLaterList({ v: 1, items: Array.from({ length: LATER_MAX + 20 }, (_, n) => item(n)) })?.items).toHaveLength(LATER_MAX);
  });
  it("reads the choices back: the tab stays open and the newest is first unless the person said otherwise", () => {
    for (const raw of [undefined, null, "x", { closeTab: "yes", order: "title" }]) expect(readLaterPrefs(raw)).toEqual({ closeTab: false, order: "newest" });
    expect(readLaterPrefs({ closeTab: true, order: "oldest" })).toEqual({ closeTab: true, order: "oldest" });
  });
});

describe("saving a page", () => {
  const add = (s: LaterList, url: string, at: number, more: { title?: string; minutes?: number; profile?: string } = {}) => addLater(s, { id: `new${at}`, url, title: more.title ?? "", at, ...more });
  it("puts a new page on top", () => {
    const r = add(list(item(1)), "https://harbour.example/2", 9000, { title: "Ferry times" });
    expect(r).toMatchObject({ kind: "added", list: { items: [{ id: "new9000", title: "Ferry times", addedAt: 9000 }, { id: "l1" }] } });
  });
  it("keeps one row for a page saved twice: it moves up, waits again, and keeps what was known", () => {
    const s = list(item(1), item(2, { minutes: 6, readAt: 5000 }));
    const r = saved(add(s, "https://harbour.example/2#end", 9000));
    expect(r.kind).toBe("moved");
    expect(r.list.items.map((x) => x.id)).toEqual(["l2", "l1"]);
    expect(r.item).toEqual({ id: "l2", url: "https://harbour.example/2#end", title: "Story 2", addedAt: 9000, minutes: 6 });
  });
  it("lets the page read longest ago make room, and never drops one that waits", () => {
    const many = Array.from({ length: LATER_MAX }, (_, n) => item(n, n === 7 ? { readAt: 300 } : n === 9 ? { readAt: 200 } : {}));
    const r = saved(add(list(...many), "https://new.example/", 9000));
    expect(r.list.items).toHaveLength(LATER_MAX);
    expect(r.list.items.some((x) => x.id === "l9")).toBe(false);
    expect(r.list.items.some((x) => x.id === "l7")).toBe(true);
    const full = list(...Array.from({ length: LATER_MAX }, (_, n) => item(n)));
    expect(add(full, "https://new.example/", 9000)).toEqual({ kind: "full", list: full });
    // A page that is on it already still moves up.
    expect(add(full, "https://harbour.example/40", 9000).kind).toBe("moved");
  });
  it("undoes a save: a new row goes, a moved one goes back as it was", () => {
    const s = list(item(1), item(2, { readAt: 5000 }), item(3));
    const fresh = saved(add(s, "https://new.example/", 9000));
    expect(undoAddLater(fresh.list, fresh)).toEqual(s);
    const moved = saved(add(s, "https://harbour.example/2", 9000));
    expect(undoAddLater(moved.list, moved)).toEqual(s);
  });
  it("leaves the row alone when it was saved or read again since", () => {
    const first = saved(add(emptyLater(), "https://new.example/", 9000));
    const again = saved(add(first.list, "https://new.example/", 9500));
    expect(undoAddLater(again.list, first)).toBe(again.list);
    const read = setLaterRead(first.list, first.item.id, 9600);
    expect(undoAddLater(read, first)).toBe(read);
  });
});

describe("going through the list", () => {
  const s = list(item(3), item(2, { readAt: 5000 }), item(1));
  it("marks as read and as waiting again, and changes nothing the second time", () => {
    const read = setLaterRead(s, "l3", 7000);
    expect(read.items[0]).toEqual(item(3, { readAt: 7000 }));
    expect(setLaterRead(read, "l3", 8000)).toBe(read);
    expect(setLaterRead(read, "l3", null)).toEqual(s);
    expect(waitingLater(read).map((x) => x.id)).toEqual(["l1"]);
    expect(isWaiting(item(1))).toBe(true);
  });
  it("puts a removed page back where it was, and never twice", () => {
    const without = removeLater(s, "l2");
    expect(without.items.map((x) => x.id)).toEqual(["l3", "l1"]);
    expect(restoreLater(without, item(2, { readAt: 5000 }), 1)).toEqual(s);
    expect(restoreLater(s, item(9, { url: "https://harbour.example/2" }), 0)).toBe(s);
    expect(removeLater(s, "nope")).toBe(s);
  });
  it("orders by when a page was saved", () => {
    expect(orderLater(s.items, "newest").map((x) => x.id)).toEqual(["l3", "l2", "l1"]);
    expect(orderLater(s.items, "oldest").map((x) => x.id)).toEqual(["l1", "l2", "l3"]);
  });
  it("finds the page's row, and learns its length once", () => {
    expect(findLater(s, "https://www.harbour.example/1/#x")?.id).toBe("l1");
    expect(findLater(s, "mini://history")).toBeUndefined();
    const known = setLaterMinutes(s, "https://harbour.example/1", 4.4);
    expect(findLater(known, "https://harbour.example/1")?.minutes).toBe(4);
    expect(setLaterMinutes(known, "https://harbour.example/1", 9)).toBe(known);
    expect(setLaterMinutes(s, "https://harbour.example/1", undefined)).toBe(s);
  });
});

it("says how long and since when in plain words", () => {
  expect([undefined, 1, 59, 60, 75].map(minutesWords)).toEqual(["", "1 min read", "59 min read", "1 hr read", "1 hr 15 min read"]);
  const now = new Date(2026, 11, 24, 0, 30).getTime();
  expect(savedWords(new Date(2026, 11, 24, 0, 5).getTime(), now)).toBe("Today");
  // Half an hour ago, but the day before.
  expect(savedWords(new Date(2026, 11, 23, 23, 59).getTime(), now)).toBe("Yesterday");
  expect(savedWords(new Date(2026, 11, 19, 12).getTime(), now)).toBe("5 days ago");
  expect(savedWords(new Date(2025, 5, 2).getTime(), now)).toContain("2025");
});
