// @vitest-environment happy-dom
// Fork the moment, desk scope (state/forkMoment.ts): the name, how each pane of a tape moment comes back, the notes on the
// panes that could not be put back as they were, and parsing a stored fork.
import { describe, expect, it } from "vitest";
import type { TapeMoment } from "./deskTape";
import { forkName, forkNotes, forkPlan, forkSummary, forkWhen, paneNote, parseFork, type ForkEnv, type ForkInfo } from "./forkMoment";
import { MAX_NAME } from "./savedLayouts";
import { parseRoom } from "./rooms";

/** The value, or a failed test when it is missing (in place of a non-null assertion). */
const must = <T>(x: T | null | undefined): T => { if (x === null || x === undefined) throw new Error("missing"); return x; };

const at = (h: number, m = 0, d = 9) => new Date(2026, 11, d, h, m).getTime();
const NOW = at(15);
const env = (o: Partial<ForkEnv> = {}): ForkEnv => ({
  available: (a) => a !== "gone", opensAddress: (a) => a === "browser", now: NOW, locale: "en-US", ...o,
});
const moment = (o: Partial<TapeMoment> = {}): TapeMoment => ({
  id: "m1", at: at(14, 20), until: at(14, 40), workspace: "", room: "Research", mode: 3, weights: [1.2, 0.9, 0.9], sig: "s",
  panes: [
    { col: 0, appId: "browser", viewId: "main", app: "Browser", address: "https://github.com/mini/pull/12", params: { tabId: "t9" } },
    { col: 1, appId: "notes", viewId: "main", app: "Notes", params: { doc: "plan", replay: true, autorun: true } },
    { col: 2, appId: "", viewId: "", app: "", blank: true },
  ],
  dock: { appId: "gone", viewId: "main", app: "Sketch", size: 220, span: "first" },
  ...o,
});

describe("the fork's name", () => {
  it("says the room and the time the moment was", () => {
    expect(forkWhen(at(14, 20), NOW, "en-US")).toBe("2:20 PM");
    expect(forkWhen(at(22, 5, 8), NOW, "en-US")).toBe("10:05 PM yesterday");
    expect(forkName("Research", at(14, 20), NOW, "en-US")).toBe("Copy of Research at 2:20 PM");
    expect(forkName(undefined, at(14, 20), NOW, "en-US")).toBe("Copy of the desk at 2:20 PM");
  });
  it("shortens a long room name, never the time, to fit a room's name", () => {
    const n = forkName("A very long room name that goes on and on about the quarterly planning work", at(14, 20), NOW, "en-US");
    expect(n.length).toBeLessThanOrEqual(MAX_NAME);
    expect(n.endsWith(" at 2:20 PM")).toBe(true);
    expect(n).toContain("…");
  });
});

describe("a name that is taken", () => {
  it("is numbered, whatever the letter case, and a long one keeps its time and number", () => {
    const again = (taken: string[], room = "Research") => forkName(room, at(14, 20), NOW, "en-US", taken);
    expect(again([])).toBe("Copy of Research at 2:20 PM");
    expect(again(["copy of research at 2:20 PM"])).toBe("Copy of Research at 2:20 PM (2)");
    expect(again(["Copy of Research at 2:20 PM", "Copy of Research at 2:20 PM (2)"])).toBe("Copy of Research at 2:20 PM (3)");
    const long = "A very long room name that goes on and on about the quarterly planning work";
    const second = again([again([], long)], long);
    expect(second).toMatch(/… at 2:20 PM \(2\)$/);
    expect(second.length).toBeLessThanOrEqual(60);
  });
});

