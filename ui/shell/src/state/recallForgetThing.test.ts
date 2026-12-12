// @vitest-environment happy-dom
// Half-remembered, Forget this thing (labs.recall; command.html#recall: "a history of what each pane showed ... To
// forget: this page's Forget button"). Forget takes one kept thing (a file, a site, a title) out of every layout kept on
// this device and keeps the layouts, with only the app where it stood; a layout still showing it is noted without it
// until a layout without it has stood; Undo puts it back; with the lab off nothing is read or changed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { RECALL_DWELL_MS, RECALL_KEY, captureRecall, emptyRecall, noteRecall, type RecallRecord, type RecallView } from "./layoutRecall";
import { __resetRecallForTests, forgetRecalledThing, layoutRecall, recallRecord, unforgetRecalledThing, wireLayoutRecall } from "./layoutRecallStore";
import { forgetThing, forgotThingLine, keepsThing, sameThing, thingMarks, unforgetThing } from "./recallForgetThing";
import { viewsOf } from "./recallMatch";
import { labRecall } from "./labs";
import { apps, layout, toasts, winW } from "./store";

const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const two = (a: ViewItem, b: ViewItem): ShellLayout => ({ mode: 2, items: [a, b] });
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const HOUR = 3_600_000;
const REPORT = { path: "/Users/me/q3-report.pdf" };
const OTHER = { path: "/Users/me/q2-report.pdf" };

function rec(): RecallRecord {
  let r: RecallRecord = emptyRecall;
  const add = (l: ShellLayout, t: number, id: string) => {
    const e = captureRecall(l, { maxCols: 3, now: t, where: { workspace: "" }, name: (i) => i.appId, id });
    if (!e) throw new Error("no entry");
    r = noteRecall(r, e, t);
  };
  // The report beside Notes twice, beside the Terminal once, and another PDF once.
  add(two(pane("r", "reader", REPORT), pane("n", "notes", { noteId: "n1" })), NOW - 30 * HOUR, "a");
  add(two(pane("r", "reader", OTHER), pane("n", "notes", { noteId: "n1" })), NOW - 20 * HOUR, "b");
  add(two(pane("t", "term"), pane("r", "reader", REPORT)), NOW - 10 * HOUR, "c");
  add(two(pane("r", "reader", REPORT), pane("n", "notes", { noteId: "n2" })), NOW - 5 * HOUR, "d");
  return r;
}
const viewAt = (r: RecallRecord, id: string, n: number): RecallView => {
  const e = r.entries.find((x) => x.id === id);
  const v = e ? viewsOf(e)[n] : undefined;
  if (!v) throw new Error(`no view ${id}/${n}`);
  return v;
};
const storedPaths = () => (JSON.parse(localStorage.getItem(RECALL_KEY) ?? "{\"entries\":[]}").entries as { panes: { params?: { path?: string } }[] }[])
  .map((e) => e.panes.map((p) => p.params?.path ?? "-").join(" "));

describe("forget one thing, the pure part", () => {
  it("names a thing by its kept params, title and file or site, and not by who sent it", () => {
    expect(keepsThing({ appId: "notes", viewId: "main", app: "Notes" })).toBe(false);
    expect(keepsThing({ appId: "notes", viewId: "main", app: "Notes", params: { from: "dev.mini.term" } })).toBe(false);
    expect(thingMarks({ appId: "reader", viewId: "main", app: "Reader", params: REPORT })).toEqual([`p:${JSON.stringify([["path", REPORT.path]])}`, "s:q3-report.pdf"]);
    const page = (url: string): RecallView => ({ appId: "browser", viewId: "main", app: "Browser", params: { url } });
    // The row says "Browser, example.com": every page of that site kept is the same thing.
    expect(sameThing(page("https://example.com/b"), page("https://example.com/a"))).toBe(true);
    expect(sameThing(page("https://other.example/a"), page("https://example.com/a"))).toBe(false);
    // Another app with the same file is not the same thing.
    expect(sameThing({ appId: "files", viewId: "main", app: "Files", params: REPORT }, { appId: "reader", viewId: "main", app: "Reader", params: REPORT })).toBe(false);
    // A kept title is enough.
    expect(sameThing({ appId: "notes", viewId: "main", app: "Notes", params: { noteId: "x" }, title: "Atlas notes" }, { appId: "notes", viewId: "main", app: "Notes", title: "Atlas notes" })).toBe(true);
  });

  it("keeps the layouts and leaves only the app where the thing stood, and Undo puts it back", () => {
    const r = rec();
    const { record, before, views } = forgetThing(r, viewAt(r, "a", 0));
    expect(before.map((e) => e.id)).toEqual(["a", "c", "d"]);
    expect(views).toBe(3);
    expect(record.entries.map((e) => e.id)).toEqual(["a", "b", "c", "d"]);
    expect(viewAt(record, "a", 0)).toEqual({ appId: "reader", viewId: "main", app: "reader", col: 0 });
    expect(viewAt(record, "c", 1).params).toBeUndefined();
    // The other PDF and the notes beside it are untouched, and the layouts are still the same layouts.
    expect(viewAt(record, "b", 0).params).toEqual(OTHER);
    expect(viewAt(record, "a", 1).params).toEqual({ noteId: "n1" });
    expect(record.entries.map((e) => e.sig)).toEqual(r.entries.map((e) => e.sig));
    // Nothing kept for it: the same record.
    expect(forgetThing(record, viewAt(r, "a", 0)).record).toBe(record);
    expect(unforgetThing(record, before, NOW)).toEqual(r);
    // Undo never brings back an entry the record no longer holds.
    expect(unforgetThing({ entries: record.entries.filter((e) => e.id !== "c") }, before, NOW).entries.map((e) => e.id)).toEqual(["a", "b", "d"]);
    expect(forgotThingLine("Reader, q3-report.pdf", "Reader", 3)).toBe("Forgot Reader, q3-report.pdf from your layout history (in 3 layouts). Those layouts keep only Reader there.");
    expect(forgotThingLine("Reader, q3-report.pdf", "Reader", 1)).toBe("Forgot Reader, q3-report.pdf from your layout history. Its layout keeps only Reader there.");
  });
});

