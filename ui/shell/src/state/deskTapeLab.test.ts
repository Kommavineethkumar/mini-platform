// @vitest-environment happy-dom
// Desk Tape and its lab switch (labs.tape): off means no subscription to the desk and no storage listener; a film kept from
// before survives off and on, is held to its 30 days with the lab off too, and can be forgotten while off; private panes and
// every pane while locked leave no address in what is stored; a full disk is said once; a moment whose view is gone is skipped.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { presenting } from "./audience";
import { TAPE_DWELL_MS, TAPE_KEY, type TapeMoment } from "./deskTape";
import { __resetTapeForTests, deskTape, forgetTape, keptTapeCount, restoreMoment, tapeRecord, wireDeskTape } from "./deskTapeStore";
import { labTape } from "./labs";
import { columns, type ShellLayout, type ViewItem } from "./layout";
import { emptyHistory } from "./layoutHistory";
import { protection } from "./lock";
import { sidebarEntries } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { apps, layout, layoutHistory, toasts, winW } from "./store";

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const row = (appId: string, id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "tab", title: id, state: { active: true }, ...extra });
const split = (a: string, b: string): ShellLayout => ({ mode: 2, items: [v("p1", a), v("p2", b)] });
const stored = () => { const s = localStorage.getItem(TAPE_KEY); return s ? (JSON.parse(s).moments as TapeMoment[]) : null; };
const stand = (l?: ShellLayout) => { if (l) layout.value = l; vi.advanceTimersByTime(TAPE_DWELL_MS + 10); };
const moment = (id: string, at: number, panes: unknown[] = [{ col: 0, appId: "notes", viewId: "main", app: "Notes" }]) => ({ id, at, until: at, mode: panes.length > 1 ? 2 : 1, weights: panes.map(() => 1), workspace: "", panes });
const seed = (...m: unknown[]) => localStorage.setItem(TAPE_KEY, JSON.stringify({ moments: m }));
const storageListeners = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.filter((c) => c[0] === "storage").length;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  toasts.value = [];
  winW.value = 1400;
  apps.value = [app("browser", "Browser"), app("notes", "Notes"), app("term", "Terminal")];
  sidebarEntries.value = [row("browser", "t1", { url: "https://github.com/mini/pull/12?tab=files" })];
  layout.value = { mode: 1, items: [] };
  layoutHistory.value = emptyHistory;
  presenting.value = false;
  protection.value = null;
  labTape.value = false;
  __resetTapeForTests();
});
afterEach(() => {
  __resetTapeForTests(); labTape.value = false; presenting.value = false; protection.value = null; apps.value = []; sidebarEntries.value = [];
  vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals();
});

