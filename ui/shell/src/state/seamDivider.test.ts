import { describe, expect, it } from "vitest";
import { makeSeam, seamPairs, type Seam } from "./seams";
import { actionTitleWords, crossedFar, dividerSeams, kindsLine, ledgerLine, ledgerRows, paneNames, quietIn, resolveEnd, rowLine, rowLineBoth, SEAM_QUIET_MS, seamEnds, sessionLine, spanEnds, spanLedgerLine } from "./seamDivider";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const B = "dev.mini.browser", N = "dev.mini.notes", A = "dev.mini.agent";
const seam = (raw: Parameters<typeof makeSeam>[0], at: number): Seam => makeSeam(raw, at)!;
const left = { id: "p1", appId: B }, right = { id: "p2", appId: N };

describe("resolveEnd", () => {
  it("lands a pane end on that pane only while it is on screen", () => {
    expect(resolveEnd({ app: B, item: "p1" }, [left, right])).toBe("p1");
    expect(resolveEnd({ app: B, item: "gone" }, [left, right])).toBeNull();
  });
  it("lands an app-only end on the one pane showing that app, and on none when two do", () => {
    expect(resolveEnd({ app: N }, [left, right])).toBe("p2");
    expect(resolveEnd({ app: N }, [left, right, { id: "p3", appId: N }])).toBeNull();
    expect(resolveEnd({ app: A }, [left, right])).toBeNull();
  });
});