describe("forkPlan", () => {
  it("records a pane a narrow window has no room for as empty, so the count and the note are true", () => {
    const m = moment({ dock: undefined, panes: [
      { col: 0, appId: "browser", viewId: "main", app: "Browser", address: "https://github.com/mini/pull/12" },
      { col: 1, appId: "notes", viewId: "main", app: "Notes" },
      { col: 2, appId: "term", viewId: "main", app: "Terminal" },
    ] });
    const p = must(forkPlan(m, env({ maxCols: 2 }), { id: "rm_abcdefgh" }));
    expect(p.layout.panes?.map((x) => x.col)).toEqual([0, 1]);
    expect(p.panes.map((x) => x.how)).toEqual(["page", "now", "empty"]);
    expect(p.panes[2]?.note).toBe("This window has no room for Terminal's pane, so it is left out.");
    const info: ForkInfo = { at: m.at, madeAt: NOW, fromName: "Research", panes: p.panes };
    expect(forkSummary(info)).toBe("1 of 3 panes put back as it was, pages at their address. 1 opens as it is now. 1 left empty.");
  });
  it("lays the room out as the moment was and says how each pane came back", () => {
    const p = must(forkPlan(moment(), env(), { id: "rm_abcdefgh" }));
    expect(p.name).toBe("Copy of Research at 2:20 PM");
    expect(p.layout).toMatchObject({ id: "rm_abcdefgh", kind: "bundle", mode: 3, weights: [1.2, 0.9, 0.9] });
    // The page reopens at its address in a view of its own (`fresh`), never through the tab it had (that tab may be open
    // elsewhere now); the document opens with its own params, minus anything that would start something.
    expect(p.layout.panes).toEqual([
      { col: 0, appId: "browser", viewId: "main", params: { url: "https://github.com/mini/pull/12", fresh: true }, size: 1.2 },
      { col: 1, appId: "notes", viewId: "main", params: { doc: "plan" }, size: 0.9 },
    ]);
    // The private pane stays empty and the missing app's dock is left out.
    expect(p.layout.dock).toBeUndefined();
    expect(p.panes.map((x) => [x.key, x.how])).toEqual([["c0", "page"], ["c1", "now"], ["c2", "empty"], ["dock", "empty"]]);
    expect(must(p.panes[0]).note).toBeUndefined();
    expect(must(p.panes[1]).note).toBe("Notes opens as it is now, its current saved version, not as it was at 2:20 PM.");
    expect(must(p.panes[2]).note).toContain("Private then");
    expect(must(p.panes[2]).appId).toBe("");
    expect(must(p.panes[3]).note).toBe("Sketch is not installed here, so this pane is empty.");
  });

  it("gives a page a view of its own: no tab or view of the desk now is named, other params stay", () => {
    const m = moment({ mode: 1, weights: [1], dock: undefined, panes: [{ col: 0, appId: "browser", viewId: "main", app: "Browser", address: "https://github.com/mini/pull/12",
      params: { tabId: "t9", adoptFrom: "main", moveTab: true, routedTo: "pop_win_2", routedFallback: true, instance: "x", popElement: "#a", seam: true, profile: "work", url: "https://old.example/" } }] });
    expect(must(forkPlan(m, env(), { id: "rm_abcdefgh" })).layout.panes).toEqual([
      { col: 0, appId: "browser", viewId: "main", params: { profile: "work", url: "https://github.com/mini/pull/12", fresh: true }, size: 1 },
    ]);
  });

  it("never carries anything from a private pane, even params that say private", () => {
    const m = moment({ panes: [{ col: 0, appId: "browser", viewId: "main", app: "Browser", address: "https://bank.example/acct", params: { private: true } }], mode: 1, weights: [1], dock: undefined });
    expect(forkPlan(m, env(), { id: "rm_abcdefgh" })).toBeNull();
  });

  it("opens a page in an app that cannot take an address as it is now, and says the address it had", () => {
    const m = moment({ mode: 1, weights: [1], dock: undefined, panes: [{ col: 0, appId: "reader", viewId: "main", app: "Reader", address: "https://example.com/post" }] });
    const p = must(forkPlan(m, env(), { id: "rm_abcdefgh" }));
    expect(must(must(p.layout.panes)[0]).params).toBeUndefined();
    expect(p.panes[0]).toMatchObject({ how: "now", note: "Reader opens as it is now, not at example.com/post as it was at 2:20 PM." });
  });

  it("opens a core page as it was, with no note", () => {
    const m = moment({ mode: 1, weights: [1], dock: undefined, panes: [{ col: 0, appId: "core", viewId: "settings", app: "Settings", params: { page: "labs" } }] });
    const p = must(forkPlan(m, env(), { id: "rm_abcdefgh" }));
    expect(p.panes[0]).toEqual({ key: "c0", appId: "core", how: "same" });
    expect(must(must(p.layout.panes)[0]).params).toEqual({ page: "labs" });
  });

  it("is null when nothing of the moment can open here", () => {
    const m = moment({ mode: 1, weights: [1], dock: undefined, panes: [{ col: 0, appId: "gone", viewId: "main", app: "Sketch" }] });
    expect(forkPlan(m, env(), { id: "rm_abcdefgh" })).toBeNull();
  });
});

