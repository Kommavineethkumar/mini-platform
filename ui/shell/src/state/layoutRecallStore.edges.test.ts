// @vitest-environment happy-dom
// Half-remembered (labs.recall), the unhappy paths of the shell's side: a corrupt, oversized, future-dated or older stored
// record, a full or throwing localStorage, "Forget layout history" while a layout is still on its way to being recorded and
// in another window, the lab turned off and on again, a layout whose apps are gone, and the empty state of the search.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { columns, type ShellLayout, type ViewItem } from "./layout";
import { emptyHistory } from "./layoutHistory";
import { RECALL_DWELL_MS, RECALL_KEY, RECALL_MAX, captureRecall, emptyRecall, recallWhen, type RecallEntry } from "./layoutRecall";
import { __resetRecallForTests, forgetLayoutHistory, keptLayouts, layoutRecall, recallRecord, refreshRecallForFloating, restoreRecalled, wireLayoutRecall } from "./layoutRecallStore";
import { labRecall } from "./labs";
import { apps, layout, layoutHistory, toasts, winW } from "./store";
import { recallClueItems, recallPaletteItems } from "../frame/recallCommands";
import { api } from "../api/client";

const v = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const split = (a: string, b: string): ShellLayout => ({ mode: 2, items: [v("p1", a), v("p2", b)] });
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const DAY = 86_400_000;
const entry = (l: ShellLayout, at: number, id: string): RecallEntry => {
  const e = captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => i.appId, id });
  if (!e) throw new Error("layout not worth recording");
  return e;
};
const keep = (...es: RecallEntry[]) => localStorage.setItem(RECALL_KEY, JSON.stringify({ entries: es }));
const stored = () => { const s = localStorage.getItem(RECALL_KEY); return s ? JSON.parse(s).entries as unknown[] : null; };
const stand = (l: ShellLayout) => { layout.value = l; vi.advanceTimersByTime(RECALL_DWELL_MS + 10); };
const storageEvent = (key: string | null) => window.dispatchEvent(new StorageEvent("storage", { key }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  toasts.value = [];
  winW.value = 1400;
  apps.value = [app("browser", "Browser"), app("notes", "Notes"), app("term", "Terminal")];
  layout.value = { mode: 1, items: [] };
  layoutHistory.value = emptyHistory;
  labRecall.value = false;
  __resetRecallForTests();
});
afterEach(() => { vi.restoreAllMocks(); __resetRecallForTests(); labRecall.value = false; apps.value = []; vi.useRealTimers(); });

describe("a stored record that is not what was written", () => {
  beforeEach(() => { labRecall.value = true; });

  it.each([
    ["not JSON", "{oops"],
    ["a bare array", "[1,2,3]"],
    ["another version's shape", JSON.stringify({ version: 0, layouts: [{ a: 1 }] })],
    ["entries that are not a list", JSON.stringify({ entries: "x" })],
    ["entries that are not entries", JSON.stringify({ entries: [null, 7, "a", { id: 1 }, { id: "x", at: 1, until: 2, mode: 9, panes: [] }] })],
  ])("reads %s as an empty history and goes on recording", (_name, raw) => {
    localStorage.setItem(RECALL_KEY, raw);
    expect(() => recallRecord(NOW)).not.toThrow();
    expect(recallRecord(NOW).entries).toEqual([]);
    wireLayoutRecall();
    stand(split("browser", "notes"));
    expect(stored()).toHaveLength(1);
  });

  it("keeps at most RECALL_MAX layouts when more than that were stored, and writes the smaller record back", () => {
    const many = Array.from({ length: RECALL_MAX + 150 }, (_, i) => entry(split("browser", i % 2 ? "notes" : "term"), NOW - (i + 1) * 60_000, `rc${i}`));
    localStorage.setItem(RECALL_KEY, JSON.stringify({ entries: many }));
    expect(recallRecord(NOW).entries.length).toBe(RECALL_MAX);
    expect(stored()).toHaveLength(RECALL_MAX);
  });

  it("drops what is older than 90 days and what is dated more than a day ahead", () => {
    keep(entry(split("browser", "notes"), NOW - 91 * DAY, "old"), entry(split("term", "notes"), NOW - 1000, "ok"), entry(split("browser", "term"), NOW + 400 * DAY, "future"));
    expect(recallRecord(NOW).entries.map((e) => e.id)).toEqual(["ok"]);
    expect(JSON.parse(localStorage.getItem(RECALL_KEY) ?? "{}").entries).toHaveLength(1);
  });
});