describe("dividerSeams", () => {
  const log = [
    seam({ from: { app: B, item: "p1" }, to: { app: N }, kind: "share", content: "link" }, 1000),
    seam({ from: { app: B, item: "p1" }, to: { app: N }, kind: "share", content: "link" }, 2000),
    seam({ from: { app: B, item: "p1" }, to: { app: N, item: "p2" }, kind: "drop", content: "file" }, 3000),
  ];
  it("folds every pair that lands on the same two neighbours into one divider, left to right", () => {
    const [d, ...rest] = dividerSeams(seamPairs(log), [left, right], [left, right]);
    expect(rest).toEqual([]);
    expect(d).toMatchObject({ index: 0, left: "p1", right: "p2", count: 3, ltr: 3, rtl: 0, lastAt: 3000, kinds: { share: 2, drop: 1 }, contents: { link: 2, file: 1 } });
  });
  it("counts the other way when the panes swap sides", () => {
    const [d] = dividerSeams(seamPairs(log), [right, left], [left, right]);
    expect(d).toMatchObject({ index: 0, left: "p2", right: "p1", ltr: 0, rtl: 3 });
  });
  it("draws nothing for panes not on screen, or beside an empty slot with no pane past it", () => {
    expect(dividerSeams(seamPairs(log), [left, null], [left])).toEqual([]);
    expect(dividerSeams(seamPairs(log), [null, left, null], [left])).toEqual([]);
  });
  it("draws a crossing over an empty slot on both dividers beside it, naming the nearest panes (round sixty-eight)", () => {
    const ds = dividerSeams(seamPairs(log), [left, null, right], [left, right]);
    expect(ds.map((d) => d.index)).toEqual([0, 1]);
    for (const d of ds) {
      expect(d).toMatchObject({ left: "p1", right: "p2", count: 3, ltr: 3, rtl: 0, gap: true, lefts: ["p1"], rights: ["p2"], contents: { link: 2, file: 1 } });
      expect(crossedFar(d)).toBe(true);
      expect(ledgerRows(log, d, [left, right]).rows).toHaveLength(3);
    }
    // The other way round, and a full split has no gap.
    expect(dividerSeams(seamPairs(log), [right, null, left], [left, right])[0]).toMatchObject({ left: "p2", right: "p1", ltr: 0, rtl: 3, gap: true });
    expect(dividerSeams(seamPairs(log), [left, right], [left, right])[0]?.gap).toBeUndefined();
  });
  it("lets the first column's dock stand for that column when it is empty (round sixty-eight)", () => {
    const dock = { id: "t", appId: A };
    const s = [seam({ from: { app: A, item: "t" }, to: { app: N, item: "p2" }, kind: "paste", content: "text" }, 1000)];
    const [d, ...rest] = dividerSeams(seamPairs(s), [null, right], [right, dock], dock);
    expect(rest).toEqual([]);
    expect(d).toMatchObject({ index: 0, left: "t", right: "p2", ltr: 1, gap: true });
    // Without that dock, nothing sits left of the divider.
    expect(dividerSeams(seamPairs(s), [null, right], [right, dock])).toEqual([]);
  });
  it("draws a crossing between panes that are not neighbours on every divider it went over (round forty-eight)", () => {
    const mid = { id: "m", appId: A };
    const ds = dividerSeams(seamPairs(log), [left, mid, right], [left, mid, right]);
    expect(ds.map((d) => d.index)).toEqual([0, 1]);
    expect(ds[0]).toMatchObject({ left: "p1", right: "m", count: 3, ltr: 3, rtl: 0, far: 3, lefts: ["p1"], rights: ["p2"], contents: { link: 2, file: 1 } });
    expect(ds[1]).toMatchObject({ left: "m", right: "p2", count: 3, ltr: 3, rtl: 0, far: 3, lefts: ["p1"], rights: ["p2"] });
  });
  it("keeps neighbours and panes further apart apart on one divider", () => {
    const mid = { id: "m", appId: A };
    const s = [
      ...log,
      seam({ from: { app: A, item: "m" }, to: { app: N, item: "p2" }, kind: "paste", content: "text" }, 4000),
      seam({ from: { app: N, item: "p2" }, to: { app: B, item: "p1" }, kind: "drop", content: "link" }, 5000),
    ];
    const [d0, d1] = dividerSeams(seamPairs(s), [left, mid, right], [left, mid, right]);
    expect(d0).toMatchObject({ index: 0, count: 4, ltr: 3, rtl: 1, far: 4, lefts: ["p1"], rights: ["p2"] });
    expect(d1).toMatchObject({ index: 1, count: 5, ltr: 4, rtl: 1, far: 4, lefts: ["p1", "m"], rights: ["p2"] });
    const nameOf = (id: string) => ({ p1: "Browser", m: "Agent", p2: "Notes" })[id] ?? "?";
    expect(spanEnds(must(d1, "d1"), nameOf)).toBe("Browser and Agent ↔ Notes");
    expect(spanLedgerLine(must(d0, "d0"), nameOf, "10:42")).toBe("Browser ↔ Notes: 3 links, 1 file, last at 10:42");
    expect(crossedFar(must(d0, "d0"))).toBe(true);
  });
  it("counts a dock under the first column as that column", () => {
    const dock = { id: "t", appId: A };
    const s = [
      seam({ from: { app: A, item: "t" }, to: { app: N, item: "p2" }, kind: "paste", content: "text" }, 1),
      seam({ from: { app: A, item: "t" }, to: { app: B, item: "p1" }, kind: "paste", content: "text" }, 2), // the dock's own edge
    ];
    const shown = [left, right, dock];
    const [d, ...rest] = dividerSeams(seamPairs(s), [left, right], shown, dock);
    expect(rest).toEqual([]);
    expect(d).toMatchObject({ index: 0, count: 1, ltr: 1, far: 1, lefts: ["t"], rights: ["p2"] });
    expect(dividerSeams(seamPairs(s), [left, right], shown)).toEqual([]); // a dock under every column is its edge's alone
    const { rows } = ledgerRows(s, must(d, "divider"), shown);
    expect(rows.map((r) => [r.source, r.target, r.side])).toEqual([["t", "p2", "left"]]);
  });
  it("names both ends of a row between panes further apart, and each pane once", () => {
    expect(rowLineBoth({ kind: "drop", content: "link" }, "Browser", "Notes")).toBe("Link dropped from Browser into Notes");
    expect(paneNames([{ id: "a", name: "Browser" }, { id: "b", name: "Notes" }, { id: "c", name: "Browser" }], { id: "t", name: "Terminal" }))
      .toEqual({ a: "Browser (left)", b: "Notes", c: "Browser (right)", t: "Terminal (dock)" });
    expect(paneNames([{ id: "a", name: "Browser" }, null], null)).toEqual({ a: "Browser" });
  });
  it("finds the right divider of three", () => {
    const mid = { id: "m", appId: A };
    const s = [seam({ from: { app: A, item: "m" }, to: { app: N, item: "p2" }, kind: "share", content: "text" }, 5)];
    expect(dividerSeams(seamPairs(s), [left, mid, right], [left, mid, right]).map((d) => d.index)).toEqual([1]);
  });
});