describe("notes and the summary", () => {
  const f: ForkInfo = { at: at(14, 20), madeAt: NOW, fromName: "Write", panes: must(forkPlan(moment(), env(), { id: "rm_abcdefgh" })).panes };
  it("lists the panes that could not be put back as they were", () => {
    expect(forkNotes(f).map((p) => p.key)).toEqual(["c1", "c2", "dock"]);
    expect(forkSummary(f)).toBe("1 of 4 panes put back as it was, pages at their address. 1 opens as it is now. 2 left empty.");
  });
  it("gives a pane its note only where it still shows that app, and an empty column only its empty note", () => {
    expect(paneNote(f, "c1", "notes")?.how).toBe("now");
    expect(paneNote(f, "c1", "browser")).toBeNull();
    expect(paneNote(f, "c0", "browser")).toBeNull();
    expect(paneNote(f, "c2", null)?.how).toBe("empty");
    expect(paneNote(f, "c1", null)).toBeNull();
    expect(paneNote({ ...f, kept: true }, "c1", "notes")).toBeNull();
    expect(paneNote(undefined, "c1", "notes")).toBeNull();
  });
});

describe("parseFork", () => {
  it("keeps a stored fork with its room and drops what is malformed", () => {
    const f = parseFork({ at: 1, madeAt: 2, from: "rm_abcd1234", fromName: "  Write ", kept: true, panes: [{ key: "c0", appId: "browser", how: "page" }, { key: "side", how: "page" }, { key: "c1", how: "bogus" }, { key: "c2", how: "empty", note: "Left empty." }] });
    expect(f).toEqual({ at: 1, madeAt: 2, from: "rm_abcd1234", fromName: "Write", kept: true, panes: [{ key: "c0", appId: "browser", how: "page" }, { key: "c2", appId: "", how: "empty", note: "Left empty." }] });
    expect(parseFork({ at: "x", madeAt: 2 })).toBeUndefined();
    expect(parseFork(null)).toBeUndefined();
    expect(parseFork({ at: 1, madeAt: 2, from: "../etc", panes: [] })).toEqual({ at: 1, madeAt: 2, fromName: "the desk", panes: [] });
  });
  it("is read back with the room it belongs to", () => {
    const layout = { id: "rm_abcdefgh", name: "Copy of Research at 2:20 PM", kind: "bundle", pinned: false, mode: 1, weights: [1], panes: [{ col: 0, appId: "notes", viewId: "main" }], createdAt: 1, updatedAt: 1 };
    const r = parseRoom({ id: "rm_abcdefgh", name: layout.name, layout, tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: 1, visits: [1], createdAt: 1, updatedAt: 1, fork: { at: 1, madeAt: 2, fromName: "Write", panes: [] } });
    expect(r?.fork).toEqual({ at: 1, madeAt: 2, fromName: "Write", panes: [] });
    expect(parseRoom({ ...r, fork: "nope" })?.fork).toBeUndefined();
  });
});
