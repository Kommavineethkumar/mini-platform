// @vitest-environment happy-dom
// Half-remembered, Forget this layout (labs.recall; command.html#recall: "the history needs a visible switch and a
// clear-all", here one layout at a time). Forget takes every kept time of one layout, and its "Not it" mark, out of the
// record on this device; the layout still on screen is not noted again until another one has stood; Undo puts it back;
// with the lab off nothing is read or changed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { NOT_IT_KEY, RECALL_DWELL_MS, RECALL_KEY, captureRecall, emptyRecall, forgetRecallSig, forgotLine, noteRecall, unforgetRecall, type RecallRecord } from "./layoutRecall";
import { __resetRecallForTests, forgetRecalledLayout, layoutRecall, noteNotIt, notItMarks, recallRecord, unforgetRecalledLayout, wireLayoutRecall } from "./layoutRecallStore";
import { labRecall } from "./labs";
import { apps, layout, toasts, winW } from "./store";

const v = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const lay = (...ids: string[]): ShellLayout => ({ mode: ids.length as ShellLayout["mode"], items: ids.map((a, k) => v(`p${k}`, a)) });
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const HOUR = 3_600_000;

function rec(): RecallRecord {
  let r: RecallRecord = emptyRecall;
  const add = (l: ShellLayout, t: number, id: string) => {
    const e = captureRecall(l, { maxCols: 3, now: t, where: { workspace: "" }, name: (i) => i.appId, id });
    if (!e) throw new Error("no entry");
    r = noteRecall(r, e, t);
  };
  // The same layout kept twice (hours apart, so not merged), and one other.
  add(lay("browser", "notes"), NOW - 30 * HOUR, "a");
  add(lay("term", "notes"), NOW - 20 * HOUR, "b");
  add(lay("browser", "notes"), NOW - 5 * HOUR, "c");
  return r;
}
const stored = () => { const s = localStorage.getItem(RECALL_KEY); return s ? (JSON.parse(s).entries as { id: string }[]).map((e) => e.id) : null; };
const sigOf = (r: RecallRecord, id: string) => r.entries.find((e) => e.id === id)?.sig ?? "";

describe("forget one layout, the pure part", () => {
  it("takes every kept time of that layout out, and Undo puts them back in time order", () => {
    const r = rec();
    const { record, gone } = forgetRecallSig(r, sigOf(r, "a"));
    expect(gone.map((e) => e.id)).toEqual(["a", "c"]);
    expect(record.entries.map((e) => e.id)).toEqual(["b"]);
    expect(unforgetRecall(record, gone, NOW).entries.map((e) => e.id)).toEqual(["a", "b", "c"]);
    // Nothing kept for it: the same record.
    expect(forgetRecallSig(r, "nope").record).toBe(r);
    // Undo never doubles an entry already there.
    expect(unforgetRecall(r, gone, NOW)).toBe(r);
    expect(forgotLine("Browser, Notes", 2)).toBe("Forgot Browser, Notes from your layout history (kept 2 times).");
    expect(forgotLine("Notes", 1)).toBe("Forgot Notes from your layout history.");
  });
});

describe("forget one layout, on this device", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    localStorage.clear();
    toasts.value = [];
    winW.value = 1400;
    apps.value = [app("browser", "Browser"), app("notes", "Notes"), app("term", "Terminal")];
    layout.value = { mode: 1, items: [] };
    labRecall.value = false;
    __resetRecallForTests();
    localStorage.setItem(RECALL_KEY, JSON.stringify(rec()));
  });
  afterEach(() => { __resetRecallForTests(); labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] }; vi.useRealTimers(); });

  it("does nothing with the lab off", () => {
    const before = localStorage.getItem(RECALL_KEY);
    expect(forgetRecalledLayout(sigOf(rec(), "a"))).toBeNull();
    expect(localStorage.getItem(RECALL_KEY)).toBe(before);
    expect(layoutRecall.value).toBe(emptyRecall);
  });

  it("forgets every kept time and its Not it mark, and Undo puts both back", () => {
    labRecall.value = true;
    const sig = sigOf(recallRecord(), "a");
    noteNotIt(sig);
    noteNotIt(sigOf(recallRecord(), "b"));
    const f = forgetRecalledLayout(sig);
    expect(f?.gone.map((e) => e.id)).toEqual(["a", "c"]);
    expect(stored()).toEqual(["b"]);
    expect(recallRecord().entries.map((e) => e.id)).toEqual(["b"]);
    expect(Object.keys(notItMarks())).toEqual([sigOf(rec(), "b")]);
    expect(Object.keys(JSON.parse(localStorage.getItem(NOT_IT_KEY) ?? "{}"))).toEqual([sigOf(rec(), "b")]);
    // A second press finds nothing.
    expect(forgetRecalledLayout(sig)).toBeNull();
    expect(f && unforgetRecalledLayout(f)).toBe(true);
    expect(stored()).toEqual(["a", "b", "c"]);
    expect(notItMarks()[sig]?.n).toBe(1);
  });

  it("does not note the forgotten layout again while it stays on screen, and notes it after another layout", () => {
    labRecall.value = true;
    wireLayoutRecall();
    layout.value = lay("browser", "notes");
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    const sig = sigOf(recallRecord(), "a");
    // The layout on screen is noted as a third kept time (the last was hours ago).
    expect(recallRecord().entries.filter((e) => e.sig === sig)).toHaveLength(3);
    expect(forgetRecalledLayout(sig)).not.toBeNull();
    // Still on screen (the same arrangement, a new layout value): not noted again.
    layout.value = lay("browser", "notes");
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    expect(recallRecord().entries.some((e) => e.sig === sig)).toBe(false);
    // Another layout stands, then this one again later: recorded as usual.
    layout.value = lay("term");
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    layout.value = lay("browser", "notes");
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    expect(recallRecord().entries.filter((e) => e.sig === sig)).toHaveLength(1);
  });
});
