// @vitest-environment happy-dom
// Half-remembered, a browsing-data clear reaches the layout history (labs.recall; command.html#recall: "Settings › Privacy ›
// Clear history for both"). Delete browsing data takes every web address and page title kept in the layouts of its range out
// of the record on this device, keeps the layouts with only the apps there, holds a layout still showing them until one
// without them stands, and an agent-only clear takes out only what the Agent put on screen.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { RECALL_DWELL_MS, RECALL_KEY, captureRecall, emptyRecall, noteRecall, type RecallRecord, type RecallView } from "./layoutRecall";
import { __resetRecallForTests, forgetBrowsedLayouts, layoutRecall, recallRecord, wireLayoutRecall } from "./layoutRecallStore";
import { BROWSED_CLEAR_NOTE, browsedClearedLine, browsedOnScreen, browsedView, clearBrowsedIn } from "./recallBrowsingCleared";
import { viewsOf } from "./recallMatch";
import { BROWSER_APP, labRecall } from "./labs";
import { apps, layout, winW } from "./store";

const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const two = (a: ViewItem, b: ViewItem): ShellLayout => ({ mode: 2, items: [a, b] });
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const HOUR = 3_600_000;
const SITE = { url: "https://harbourferries.example/timetable" };
const PDF = { url: "https://example.com/q3.pdf" };
const NOTE = { noteId: "n1" };
const FILE = { path: "/Users/me/q3-report.pdf" };
const AGENT = "dev.mini.agent";

function rec(): RecallRecord {
  let r: RecallRecord = emptyRecall;
  const add = (l: ShellLayout, t: number, id: string) => {
    const e = captureRecall(l, { maxCols: 3, now: t, where: { workspace: "" }, name: (i) => i.appId, id, who: true });
    if (!e) throw new Error("no entry");
    r = noteRecall(r, e, t);
  };
  add(two(pane("b", BROWSER_APP, SITE), pane("n", "notes", NOTE)), NOW - 30 * HOUR, "old");
  add(two(pane("r", "reader", PDF), pane("f", "files", FILE)), NOW - 20 * HOUR, "pdf");
  add(two(pane("b", BROWSER_APP, { ...SITE, intent: "open", from: AGENT }), pane("n", "notes", NOTE)), NOW - 2 * HOUR, "agent");
  add(two(pane("t", "term"), pane("n", "notes", NOTE)), NOW - HOUR, "plain");
  return r;
}
const viewAt = (r: RecallRecord, id: string, n: number): RecallView => {
  const e = r.entries.find((x) => x.id === id);
  const v = e ? viewsOf(e)[n] : undefined;
  if (!v) throw new Error(`no view ${id}/${n}`);
  return v;
};
const storedUrls = () => (JSON.parse(localStorage.getItem(RECALL_KEY) ?? "{\"entries\":[]}").entries as { panes: { params?: { url?: string } }[] }[])
  .flatMap((e) => e.panes.map((p) => p.params?.url)).filter((u): u is string => typeof u === "string");