describe("forget one thing, on this device", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    localStorage.clear();
    toasts.value = [];
    winW.value = 1400;
    apps.value = [app("reader", "Reader"), app("notes", "Notes"), app("term", "Terminal")];
    layout.value = { mode: 1, items: [] };
    labRecall.value = false;
    __resetRecallForTests();
    localStorage.setItem(RECALL_KEY, JSON.stringify(rec()));
  });
  afterEach(() => { __resetRecallForTests(); labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] }; vi.useRealTimers(); });

  it("does nothing with the lab off", () => {
    const before = localStorage.getItem(RECALL_KEY);
    expect(forgetRecalledThing("a", 0)).toBeNull();
    expect(localStorage.getItem(RECALL_KEY)).toBe(before);
    expect(layoutRecall.value).toBe(emptyRecall);
  });

  it("takes the thing out of every kept layout on this device, and Undo puts it back", () => {
    labRecall.value = true;
    const f = forgetRecalledThing("a", 0);
    expect(f?.before.map((e) => e.id)).toEqual(["a", "c", "d"]);
    expect(storedPaths()).toEqual(["- -", `${OTHER.path} -`, "- -", "- -"]);
    expect(recallRecord().entries).toHaveLength(4);
    // A second press, or a view that kept only its app, finds nothing.
    expect(forgetRecalledThing("a", 0)).toBeNull();
    expect(forgetRecalledThing("c", 0)).toBeNull();
    expect(forgetRecalledThing("gone", 0)).toBeNull();
    expect(f && unforgetRecalledThing(f)).toBe(true);
    expect(storedPaths()).toEqual([`${REPORT.path} -`, `${OTHER.path} -`, `- ${REPORT.path}`, `${REPORT.path} -`]);
    // With the lab off, Undo changes nothing.
    const g = forgetRecalledThing("a", 0);
    labRecall.value = false;
    expect(g && unforgetRecalledThing(g)).toBe(false);
  });

  it("notes a layout still showing it without it, and notes it as usual after a layout without it", () => {
    labRecall.value = true;
    wireLayoutRecall();
    const showing = () => two(pane("r", "reader", REPORT), pane("n", "notes", { noteId: "n3" }));
    layout.value = showing();
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    const last = () => recallRecord().entries[recallRecord().entries.length - 1];
    expect(last()?.panes[0]?.params).toEqual(REPORT);
    expect(forgetRecalledThing(last()?.id ?? "", 0)).not.toBeNull();
    expect(last()?.panes[0]?.params).toBeUndefined();
    // Still on screen (the same arrangement, a new layout value): noted, but only Reader where it stood.
    layout.value = showing();
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    expect(last()?.panes[0]?.params).toBeUndefined();
    expect(last()?.panes[1]?.params).toEqual({ noteId: "n3" });
    expect(storedPaths().every((p) => !p.includes("q3-report"))).toBe(true);
    // A layout without it stands, then it is opened again later: recorded as usual.
    layout.value = { mode: 1, items: [pane("t", "term")] };
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    layout.value = showing();
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    expect(last()?.panes[0]?.params).toEqual(REPORT);
  });
});