describe("the ledger's words", () => {
  const d = dividerSeams(seamPairs([
    seam({ from: { app: B, item: "p1" }, to: { app: N, item: "p2" }, kind: "share", content: "link" }, 1),
    seam({ from: { app: B, item: "p1" }, to: { app: N, item: "p2" }, kind: "share", content: "link" }, 2),
    seam({ from: { app: B, item: "p1" }, to: { app: N, item: "p2" }, kind: "drop", content: "file" }, 3),
  ]), [left, right], [left, right])[0]!;
  it("says which way, what kind and when", () => {
    expect(ledgerLine(d, "Browser", "Notes", "10:42")).toBe("Browser → Notes: 2 links, 1 file, last at 10:42");
    expect(kindsLine(d)).toBe("1 dropped, 2 sent");
  });
  it("points the arrow the way things crossed, and names sides for one app", () => {
    expect(seamEnds({ ltr: 0, rtl: 2 }, "Browser", "Notes")).toBe("Notes → Browser");
    expect(seamEnds({ ltr: 1, rtl: 2 }, "Browser", "Notes")).toBe("Browser ↔ Notes");
    expect(seamEnds({ ltr: 1, rtl: 0 }, "Browser", "Browser")).toBe("Browser (left) → Browser (right)");
  });
});

describe("the ledger's rows (round fifteen)", () => {
  const log = [
    seam({ from: { app: B, item: "p1" }, to: { app: N }, kind: "share", content: "link" }, 1000),
    seam({ from: { app: N, item: "p2" }, to: { app: B, item: "p1" }, kind: "paste", content: "text", place: { noteId: "n_1" } }, 3000),
    seam({ from: { app: B, item: "p1" }, to: { app: A, item: "x" }, kind: "drop", content: "file" }, 4000),
    seam({ from: { app: B, item: "p1" }, to: { app: N, item: "p2" }, kind: "drop", content: "image" }, 2000),
  ];
  it("lists this divider's crossings latest first, with the side and pane each came from", () => {
    const { rows, more } = ledgerRows(log, { left: "p1", right: "p2" }, [left, right]);
    expect(more).toBe(0);
    expect(rows).toEqual([
      { at: 3000, side: "right", source: "p2", target: "p1", kind: "paste", content: "text", place: { noteId: "n_1" } },
      { at: 2000, side: "left", source: "p1", target: "p2", kind: "drop", content: "image" },
      { at: 1000, side: "left", source: "p1", target: "p2", kind: "share", content: "link" },
    ]);
  });
  it("follows the panes when they swap sides, and caps the list", () => {
    const { rows, more } = ledgerRows(log, { left: "p2", right: "p1" }, [right, left], 1);
    expect(rows).toEqual([{ at: 3000, side: "left", source: "p2", target: "p1", kind: "paste", content: "text", place: { noteId: "n_1" } }]);
    expect(more).toBe(2);
  });
  it("offers Undo only for a crossing that names the pane it went into and where it landed there (Undo one item)", () => {
    const withLanding = [
      seam({ from: { app: B, item: "p1" }, to: { app: N, item: "p2" }, kind: "paste", content: "link", landing: "n1" }, 5000),
      seam({ from: { app: B, item: "p1" }, to: { app: N, item: "p2" }, kind: "drop", content: "text", landing: "n2" }, 6000),
    ];
    const done = { ...must(withLanding[1], "second seam"), undone: true as const };
    const { rows } = ledgerRows([must(withLanding[0], "first seam"), done], { left: "p1", right: "p2" }, [left, right]);
    expect(rows).toEqual([
      { at: 6000, side: "left", source: "p1", target: "p2", kind: "drop", content: "text", landing: "n2", undone: true },
      { at: 5000, side: "left", source: "p1", target: "p2", kind: "paste", content: "link", landing: "n1" },
    ]);
  });
  it("says each row in words, naming the side when both panes show one app", () => {
    expect(rowLine({ side: "right", kind: "paste", content: "text" }, "Browser", "Notes")).toBe("Text pasted from Notes");
    expect(rowLine({ side: "left", kind: "cable", content: "image" }, "Notes", "Notes")).toBe("Picture carried by a connection from Notes (left)");
  });
  it("goes quiet after a while, and says the session's total", () => {
    expect(quietIn(1000, 1000)).toBe(SEAM_QUIET_MS);
    expect(quietIn(1000, 1000 + SEAM_QUIET_MS + 1)).toBe(0);
    expect(sessionLine(1)).toBe("1 crossing between panes in this window this session");
    expect(sessionLine(14)).toBe("14 crossings between panes in this window this session");
  });
});

describe("an action's title cut for a row", () => {
  it("never leaves half an emoji at the cut", () => {
    const out = actionTitleWords(`${"a".repeat(59)}\u{1F600} and more words after it`);
    expect(out).toBe(`${"a".repeat(59)}...`);
    expect(/[\ud800-\udbff](?![\udc00-\udfff])/.test(out)).toBe(false);
  });
  it("still cuts a long plain title at a word and keeps a short one whole", () => {
    expect(actionTitleWords("Update a note")).toBe("Update a note");
    expect(actionTitleWords(`${"word ".repeat(20)}`)).toBe(`${"word ".repeat(12).trim()}...`);
  });
});