describe("with the lab off", () => {
  it("does not read the desk, set a timer or listen for storage; switching on starts both and off stops them", () => {
    const get = vi.spyOn(layout, "value", "get");
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    wireDeskTape();
    expect(get).not.toHaveBeenCalled();
    layout.value = split("browser", "notes");
    expect(get).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(storageListeners(add)).toBe(0);
    expect(stored()).toBeNull();
    labTape.value = true;
    expect(get).toHaveBeenCalled();
    expect(storageListeners(add)).toBe(1);
    labTape.value = false;
    expect(storageListeners(remove)).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("a film kept from before", () => {
  it("survives the lab going off and on", () => {
    labTape.value = true;
    wireDeskTape();
    stand(split("browser", "notes"));
    expect(stored()).toHaveLength(1);
    labTape.value = false;
    expect(stored()).toHaveLength(1);
    expect(tapeRecord().moments).toEqual([]);
    expect(keptTapeCount()).toBe(1);
    labTape.value = true;
    expect(tapeRecord().moments).toHaveLength(1);
  });

  it("is held to its 30 days when Mini starts, with the lab off", () => {
    seed(moment("old", NOW - 31 * DAY), moment("fresh", NOW - DAY));
    wireDeskTape();
    expect(stored()?.map((m) => m.id)).toEqual(["fresh"]);
    expect(keptTapeCount()).toBe(1);
  });

  it("is pruned when the lab is switched back on in the same session", () => {
    labTape.value = true;
    wireDeskTape();
    stand(split("browser", "notes"));
    labTape.value = false;
    vi.setSystemTime(NOW + 31 * DAY);
    labTape.value = true;
    expect(tapeRecord().moments).toEqual([]);
    expect(stored()).toBeNull();
  });

  it("can be forgotten with the lab off", () => {
    seed(moment("a", NOW - DAY));
    expect(keptTapeCount()).toBe(1);
    forgetTape();
    expect(localStorage.getItem(TAPE_KEY)).toBeNull();
    expect(keptTapeCount()).toBe(0);
    labTape.value = true;
    expect(tapeRecord().moments).toEqual([]);
  });

  it("is read afresh when the lab goes on, not from a stale copy of another window", () => {
    labTape.value = true;
    wireDeskTape();
    stand(split("browser", "notes"));
    labTape.value = false;
    localStorage.removeItem(TAPE_KEY); // another window forgot it meanwhile
    labTape.value = true;
    expect(deskTape.value.moments).toEqual([]);
  });
});

describe("what is stored", () => {
  beforeEach(() => { labTape.value = true; wireDeskTape(); });

  it("has no address for a private pane, and none for any pane while Mini is locked", () => {
    sidebarEntries.value = [row("browser", "t1", { url: "https://bank.example/accounts", private: true }), row("term", "t2", { url: "https://docs.example/guide" })];
    stand(split("browser", "term"));
    expect(JSON.stringify(stored())).not.toMatch(/bank\.example/);
    expect(JSON.stringify(stored())).toMatch(/docs\.example\/guide/);
    protection.value = { state: "locked" } as unknown as typeof protection.value;
    stand();
    const last = stored()?.at(-1);
    expect(last?.panes.every((p) => p.blank)).toBe(true);
    expect(JSON.stringify(last)).not.toMatch(/example/);
  });

  it("says once that the tape could not be kept when the disk is full, and keeps going in memory", () => {
    // A whole stand-in store: this environment's own setItem cannot be spied on once the store has been used.
    const full = { getItem: () => null, setItem: () => { throw new Error("quota"); }, removeItem: () => {}, clear: () => {} };
    vi.stubGlobal("localStorage", full);
    try {
      const said = () => toasts.value.filter((t) => /couldn't keep the desk history/.test(t.text));
      layout.value = split("browser", "notes");
      vi.advanceTimersByTime(TAPE_DWELL_MS + 10);
      expect(said()).toHaveLength(1);
      toasts.value = []; // the first one times out during the next dwell; a second would be a new toast
      stand(split("term", "notes"));
      expect(tapeRecord().moments).toHaveLength(2);
      expect(said()).toHaveLength(0);
    } finally { vi.unstubAllGlobals(); }
  });
});

describe("putting a moment back whose app or view is gone", () => {
  beforeEach(() => { labTape.value = true; });

  it("leaves out the missing view and says so", () => {
    seed(moment("m", NOW - 60_000, [{ col: 0, appId: "browser", viewId: "gone", app: "Browser" }, { col: 1, appId: "notes", viewId: "main", app: "Notes" }]));
    layout.value = { mode: 1, items: [v("t", "term")] };
    expect(restoreMoment("m")).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["notes"]);
    expect(toasts.value.at(-1)?.text).toMatch(/left out/);
  });

  it("changes nothing when none of it can be opened", () => {
    seed(moment("m", NOW - 60_000, [{ col: 0, appId: "ghost", viewId: "main", app: "Ghost" }]));
    layout.value = { mode: 1, items: [v("t", "term")] };
    expect(restoreMoment("m")).toBe(false);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["term"]);
    expect(toasts.value.at(-1)?.text).toMatch(/Nothing in that moment can be opened/);
  });
});
