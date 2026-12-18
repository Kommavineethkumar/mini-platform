// Reopen closed window, the pure part: what a pop-out window remembers (ids only), which remembered window counts as
// closed, and which ones are dropped.
import { describe, expect, it } from "vitest";
import type { Owners } from "./ownership";
import type { Tab } from "./types";
import { parseWindowRecord, pickClosedWindow, pruneWindowRecords, windowRecordOf, type WindowEntry, type WindowRecord } from "./windows";

const NOW = 1_700_000_000_000;
const DAY = 86_400_000;
const tab = (id: string, extra: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: `Title ${id}`, lastActive: NOW, ...extra }) as Tab;
const rec = (front: string, held: string[] = [front], extra: Partial<WindowRecord> = {}): WindowRecord => ({ v: 1, at: NOW - 60_000, ended: NOW - 50_000, front, held, ...extra });
const entry = (instance: string, record: WindowRecord): WindowEntry => ({ instance, record, raw: record });
const owned = (id: string, instance: string, at = NOW): Owners => ({ [id]: { instance, at } });
const ctx = (tabs: Tab[], owners: Owners = {}, self = "me") => ({ now: NOW, self, tabs, owners });

describe("windowRecordOf", () => {
  it("a_record_holds_ids_only_and_front_comes_first", () => {
    const tabs = [tab("a"), tab("b"), tab("c")];
    const r = windowRecordOf({ now: NOW, held: ["a", "b", "c"], activeId: "c", tabs });
    expect(r).toEqual({ v: 1, at: NOW, front: "c", held: ["c", "a", "b"] });
    expect(JSON.stringify(r)).not.toContain("example");
    expect(JSON.stringify(r)).not.toContain("Title");
  });
  it("falls back to the first held tab when the front one is not held here", () => {
    const tabs = [tab("a"), tab("b")];
    expect(windowRecordOf({ now: NOW, held: ["a", "b"], activeId: "z", tabs })?.front).toBe("a");
    expect(windowRecordOf({ now: NOW, held: ["a", "b"], activeId: "z", tabs })?.held).toEqual(["a", "b"]);
  });
  it("keeps at most forty tabs", () => {
    const tabs = Array.from({ length: 60 }, (_, i) => tab(`t${i}`));
    const r = windowRecordOf({ now: NOW, held: tabs.map((t) => t.id), activeId: "t50", tabs });
    expect(r?.held).toHaveLength(40);
    expect(r?.held[0]).toBe("t50");
  });
  it("private_and_agent_tabs_are_never_recorded", () => {
    const tabs = [tab("a"), tab("p", { private: true }), tab("g", { agent: true })];
    const r = windowRecordOf({ now: NOW, held: ["p", "a", "g"], activeId: "p", tabs });
    expect(r).toEqual({ v: 1, at: NOW, front: "a", held: ["a"] });
  });
  it("a_window_with_no_held_tab_writes_no_record", () => {
    expect(windowRecordOf({ now: NOW, held: [], activeId: "a", tabs: [tab("a")] })).toBeNull();
    expect(windowRecordOf({ now: NOW, held: ["p"], activeId: "p", tabs: [tab("p", { private: true })] })).toBeNull();
    expect(windowRecordOf({ now: NOW, held: ["gone"], activeId: "gone", tabs: [] })).toBeNull();
  });
  it("marks the end when asked", () => {
    expect(windowRecordOf({ now: NOW, held: ["a"], activeId: "a", tabs: [tab("a")], ended: NOW })?.ended).toBe(NOW);
  });
});

describe("parseWindowRecord", () => {
  it("a_garbage_or_future_version_record_is_ignored", () => {
    for (const bad of [null, undefined, 3, "x", [], {}, { v: 2, at: 1, front: "a", held: ["a"] }, { v: 1, at: "1", front: "a", held: ["a"] },
      { v: 1, at: 1, front: 4, held: ["a"] }, { v: 1, at: 1, front: "a", held: "a" }, { v: 1, at: 1, front: "a", held: [] }]) {
      expect(parseWindowRecord(bad)).toBeNull();
    }
  });
  it("reads a good record and drops stray fields and non-text ids", () => {
    expect(parseWindowRecord({ v: 1, at: 5, ended: 6, front: "a", held: ["a", 7, "b"], url: "https://x/" })).toEqual({ v: 1, at: 5, ended: 6, front: "a", held: ["a", "b"] });
  });
});

