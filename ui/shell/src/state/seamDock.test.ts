// Living seams, the dock's top edge (round twenty-six): which crossings belong to the horizontal seam above the dock, its
// ledger rows and its words. Pure; the drawn mark is tested in frame/Panes.seamDock.ui.test.ts.
import { describe, expect, it } from "vitest";
import { dockEnds, dockLedgerLine, dockLedgerRows, dockNames, dockSeam, dockChangedCount, namesLine, type ShownPane } from "./seamDivider";
import { seamPairs, type Seam } from "./seams";

const B = "dev.mini.browser", N = "dev.mini.notes", T = "dev.mini.terminal";
const a: ShownPane = { id: "a", appId: B }, n: ShownPane = { id: "n", appId: N }, t: ShownPane = { id: "t", appId: T };
const shown = [a, n, t];
const seam = (from: [string, string?], to: [string, string?], at: number, extra: Partial<Seam> = {}): Seam =>
  ({ from: from[1] ? { app: from[0], item: from[1] } : { app: from[0] }, to: to[1] ? { app: to[0], item: to[1] } : { app: to[0] }, kind: "paste", content: "text", at, ...extra });

describe("dockSeam", () => {
  it("counts the crossings between the dock and the panes above it, each way", () => {
    const log = [seam([B, "a"], [T, "t"], 1), seam([T, "t"], [N, "n"], 2), seam([B, "a"], [N, "n"], 3), seam([T, "t"], [B, "a"], 4)];
    const d = dockSeam(seamPairs(log), t, [a, n], shown);
    expect(d).toMatchObject({ edge: "dock", dock: "t", above: ["a", "n"], with: ["a", "n"], count: 3, down: 1, up: 2, lastAt: 4, contents: { text: 3 } });
  });
  it("is null with no dock, nothing crossed, or only a crossing with a pane beside the dock", () => {
    const log = [seam([N, "n"], [T, "t"], 1)];
    expect(dockSeam(seamPairs(log), null, [a, n], shown)).toBeNull();
    expect(dockSeam([], t, [a, n], shown)).toBeNull();
    // The dock under the first column only: Notes in the second column is beside it, not above it.
    expect(dockSeam(seamPairs(log), t, [a], shown)).toBeNull();
  });
  it("lands an app-only end only when one pane shows the app", () => {
    const log = [seam([B, "a"], [T], 1)];
    expect(dockSeam(seamPairs(log), t, [a, n], shown)?.count).toBe(1);
    expect(dockSeam(seamPairs(log), t, [a, n], [...shown, { id: "t2", appId: T }])).toBeNull();
  });
  it("skips empty slots above", () => {
    const log = [seam([B, "a"], [T, "t"], 1)];
    expect(dockSeam(seamPairs(log), t, [null, a], shown)).toMatchObject({ above: ["a"], with: ["a"] });
  });
});

describe("the dock edge's ledger", () => {
  it("lists only its own crossings, latest first, and which side each came from", () => {
    const log = [seam([B, "a"], [T, "t"], 1), seam([B, "a"], [N, "n"], 2), seam([T, "t"], [N, "n"], 3, { kind: "drop", content: "link" })];
    const { rows, more } = dockLedgerRows(log, { dock: "t", above: ["a", "n"] }, shown, 1);
    expect(rows).toEqual([{ at: 3, side: "dock", source: "t", target: "n", kind: "drop", content: "link" }]);
    expect(more).toBe(1);
  });
  it("carries landings, sources and changes as a divider's rows do", () => {
    const log = [seam([B, "a"], [T, "t"], 1, { landing: "L1", source: "S1", changed: true })];
    const { rows } = dockLedgerRows(log, { dock: "t", above: ["a"] }, shown);
    expect(rows[0]).toMatchObject({ side: "above", landing: "L1", lift: "S1", changed: true });
    expect(dockChangedCount(log, { dock: "t", above: ["a"] }, shown)).toBe(1);
  });
  it("says the panes with an arrow each way something crossed", () => {
    expect(namesLine([])).toBe("");
    expect(namesLine(["Browser"])).toBe("Browser");
    expect(namesLine(["Browser", "Notes", "Canvas"])).toBe("Browser, Notes and Canvas");
    expect(dockEnds({ up: 0, down: 2 }, "Terminal (dock)", ["Browser"])).toBe("Browser → Terminal (dock)");
    expect(dockEnds({ up: 1, down: 0 }, "Terminal (dock)", ["Browser", "Notes"])).toBe("Terminal (dock) → Browser and Notes");
    expect(dockEnds({ up: 1, down: 1 }, "Terminal (dock)", ["Browser"])).toBe("Browser ↔ Terminal (dock)");
    const d = must(dockSeam(seamPairs([seam([B, "a"], [T, "t"], 1)]), t, [a], shown));
    expect(dockLedgerLine(d, "Terminal (dock)", ["Browser"], "10:42")).toBe("Browser → Terminal (dock): 1 piece of text, last at 10:42");
  });
  it("names the dock, and tells two panes above of the same app apart by column", () => {
    expect(dockNames({ id: "t", name: "Terminal" }, [{ id: "a", name: "Browser", column: 0 }, { id: "n", name: "Notes", column: 1 }], 2))
      .toEqual({ a: "Browser", n: "Notes", t: "Terminal (dock)" });
    expect(dockNames({ id: "b3", name: "Browser" }, [{ id: "b1", name: "Browser", column: 0 }, { id: "n", name: "Notes", column: 1 }, { id: "b2", name: "Browser", column: 2 }], 3))
      .toEqual({ b1: "Browser (left)", n: "Notes", b2: "Browser (right)", b3: "Browser (dock)" });
  });
});

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing value"); return v; }
