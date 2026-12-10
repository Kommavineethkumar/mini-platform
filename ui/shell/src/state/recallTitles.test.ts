// @vitest-environment happy-dom
// Half-remembered, titles and shapes (labs.recall; command.html#recall "title, kind, shape"): with "Keep titles too" on in
// Settings › Privacy, each view's title is kept with the layout, so "the table next to the Atlas notes" finds it by name;
// a kept file's extension says its shape (a table, a picture, code). Titles are never kept for private views, the Vault,
// mail, sign-in, bank or health pages, or with the choice off, and turning the choice off takes out the titles kept.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { RECALL_KEY, RECALL_TITLES_KEY, RECALL_DWELL_MS, captureRecall, emptyRecall, noteRecall, parseRecall, recallTitle, stripRecallTitles, type RecallRecord } from "./layoutRecall";
import { __resetRecallForTests, keepRecallTitles, recallRecord, setKeepRecallTitles, wireLayoutRecall } from "./layoutRecallStore";
import { labRecall } from "./labs";
import { besideRecall, thingLabel } from "./recallBeside";
import { fuzzyRecall, viewFacets } from "./recallMatch";
import { kindFit, sketchRecall } from "./recallSketch";
import { apps, layout, titles, winW } from "./store";

const must = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.browser": "Browser", "dev.mini.vault": "Vault" };
const NOW = new Date(2026, 11, 9, 12, 0).getTime(); // a Wednesday
const day = (back: number, h: number) => { const d = new Date(NOW); d.setDate(d.getDate() - back); d.setHours(h, 0, 0, 0); return d.getTime(); };
const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });

function record(ls: { l: ShellLayout; at: number; titles?: Record<string, string> }[]): RecallRecord {
  let r = emptyRecall;
  ls.forEach((x, k) => {
    const e = captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}`, ...(x.titles ? { title: (i: ViewItem) => x.titles?.[i.id] } : {}) });
    if (!e) throw new Error("no recall entry");
    r = noteRecall(r, e, x.at);
  });
  return r;
}

// Monday: a table left of other notes. Tuesday 3 PM: a table on the left, the Atlas notes on the right.
const R = record([
  { l: { mode: 2, items: [pane("u", "dev.mini.files", { path: "/Users/me/budget.csv" }), pane("m", "dev.mini.notes", { noteId: "n2" })] }, at: day(2, 10), titles: { m: "Groceries" } },
  { l: { mode: 2, items: [pane("t", "dev.mini.files", { path: "/Users/me/q3-pricing.csv" }), pane("n", "dev.mini.notes", { noteId: "n1" })] }, at: day(1, 15), titles: { n: "Atlas launch notes" } },
]);

describe("recallTitle", () => {
  const v = (appId: string, params?: Record<string, unknown>, viewId = "main") => ({ appId, viewId, ...(params ? { params } : {}) });
  it("keeps a plain title, closed up and cut to length", () => {
    expect(recallTitle(v("dev.mini.notes"), "  Atlas   launch notes ")).toBe("Atlas launch notes");
    expect(must(recallTitle(v("dev.mini.notes"), "x".repeat(300))).length).toBe(120);
  });
  it("never keeps one for a private view, the Vault, a core page or a title that only repeats the app", () => {
    expect(recallTitle(v("dev.mini.browser", { private: true }), "Holiday plans")).toBeUndefined();
    expect(recallTitle(v("dev.mini.browser", undefined, "private-window"), "Holiday plans")).toBeUndefined();
    expect(recallTitle(v("dev.mini.vault"), "Work logins")).toBeUndefined();
    expect(recallTitle(v("core"), "Settings")).toBeUndefined();
    expect(recallTitle(v("dev.mini.notes"), "Notes", "Notes")).toBeUndefined();
  });
  it("never keeps a mail, sign-in, bank or health title, a title with a long number, or a page from such a site", () => {
    expect(recallTitle(v("dev.mini.browser"), "Inbox (3) - me@example.com")).toBeUndefined();
    expect(recallTitle(v("dev.mini.browser"), "Sign in to continue")).toBeUndefined();
    expect(recallTitle(v("dev.mini.browser"), "Your account 1234 5678 9012")).toBeUndefined();
    expect(recallTitle(v("dev.mini.browser", { url: "https://onlinebanking.example.com/home" }), "Home")).toBeUndefined();
    expect(recallTitle(v("dev.mini.browser", { url: "https://accounts.example.com/x" }), "Welcome")).toBeUndefined();
    expect(recallTitle(v("dev.mini.browser", { url: "https://atlas.example.com/plan" }), "Atlas plan")).toBe("Atlas plan");
  });
  it("never keeps what a private tab shows in place of its page, or a title that names accounts", () => {
    expect(recallTitle(v("dev.mini.browser"), "Private tab", "Browser")).toBeUndefined();
    expect(recallTitle(v("dev.mini.browser"), "New private window")).toBeUndefined();
    expect(recallTitle(v("dev.mini.browser"), "My Accounts - Contoso")).toBeUndefined();
  });
});

describe("kept titles", () => {
  it("are captured only when asked for, and read back through the same rules", () => {
    const l: ShellLayout = { mode: 1, items: [pane("n", "dev.mini.notes")] };
    expect(must(must(captureRecall(l, { maxCols: 3, now: NOW, where: { workspace: "" }, name: () => "Notes", id: "a" })).panes[0]).title).toBeUndefined();
    expect(must(must(captureRecall(l, { maxCols: 3, now: NOW, where: { workspace: "" }, name: () => "Notes", id: "a", title: () => "Atlas" })).panes[0]).title).toBe("Atlas");
    const raw = JSON.parse(JSON.stringify(R));
    raw.entries[0].panes[1].title = "Inbox (4)"; // a hand-edited store
    const back = parseRecall(raw);
    expect(must(must(back.entries[0]).panes[1]).title).toBeUndefined();
    expect(must(must(back.entries[1]).panes[1]).title).toBe("Atlas launch notes");
  });
  it("can all be taken out, leaving apps, places and times", () => {
    const bare = stripRecallTitles(R);
    expect(bare.entries.flatMap((e) => e.panes.map((p) => p.title))).toEqual([undefined, undefined, undefined, undefined]);
    expect(bare.entries.map((e) => e.sig)).toEqual(R.entries.map((e) => e.sig));
    expect(stripRecallTitles(bare)).toBe(bare);
  });
});

describe("finding by title and shape", () => {
  it("a title's words find the view and name it in the result", () => {
    const notes = must(must(R.entries[1]).panes[1]);
    expect(viewFacets(notes, 1).some((f) => f.words.includes("atlas"))).toBe(true);
    expect(thingLabel(notes)).toBe("Notes, “Atlas launch notes”");
    const hits = fuzzyRecall(R, "atlas notes", NOW);
    expect(hits[0]?.entry.id).toBe(must(R.entries[1]).id);
    expect(hits[0]?.reason).toContain("“Atlas launch notes”");
  });
  it("a title in another script is found by its own words", () => {
    const r = record([{ l: { mode: 2, items: [pane("f", "dev.mini.files"), pane("n", "dev.mini.notes")] }, at: day(1, 10), titles: { n: "Müller 会議メモ" } }]);
    expect(fuzzyRecall(r, "müller", NOW)[0]?.reason).toContain("Müller");
    expect(fuzzyRecall(r, "会議メモ", NOW)[0]?.reason).toContain("会議メモ");
  });
  it("a kept file's extension gives its shape", () => {
    const table = must(must(R.entries[1]).panes[0]);
    expect(kindFit(table, "table")).toBe(1);
    expect(kindFit(table, "image")).toBe(0);
    expect(kindFit({ appId: "dev.mini.files", viewId: "main", app: "Files", params: { path: "/a/shot.png" } }, "image")).toBe(1);
  });
  it("finds “the table next to the Atlas notes” and not the one next to other notes", () => {
    const hits = besideRecall(R, "the table next to the atlas notes", NOW);
    expect(hits[0]?.label).toBe("Files, q3-pricing.csv");
    expect(hits[0]?.reason).toMatch(/^Left of Notes/);
    expect(must(hits[0]).score).toBeGreaterThan(hits[1]?.score ?? 0);
  });
  it("the sketch's table clue fits the table", () => {
    const hits = sketchRecall(R, { thing: 0, near: [{ cell: 1, appId: "dev.mini.notes" }], kind: "table", sure: ["kind"] }, NOW);
    expect(hits.map((h) => h.label).sort()).toEqual(["Files, budget.csv", "Files, q3-pricing.csv"]);
  });
  it("with no titles kept, the title's words find nothing by name", () => {
    expect(fuzzyRecall(stripRecallTitles(R), "atlas", NOW)).toEqual([]);
  });
});

describe("Keep titles too (the store)", () => {
  const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
  const stand = (l: ShellLayout) => { layout.value = l; vi.advanceTimersByTime(RECALL_DWELL_MS + 10); };
  const storedTitles = () => (JSON.parse(localStorage.getItem(RECALL_KEY) ?? "{\"entries\":[]}").entries as { panes: { title?: string }[] }[]).map((e) => e.panes.map((p) => p.title ?? null));

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    localStorage.clear();
    __resetRecallForTests();
    winW.value = 1400;
    apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.browser", "Browser")];
    layout.value = { mode: 1, items: [] };
    titles.value = { n: { title: "Atlas launch notes" }, b: { title: "Atlas plan" } };
    labRecall.value = true;
    wireLayoutRecall();
  });
  afterEach(() => { __resetRecallForTests(); labRecall.value = false; apps.value = []; titles.value = {}; vi.useRealTimers(); });

  it("is off until the person turns it on: no titles are kept", () => {
    expect(keepRecallTitles()).toBe(false);
    stand({ mode: 2, items: [pane("b", "dev.mini.browser"), pane("n", "dev.mini.notes")] });
    expect(storedTitles()).toEqual([[null, null]]);
  });

  it("on: keeps the titles the apps showed; off again: takes out every title kept, now", () => {
    setKeepRecallTitles(true);
    expect(localStorage.getItem(RECALL_TITLES_KEY)).toBe("1");
    stand({ mode: 2, items: [pane("b", "dev.mini.browser"), pane("n", "dev.mini.notes")] });
    expect(storedTitles()).toEqual([["Atlas plan", "Atlas launch notes"]]);
    setKeepRecallTitles(false);
    expect(localStorage.getItem(RECALL_TITLES_KEY)).toBeNull();
    expect(storedTitles()).toEqual([[null, null]]);
    expect(must(recallRecord().entries[0]).panes.map((p) => p.title)).toEqual([undefined, undefined]);
  });

  it("titles left in storage while the choice is off are not read", () => {
    __resetRecallForTests();
    localStorage.setItem(RECALL_KEY, JSON.stringify(R));
    labRecall.value = true;
    expect(recallRecord().entries.flatMap((e) => e.panes.map((p) => p.title ?? null))).toEqual([null, null, null, null]);
  });

  it("turning it off with the lab off still takes the titles out of storage", () => {
    __resetRecallForTests();
    localStorage.setItem(RECALL_KEY, JSON.stringify(R));
    labRecall.value = false;
    setKeepRecallTitles(false);
    expect(storedTitles().flat()).toEqual([null, null, null, null]);
  });

  it("a store too full to take the bare record keeps no title: the stored copy goes", () => {
    setKeepRecallTitles(true);
    stand({ mode: 2, items: [pane("b", "dev.mini.browser"), pane("n", "dev.mini.notes")] });
    expect(storedTitles()).toEqual([["Atlas plan", "Atlas launch notes"]]);
    const full = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    setKeepRecallTitles(false);
    full.mockRestore();
    expect(localStorage.getItem(RECALL_KEY)).toBeNull();
    // This window still has the layouts, without their titles.
    expect(must(recallRecord().entries[0]).panes.map((p) => p.title)).toEqual([undefined, undefined]);
  });
});
