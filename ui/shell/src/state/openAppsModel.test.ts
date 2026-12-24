import { describe, expect, it } from "vitest";
import { MAX_OPEN, lastApp, parseOpen, splitOpen, stepApp, touched, withOpen, withoutOpen, type OpenApp, rowsAbove } from "./openAppsModel";

const list = (...ids: string[]): OpenApp[] => ids.map((appId, i) => ({ appId, at: i + 1 }));
const ids = (l: readonly { appId: string }[]) => l.map((o) => o.appId);

describe("the list of open apps", () => {
  it("adds an app at the end and leaves the others where they are", () => {
    expect(ids(withOpen(list("a", "b"), ["b", "c"], 9))).toEqual(["a", "b", "c"]);
  });
  it("is the same list when nothing is new, closed or in front already", () => {
    const l = list("a", "b");
    expect(withOpen(l, ["a"], 9)).toBe(l);
    expect(withoutOpen(l, ["c"])).toBe(l);
    expect(touched(l, "b", 9)).toBe(l);
    expect(touched(l, "c", 9)).toBe(l);
  });
  it("keeps the order when an app comes to the front", () => {
    expect(ids(touched(list("a", "b", "c"), "a", 9))).toEqual(["a", "b", "c"]);
  });
  it("lets the app left alone longest go past the limit", () => {
    const full = touched(list(...Array.from({ length: MAX_OPEN }, (_, i) => `app${i}`)), "app0", 100);
    const next = withOpen(full, ["new"], 101);
    expect(next).toHaveLength(MAX_OPEN);
    expect(ids(next)).toContain("app0");
    expect(ids(next)).not.toContain("app1");
  });
  it("reads a kept list and drops what is not one", () => {
    expect(parseOpen([{ appId: "a", at: 3 }, { appId: "a", at: 4 }, null, { appId: "../x" }, { appId: "b" }])).toEqual([{ appId: "a", at: 3 }, { appId: "b", at: 0 }]);
    expect(parseOpen("nope")).toEqual([]);
  });
});

describe("going back to the last app", () => {
  it("goes to the app that was in front before this one, and back again", () => {
    let l: readonly OpenApp[] = list("a", "b", "c");
    l = touched(l, "a", 1); // the clock has not moved on: still later than the rest
    expect(lastApp(l, "a")).toBe("c");
    l = touched(l, "c", 1);
    expect(lastApp(l, "c")).toBe("a");
  });
  it("goes to the newest app from a page of Mini's own, and nowhere with one app", () => {
    expect(lastApp(list("a", "b"), null)).toBe("b");
    expect(lastApp(list("a"), "a")).toBeNull();
  });
});

describe("stepping through the open apps", () => {
  it("goes round in the order they are listed", () => {
    const l = list("a", "b", "c");
    expect([stepApp(l, "a", 1), stepApp(l, "c", 1), stepApp(l, "a", -1)]).toEqual(["b", "a", "c"]);
  });
  it("starts at an end when no app is in front", () => {
    expect([stepApp(list("a", "b"), null, 1), stepApp(list("a", "b"), null, -1), stepApp([], null, 1), stepApp(list("a"), "a", 1)]).toEqual(["a", "b", null, null]);
  });
});

describe("what shows before More", () => {
  const rows = list("a", "b", "c", "d", "e");
  it("keeps the order, the held ones and the ones used last", () => {
    const s = splitOpen(rows, (r) => r.appId === "a", 3);
    expect(ids(s.shown)).toEqual(["a", "d", "e"]);
    expect(ids(s.more)).toEqual(["b", "c"]);
  });
  it("never hides a single row behind More", () => {
    expect(splitOpen(rows, () => false, 4).more).toEqual([]);
  });
  it("shows every held row, however many there are", () => {
    expect(splitOpen(rows, () => true, 2).shown).toHaveLength(5);
  });
});

describe("how many keep a row above a list", () => {
  it("goes by the window's height, never fewer than two or more than five", () => {
    expect([0, 600, 820, 1130, 2000].map(rowsAbove)).toEqual([2, 3, 4, 5, 5]);
  });
});