describe("a full or throwing localStorage", () => {
  it("keeps recording for the session when writes fail", () => {
    labRecall.value = true;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    wireLayoutRecall();
    expect(() => stand(split("browser", "notes"))).not.toThrow();
    expect(layoutRecall.value.entries).toHaveLength(1);
    expect(recallPaletteItems("browser")).toHaveLength(1);
  });

  it("reads an empty history when reads throw, with the lab on or off", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new DOMException("denied", "SecurityError"); });
    expect(keptLayouts(NOW)).toEqual([]);
    labRecall.value = true;
    expect(recallRecord(NOW).entries).toEqual([]);
    wireLayoutRecall();
    expect(() => stand(split("browser", "notes"))).not.toThrow();
  });

  it("forgets in memory even when the stored record cannot be removed", () => {
    labRecall.value = true;
    wireLayoutRecall();
    stand(split("browser", "notes"));
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw new DOMException("denied", "SecurityError"); });
    expect(() => forgetLayoutHistory()).not.toThrow();
    expect(layoutRecall.value).toBe(emptyRecall);
  });
});

describe("Forget layout history", () => {
  beforeEach(() => { labRecall.value = true; wireLayoutRecall(); });

  it("also drops the layout that has not yet stood long enough to be recorded", () => {
    layout.value = split("browser", "notes");
    vi.advanceTimersByTime(RECALL_DWELL_MS - 1000);
    forgetLayoutHistory();
    vi.advanceTimersByTime(5000);
    expect(stored()).toBeNull();
    // Recording carries on with the next layout.
    stand(split("term", "notes"));
    expect(stored()).toHaveLength(1);
  });

  it("is followed by another window: its storage event empties this window's record", () => {
    stand(split("browser", "notes"));
    expect(layoutRecall.value.entries).toHaveLength(1);
    localStorage.removeItem(RECALL_KEY); // what the other window's forget did
    storageEvent(RECALL_KEY);
    expect(layoutRecall.value.entries).toEqual([]);
    expect(recallPaletteItems("browser")).toEqual([]);
  });

  it("is followed when the whole storage was cleared in another window (key null)", () => {
    stand(split("browser", "notes"));
    localStorage.clear();
    storageEvent(null);
    expect(layoutRecall.value.entries).toEqual([]);
  });

  it("is forgotten for the receipt too, with the lab off", () => {
    stand(split("browser", "notes"));
    labRecall.value = false;
    expect(keptLayouts(NOW + 20_000)).toHaveLength(1); // kept on the device, shown by the data receipt
    forgetLayoutHistory();
    expect(keptLayouts(NOW + 20_000)).toEqual([]);
    expect(stored()).toBeNull();
    labRecall.value = true;
    expect(recallRecord(NOW + 30_000).entries).toEqual([]);
  });
});

describe("the lab turned off and on again", () => {
  beforeEach(() => { labRecall.value = true; wireLayoutRecall(); });

  it("records nothing while off, keeps what was there on the device, and finds it again when turned on", () => {
    stand(split("browser", "notes"));
    labRecall.value = false;
    stand(split("term", "notes"));
    stand(split("term", "browser"));
    expect(stored()).toHaveLength(1);
    expect(recallPaletteItems("browser")).toEqual([]);
    expect(recallClueItems("browser")).toEqual([]);
    labRecall.value = true;
    expect(recallPaletteItems("notes").length).toBeGreaterThan(0);
  });

  it("a layout that was on its way to being recorded when the lab went off is not recorded", () => {
    layout.value = split("browser", "notes");
    vi.advanceTimersByTime(RECALL_DWELL_MS - 1000);
    labRecall.value = false;
    vi.advanceTimersByTime(5000);
    expect(stored()).toBeNull();
    expect(vi.getTimerCount()).toBe(0); // no timer left running with the lab off
  });

  it("rapid toggling leaves one layout recorded once", () => {
    layout.value = split("browser", "notes");
    for (let i = 0; i < 5; i++) { labRecall.value = false; labRecall.value = true; }
    vi.advanceTimersByTime(RECALL_DWELL_MS + 10);
    expect(stored()).toHaveLength(1);
  });

  it("reads nothing from another window while off, and reads it afresh when turned on", () => {
    stand(split("browser", "notes"));
    labRecall.value = false;
    const get = vi.spyOn(Storage.prototype, "getItem");
    keep(entry(split("term", "notes"), NOW - 60_000, "other")); // another window wrote this
    get.mockClear();
    storageEvent(RECALL_KEY);
    expect(get).not.toHaveBeenCalled();
    labRecall.value = true;
    expect(recallRecord(NOW + 20_000).entries.map((e) => e.id)).toContain("other");
  });

  it("a restore that was asked for before the lab went off is dropped, with a word", () => {
    stand(split("browser", "notes"));
    const id = recallRecord(NOW + 20_000).entries[0]?.id ?? "";
    layout.value = { mode: 1, items: [v("t", "term")] };
    labRecall.value = false;
    expect(restoreRecalled(id)).toBe(false);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["term"]);
    expect(toasts.value.at(-1)?.text).toMatch(/no longer in your layout history/);
  });
});