describe("a browsing clear, the pure part", () => {
  it("counts a web address in any app, and any kept site or title of a Browser view, as browsed", () => {
    expect(browsedView({ appId: "reader", viewId: "main", app: "Reader", params: PDF })).toBe(true);
    expect(browsedView({ appId: BROWSER_APP, viewId: "main", app: "Browser", title: "Timetable" })).toBe(true);
    expect(browsedView({ appId: BROWSER_APP, viewId: "main", app: "Browser" })).toBe(false);
    expect(browsedView({ appId: "files", viewId: "main", app: "Files", params: FILE })).toBe(false);
    expect(browsedView({ appId: "notes", viewId: "main", app: "Notes", params: NOTE, title: "Atlas notes" })).toBe(false);
  });

  it("strips the browsed views of layouts inside the range to their apps, and keeps the layouts", () => {
    const r = rec();
    const { record, views, layouts } = clearBrowsedIn(r, { since: NOW - 3 * HOUR, until: NOW });
    expect([views, layouts]).toEqual([1, 1]);
    expect(viewAt(record, "agent", 0)).toEqual({ appId: BROWSER_APP, viewId: "main", app: BROWSER_APP, col: 0, by: AGENT });
    expect(viewAt(record, "agent", 1).params).toEqual(NOTE);
    // Before the range: untouched. The layouts and their order stay.
    expect(viewAt(record, "old", 0).params).toEqual(SITE);
    expect(record.entries.map((e) => e.sig)).toEqual(r.entries.map((e) => e.sig));
  });

  it("covers every time with no since, a layout that stood into the range, and the same record when nothing is covered", () => {
    const r = rec();
    const all = clearBrowsedIn(r, { until: NOW });
    expect([all.views, all.layouts]).toEqual([3, 3]);
    expect(viewAt(all.record, "pdf", 0).params).toBeUndefined();
    expect(viewAt(all.record, "pdf", 1).params).toEqual(FILE);
    expect(clearBrowsedIn(all.record, { until: NOW }).record).toBe(all.record);
    const long: RecallRecord = { entries: r.entries.map((e) => (e.id === "old" ? { ...e, until: NOW - 30 * 60_000 } : e)) };
    expect(viewAt(clearBrowsedIn(long, { since: NOW - HOUR, until: NOW }).record, "old", 0).params).toBeUndefined();
    expect(clearBrowsedIn(r, { since: NOW - 10 * 60_000, until: NOW }).record).toBe(r);
  });

  it("takes out only what the Agent put on screen for an agent-only clear, at any time", () => {
    const { record, views } = clearBrowsedIn(rec(), { until: NOW, agentOnly: true });
    expect(views).toBe(1);
    expect(viewAt(record, "agent", 0).params).toBeUndefined();
    expect(viewAt(record, "old", 0).params).toEqual(SITE);
  });

  it("finds what is on screen now, and words the line", () => {
    const e = rec().entries.find((x) => x.id === "agent") ?? null;
    expect(browsedOnScreen(e, { since: NOW - 60_000, until: NOW }).map((v) => v.appId)).toEqual([BROWSER_APP]);
    expect(browsedOnScreen(e, { until: NOW, agentOnly: true })).toHaveLength(1);
    expect(browsedOnScreen(null, { until: NOW })).toEqual([]);
    expect(browsedClearedLine(1)).toBe("Took 1 page out of your layout history. Those layouts keep only the apps.");
    expect(browsedClearedLine(3)).toBe("Took 3 pages out of your layout history. Those layouts keep only the apps.");
    expect(browsedClearedLine(0)).toBe("");
    expect(BROWSED_CLEAR_NOTE).not.toMatch(/—/);
  });
});

describe("a browsing clear, on this device", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    localStorage.clear();
    winW.value = 1400;
    apps.value = [app(BROWSER_APP, "Browser"), app("notes", "Notes"), app("reader", "Reader"), app("files", "Files"), app("term", "Terminal")];
    layout.value = { mode: 1, items: [] };
    labRecall.value = false;
    __resetRecallForTests();
    localStorage.setItem(RECALL_KEY, JSON.stringify(rec()));
  });
  afterEach(() => { __resetRecallForTests(); labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] }; vi.useRealTimers(); });

  it("takes the pages out of the stored record with the lab on, and says how many", () => {
    labRecall.value = true;
    expect(forgetBrowsedLayouts({ since: NOW - 3 * HOUR, until: NOW })).toBe(1);
    expect(storedUrls()).toEqual([SITE.url, PDF.url]);
    expect(recallRecord().entries).toHaveLength(4);
    expect(forgetBrowsedLayouts({ since: NOW - 3 * HOUR, until: NOW })).toBe(0);
  });

  it("takes them out of the stored record with the lab off too, without loading or showing it", () => {
    expect(forgetBrowsedLayouts({ until: NOW })).toBe(3);
    expect(storedUrls()).toEqual([]);
    expect(layoutRecall.value).toBe(emptyRecall);
    // Nothing kept: nothing to do.
    localStorage.clear();
    expect(forgetBrowsedLayouts({ until: NOW })).toBe(0);
    expect(localStorage.getItem(RECALL_KEY)).toBeNull();
  });

  it("notes a layout still showing a cleared page without it, and as usual after a layout without it", () => {
    labRecall.value = true;
    wireLayoutRecall();
    const showing = () => two(pane("b", BROWSER_APP, SITE), pane("n", "notes", { noteId: "n3" }));
    layout.value = showing();
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    const last = () => recallRecord().entries[recallRecord().entries.length - 1];
    expect(last()?.panes[0]?.params).toEqual(SITE);
    expect(forgetBrowsedLayouts({ since: Date.now() - HOUR, until: Date.now() })).toBeGreaterThan(0);
    expect(last()?.panes[0]?.params).toBeUndefined();
    // Still on screen (the same arrangement, a new layout value): noted, but only the Browser where it stood.
    layout.value = showing();
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    expect(last()?.panes[0]?.params).toBeUndefined();
    expect(last()?.panes[1]?.params).toEqual({ noteId: "n3" });
    expect(storedUrls().filter((u) => u === SITE.url)).toHaveLength(2); // the two layouts from before the hour cleared
    // A layout without it stands, then it is visited again: recorded as usual.
    layout.value = { mode: 1, items: [pane("t", "term")] };
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    layout.value = showing();
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    expect(last()?.panes[0]?.params).toEqual(SITE);
  });
});
