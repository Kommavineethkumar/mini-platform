// @vitest-environment happy-dom
// Half-remembered, Forget in another window (labs.recall; command.html#recall: "To forget: this page's Forget button").
// The floating palette, or a second main window, forgets a layout or a thing: this main window re-reads the record and,
// while that layout or thing is still on screen here, does not note it again (a layout is left out, a thing keeps only
// its app), as if the Forget had been pressed here. An Undo there lifts that. The floating palette reads the record from
// storage before it forgets, so it never writes over a layout noted here meanwhile.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { RECALL_DWELL_MS, RECALL_KEY, captureRecall, emptyRecall, forgetRecallSig, noteRecall, unforgetRecall, type RecallRecord } from "./layoutRecall";
import { __resetRecallForTests, forgetRecalledLayout, layoutRecall, recallRecord, rereadRecall, wireLayoutRecall } from "./layoutRecallStore";
import { forgetThing } from "./recallForgetThing";
import { labRecall } from "./labs";
import { apps, layout, toasts, winW } from "./store";

const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const two = (a: ViewItem, b: ViewItem): ShellLayout => ({ mode: 2, items: [a, b] });
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const HOUR = 3_600_000;
const REPORT = { path: "/Users/me/q3-report.pdf" };
const browserNotes = () => two(pane("b", "browser"), pane("n", "notes"));
const reportNotes = () => two(pane("r", "reader", REPORT), pane("n", "notes", { noteId: "n1" }));

function rec(): RecallRecord {
  let r: RecallRecord = emptyRecall;
  const add = (l: ShellLayout, t: number, id: string) => {
    const e = captureRecall(l, { maxCols: 3, now: t, where: { workspace: "" }, name: (i) => i.appId, id });
    if (!e) throw new Error("no entry");
    r = noteRecall(r, e, t);
  };
  add(browserNotes(), NOW - 30 * HOUR, "a");
  add(reportNotes(), NOW - 20 * HOUR, "b");
  add(two(pane("t", "term"), pane("n", "notes")), NOW - 5 * HOUR, "c");
  return r;
}
const sigOf = (r: RecallRecord, id: string) => r.entries.find((e) => e.id === id)?.sig ?? "";
const storedRec = (): RecallRecord => JSON.parse(localStorage.getItem(RECALL_KEY) ?? "{\"entries\":[]}") as RecallRecord;
/** Another window wrote `r` to this device's storage. */
const elsewhere = (r: RecallRecord) => {
  localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  window.dispatchEvent(new StorageEvent("storage", { key: RECALL_KEY }));
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  toasts.value = [];
  winW.value = 1400;
  apps.value = [app("browser", "Browser"), app("notes", "Notes"), app("term", "Terminal"), app("reader", "Reader")];
  layout.value = { mode: 1, items: [] };
  labRecall.value = false;
  __resetRecallForTests();
  localStorage.setItem(RECALL_KEY, JSON.stringify(rec()));
  labRecall.value = true;
});
afterEach(() => { __resetRecallForTests(); labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] }; vi.useRealTimers(); });

describe("Half-remembered: a Forget in another window", () => {
  it("a layout forgotten elsewhere while it stands here, not yet noted, is not noted again", () => {
    wireLayoutRecall();
    const sig = sigOf(recallRecord(), "a");
    layout.value = browserNotes();
    // Before it has stood long enough, the floating palette forgets it.
    elsewhere(forgetRecallSig(storedRec(), sig).record);
    expect(recallRecord().entries.some((e) => e.sig === sig)).toBe(false);
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    expect(recallRecord().entries.some((e) => e.sig === sig)).toBe(false);
    expect(storedRec().entries.some((e) => e.sig === sig)).toBe(false);
    // Another layout stands, then this one again later: recorded as usual.
    layout.value = { mode: 1, items: [pane("t", "term")] };
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    layout.value = browserNotes();
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    expect(recallRecord().entries.filter((e) => e.sig === sig)).toHaveLength(1);
  });

  it("without a Forget elsewhere the layout on screen is noted as usual (the control)", () => {
    wireLayoutRecall();
    const sig = sigOf(recallRecord(), "a");
    layout.value = browserNotes();
    elsewhere(storedRec());
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    expect(recallRecord().entries.filter((e) => e.sig === sig)).toHaveLength(2);
  });

  it("an Undo elsewhere lifts it, so the layout is noted again when it next stands", () => {
    wireLayoutRecall();
    const sig = sigOf(recallRecord(), "a");
    layout.value = browserNotes();
    const { record, gone } = forgetRecallSig(storedRec(), sig);
    elsewhere(record);
    elsewhere(unforgetRecall(storedRec(), gone, Date.now()));
    expect(recallRecord().entries.filter((e) => e.sig === sig)).toHaveLength(1);
    layout.value = browserNotes();
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    expect(recallRecord().entries.filter((e) => e.sig === sig)).toHaveLength(2);
  });

  it("a thing forgotten elsewhere while it shows here is noted with only its app", () => {
    wireLayoutRecall();
    const target = recallRecord().entries.find((e) => e.id === "b")?.panes[0];
    if (!target) throw new Error("no view");
    layout.value = reportNotes();
    elsewhere(forgetThing(storedRec(), target).record);
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    const paths = storedRec().entries.flatMap((e) => e.panes.map((p) => (p.params as { path?: string } | undefined)?.path ?? "-"));
    expect(paths).not.toContain(REPORT.path);
    // The note beside it is kept as it was.
    const last = recallRecord().entries[recallRecord().entries.length - 1];
    expect(last?.panes.map((p) => p.params)).toEqual([undefined, { noteId: "n1" }]);
  });

  it("the floating palette reads the record again before it forgets, so a layout noted meanwhile stays", () => {
    // This window was shown earlier: it holds the record as it was then.
    expect(recallRecord().entries.map((e) => e.id)).toEqual(["a", "b", "c"]);
    // Meanwhile the main window noted another layout.
    const e = captureRecall({ mode: 1, items: [pane("t", "term")] }, { maxCols: 3, now: NOW - HOUR, where: { workspace: "" }, name: (i) => i.appId, id: "d" });
    if (!e) throw new Error("no entry");
    localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(storedRec(), e, NOW - HOUR)));
    rereadRecall();
    expect(forgetRecalledLayout(sigOf(recallRecord(), "c"))).not.toBeNull();
    expect(storedRec().entries.map((x) => x.id)).toEqual(["a", "b", "d"]);
    expect(layoutRecall.value.entries.map((x) => x.id)).toEqual(["a", "b", "d"]);
  });

  it("reads nothing with the lab off", () => {
    labRecall.value = false;
    rereadRecall();
    expect(layoutRecall.value).toBe(emptyRecall);
  });
});