describe("bringing back a layout whose apps are gone", () => {
  beforeEach(() => { labRecall.value = true; wireLayoutRecall(); });

  it("opens what is still installed and says which app was left out", () => {
    stand(split("browser", "notes"));
    const id = recallRecord(NOW + 20_000).entries[0]?.id ?? "";
    layout.value = { mode: 1, items: [v("t", "term")] };
    apps.value = [app("browser", "Browser"), app("term", "Terminal")]; // Notes was uninstalled
    expect(restoreRecalled(id)).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["browser"]);
    expect(toasts.value.at(-1)?.text).toMatch(/One app is not installed and was left out/);
  });

  it("changes nothing and says so when none of its apps is installed", () => {
    stand(split("browser", "notes"));
    const id = recallRecord(NOW + 20_000).entries[0]?.id ?? "";
    layout.value = { mode: 1, items: [v("t", "term")] };
    apps.value = [app("term", "Terminal")];
    const before = layout.value;
    expect(restoreRecalled(id)).toBe(false);
    expect(layout.value).toBe(before);
    expect(toasts.value.at(-1)?.text).toBe("Nothing in that layout can be opened here.");
  });
});

describe("dates", () => {
  it("a layout from just before midnight is Yesterday a minute after it, and Today before", () => {
    const at = new Date(2026, 11, 8, 23, 59).getTime();
    expect(recallWhen(at, new Date(2026, 11, 8, 23, 59, 59).getTime())).toMatch(/^Today, /);
    expect(recallWhen(at, new Date(2026, 11, 9, 0, 1).getTime())).toMatch(/^Yesterday, /);
  });

  it("counts calendar days across a month and a year end", () => {
    expect(recallWhen(new Date(2026, 11, 31, 22, 0).getTime(), new Date(2027, 0, 1, 8, 0).getTime())).toMatch(/^Yesterday, /);
    expect(recallWhen(new Date(2026, 1, 28, 22, 0).getTime(), new Date(2026, 2, 1, 8, 0).getTime())).toMatch(/^Yesterday, /);
  });
});

describe("the search with nothing recorded", () => {
  it("says why when someone asks for layouts they had, and stays quiet for other words", () => {
    labRecall.value = true;
    const [row] = recallClueItems("layouts I had");
    expect(row?.title).toBe("Layouts I had…");
    expect(row?.sub).toMatch(/Nothing recorded yet/);
    expect(recallClueItems("browser")).toEqual([]);
    labRecall.value = false;
    expect(recallClueItems("layouts I had")).toEqual([]);
  });
});

describe("the floating palette reading the switch", () => {
  it("keeps the answer of the newest read when an older one arrives late", async () => {
    let first: (v: unknown) => void = () => {};
    let second: (v: unknown) => void = () => {};
    const spy = vi.spyOn(api, "coreSettings")
      .mockImplementationOnce(() => new Promise((r) => { first = r; }) as never)
      .mockImplementationOnce(() => new Promise((r) => { second = r; }) as never);
    const a = refreshRecallForFloating(NOW);
    const b = refreshRecallForFloating(NOW);
    second({ labs: { recall: false } });
    await b;
    first({ labs: { recall: true } });
    await a;
    expect(spy).toHaveBeenCalledTimes(2);
    expect(labRecall.value).toBe(false);
    expect(recallRecord(NOW).entries).toEqual([]);
  });
});