describe("pickClosedWindow", () => {
  const tabs = [tab("a"), tab("b"), tab("c")];
  it("pick_returns_the_newest_closed_window_and_skips_this_view_and_live_ones", () => {
    const entries = [
      entry("old", rec("a", ["a"], { ended: NOW - 5000, at: NOW - 6000 })),
      entry("new", rec("b", ["b"], { ended: NOW - 1000, at: NOW - 2000 })),
      entry("me", rec("c", ["c"], { ended: NOW - 100, at: NOW - 200 })),
      entry("live", rec("c", ["c"], { ended: undefined, at: NOW - 1000 })),
    ];
    const r = pickClosedWindow(entries, ctx(tabs));
    expect(r.found && r.instance).toBe("new");
    expect(r.found && r.tabId).toBe("b");
  });
  it("counts a window whose record went stale as closed", () => {
    const r = pickClosedWindow([entry("w", rec("a", ["a"], { ended: undefined, at: NOW - 16_000 }))], ctx(tabs));
    expect(r.found).toBe(true);
    expect(pickClosedWindow([entry("w", rec("a", ["a"], { ended: undefined, at: NOW - 10_000 }))], ctx(tabs)).found).toBe(false);
  });
  it("offers nothing after a day", () => {
    const r = pickClosedWindow([entry("w", rec("a", ["a"], { ended: NOW - DAY - 1, at: NOW - DAY - 5 }))], ctx(tabs));
    expect(r).toMatchObject({ found: false, reason: "none" });
  });
  it("pick_falls_back_to_the_next_held_tab_when_the_front_is_gone", () => {
    const r = pickClosedWindow([entry("w", rec("gone", ["gone", "b", "c"]))], ctx(tabs));
    expect(r).toMatchObject({ found: true, tabId: "b", count: 2 });
  });
  it("pick_skips_tabs_with_a_live_owner_and_says_why_when_none_are_left", () => {
    const entries = [entry("w", rec("a", ["a", "b"]))];
    const some = pickClosedWindow(entries, ctx(tabs, owned("a", "other")));
    expect(some).toMatchObject({ found: true, tabId: "b" });
    const none = pickClosedWindow(entries, ctx(tabs, { ...owned("a", "other"), ...owned("b", "other") }));
    expect(none).toMatchObject({ found: false, reason: "elsewhere" });
  });
  it("a_garbage_record_alone_says_there_is_nothing_to_reopen", () => {
    const garbage = (instance: string, raw: unknown): WindowEntry => ({ instance, record: parseWindowRecord(raw), raw });
    const entries = [garbage("g1", "nonsense"), garbage("g2", { v: 2, at: NOW, front: "a", held: ["a"] }), garbage("g3", { v: 1, at: "x", front: "a", held: ["a"] }), garbage("g4", null)];
    expect(pickClosedWindow(entries, ctx(tabs))).toEqual({ found: false, reason: "none", drop: [] });
  });
  it("a_garbage_record_beside_a_valid_one_does_not_change_the_message", () => {
    const garbage: WindowEntry = { instance: "g", record: parseWindowRecord({ v: 9 }), raw: { v: 9 } };
    const valid = [entry("w", rec("a", ["a", "b"]))];
    const elsewhere = { ...owned("a", "other"), ...owned("b", "other") };
    expect(pickClosedWindow([garbage, ...valid], ctx(tabs, elsewhere))).toMatchObject({ found: false, reason: "elsewhere", drop: ["w"] });
    expect(pickClosedWindow([garbage, ...valid], ctx(tabs))).toMatchObject({ found: true, tabId: "a" });
    expect(pickClosedWindow([garbage, ...valid], ctx([]))).toMatchObject({ found: false, reason: "none" });
  });
  it("takes a tab the closed window itself held a moment ago, and ignores an owner that stopped refreshing", () => {
    expect(pickClosedWindow([entry("w", rec("a"))], ctx(tabs, owned("a", "w"))).found).toBe(true);
    expect(pickClosedWindow([entry("w", rec("a"))], ctx(tabs, owned("a", "other", NOW - 9000))).found).toBe(true);
  });
  it("never takes a private or agent tab, even from a record that names one", () => {
    const t = [tab("p", { private: true }), tab("g", { agent: true }), tab("a")];
    expect(pickClosedWindow([entry("w", rec("p", ["p", "g", "a"]))], ctx(t))).toMatchObject({ found: true, tabId: "a" });
    expect(pickClosedWindow([entry("w", rec("p", ["p", "g"]))], ctx(t))).toMatchObject({ found: false, reason: "none" });
  });
  it("falls to the next newest and lists the records with nothing left to take", () => {
    const entries = [entry("newest", rec("gone", ["gone"], { ended: NOW - 1000 })), entry("older", rec("a", ["a"], { ended: NOW - 9000, at: NOW - 9500 }))];
    const r = pickClosedWindow(entries, ctx(tabs));
    expect(r).toMatchObject({ found: true, instance: "older", drop: ["newest"] });
  });
  it("skips the windows it is told to", () => {
    const entries = [entry("x", rec("a")), entry("y", rec("b", ["b"], { ended: NOW - 9000, at: NOW - 9500 }))];
    expect(pickClosedWindow(entries, { ...ctx(tabs), skip: new Set(["x"]) })).toMatchObject({ found: true, instance: "y" });
  });
  it("offers nothing with no records", () => {
    expect(pickClosedWindow([], ctx(tabs))).toEqual({ found: false, reason: "none", drop: [] });
  });
});

describe("pruneWindowRecords", () => {
  const tabs = [tab("a"), tab("b")];
  it("records_older_than_a_day_or_beyond_five_are_pruned", () => {
    const entries: WindowEntry[] = [
      entry("stale", rec("a", ["a"], { ended: NOW - DAY - 1, at: NOW - DAY - 5 })),
      ...Array.from({ length: 7 }, (_, i) => entry(`w${i}`, rec("a", ["a"], { ended: NOW - 1000 * (i + 1), at: NOW - 1000 * (i + 1) - 500 }))),
    ];
    const gone = pruneWindowRecords(entries, ctx(tabs));
    expect(gone).toContain("stale");
    expect(gone).toContain("w5");
    expect(gone).toContain("w6");
    expect(gone).not.toContain("w0");
    expect(gone).not.toContain("w4");
  });
  it("drops closed windows with nothing left to take, and keeps live ones and this view's own", () => {
    const entries = [
      entry("empty", rec("gone", ["gone"])),
      entry("live", rec("a", ["a"], { ended: undefined, at: NOW - 1000 })),
      entry("me", rec("gone", ["gone"], { ended: undefined, at: NOW - 100 })),
      entry("fine", rec("b")),
    ];
    expect(pruneWindowRecords(entries, ctx(tabs, owned("a", "live")))).toEqual(["empty"]);
  });
});
