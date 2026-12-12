// @vitest-environment happy-dom
// Half-remembered, the shell's side (state/layoutRecallStore.ts and frame/recallCommands.ts): nothing is recorded with
// the lab off; with it on a layout that stands is recorded once, de-duplicated, expired after 90 days, found by search,
// and "Bring back this layout" goes through the saved-layout restore path, so one Undo returns to what was on screen.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { columns, type ShellLayout, type ViewItem } from "./layout";
import { emptyHistory } from "./layoutHistory";
import { NOT_IT_KEY, RECALL_DWELL_MS, RECALL_KEY, emptyRecall, noteRecall, captureRecall } from "./layoutRecall";
import { __resetRecallForTests, forgetLayoutHistory, layoutRecall, noteNotIt, notItMarks, recallRecord, restoreRecalled, wireLayoutRecall } from "./layoutRecallStore";
import { labRecall } from "./labs";
import { apps, canUndoLayoutChange, focusedId, layout, layoutHistory, toasts, undoLayout, winW } from "./store";
import { RECALL_CLUE, RECALL_PREFIX, isRecallRow, recallClueItems, recallPaletteItems, runRecallCommand } from "../frame/recallCommands";
import { runCommand } from "../frame/commands";

const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const split = (a: string, b: string, ids = ["p1", "p2"]): ShellLayout => ({ mode: 2, items: [v(ids[0]!, a), v(ids[1]!, b)] });
const stored = () => { const s = localStorage.getItem(RECALL_KEY); return s ? JSON.parse(s).entries as { panes: { appId: string }[] }[] : null; };
const stand = (l: ShellLayout) => { layout.value = l; vi.advanceTimersByTime(RECALL_DWELL_MS + 10); };
// Wednesday 9 December 2026, 15:00 local time.
const NOW = new Date(2026, 11, 9, 15, 0).getTime();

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
afterEach(() => { __resetRecallForTests(); labRecall.value = false; apps.value = []; vi.useRealTimers(); });

describe("with the lab off", () => {
  it("records nothing, reads nothing and offers no rows; undo works as before", () => {
    localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(emptyRecall, captureRecall(split("browser", "notes"), { maxCols: 3, now: NOW - 1000, where: { workspace: "" }, name: (i) => i.appId, id: "old" })!, NOW - 1000)));
    const before = localStorage.getItem(RECALL_KEY);
    wireLayoutRecall();
    stand(split("browser", "notes"));
    stand(split("term", "notes"));
    expect(localStorage.getItem(RECALL_KEY)).toBe(before);
    expect(layoutRecall.value).toBe(emptyRecall);
    expect(recallRecord().entries).toEqual([]);
    expect(recallPaletteItems("browser")).toEqual([]);
    expect(runRecallCommand(`${RECALL_PREFIX}old`)).toBe(false);
    // The 20-step undo is the same as without the lab.
    layout.value = split("browser", "notes");
    focusedId.value = "p1";
    runCommand("arrange.solo");
    expect(canUndoLayoutChange.value).toBe(true);
    expect(undoLayout()).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["browser", "notes"]);
  });
});

describe("with the lab on", () => {
  beforeEach(() => { labRecall.value = true; wireLayoutRecall(); });

  it("records a layout once it has stood for the dwell time, not one that only passed by", () => {
    layout.value = split("browser", "notes");
    vi.advanceTimersByTime(RECALL_DWELL_MS - 1000);
    layout.value = split("term", "notes"); // the first one left before the dwell time
    expect(stored()).toBeNull();
    vi.advanceTimersByTime(RECALL_DWELL_MS);
    expect(stored()!.map((e) => e.panes.map((p) => p.appId))).toEqual([["term", "notes"]]);
  });

  it("does not record near-identical consecutive layouts twice, and records a different one", () => {
    stand(split("browser", "notes"));
    stand({ mode: 2, items: [v("x", "browser", "pane", { size: 1.01 }), v("y", "notes", "pane", { size: 0.99 })] }); // same apps, a nudge
    expect(stored()).toHaveLength(1);
    stand(split("notes", "browser"));
    expect(stored()).toHaveLength(2);
    stand({ mode: 1, items: [] }); // an empty screen is not a layout
    expect(stored()).toHaveLength(2);
  });

  it("drops what is older than 90 days when it loads", () => {
    const old = captureRecall(split("term", "notes"), { maxCols: 3, now: NOW - 91 * 86_400_000, where: { workspace: "" }, name: (i) => i.appId, id: "old" })!;
    const recent = captureRecall(split("browser", "notes"), { maxCols: 3, now: NOW - 86_400_000, where: { workspace: "" }, name: (i) => i.appId, id: "new" })!;
    localStorage.setItem(RECALL_KEY, JSON.stringify({ entries: [old, recent] }));
    __resetRecallForTests();
    labRecall.value = true;
    expect(recallRecord().entries.map((e) => e.id)).toEqual(["new"]);
    expect(stored()).toHaveLength(1);
  });

  it("is found in the palette by app name and by a time word", () => {
    vi.setSystemTime(new Date(2026, 11, 8, 9, 30)); // yesterday morning
    stand(split("term", "notes"));
    vi.setSystemTime(NOW);
    stand(split("browser", "notes"));
    const byApp = recallPaletteItems("browser");
    expect(byApp).toHaveLength(1);
    expect(byApp[0]).toMatchObject({ kind: "view", title: "Bring back this layout: Browser, Notes" });
    expect(byApp[0]!.sub).toMatch(/^Layouts I had · Browser, Today /);
    const byTime = recallPaletteItems("yesterday");
    expect(byTime.map((i) => i.title)).toEqual(["Bring back this layout: Terminal, Notes"]);
    expect(byTime[0]!.keywords).toContain("yesterday");
    expect(recallPaletteItems("notes morning").map((i) => i.title)).toEqual(["Bring back this layout: Terminal, Notes"]);
    expect(recallPaletteItems("")).toEqual([]);
  });

  it("brings a layout back through the restore path, reopening closed views, and one Undo returns", () => {
    stand({ mode: 2, items: [v("p1", "browser", "pane", { params: { url: "https://a.test", title: "A" } }), v("p2", "notes")] });
    // Later the person closed both and has the Terminal alone.
    layout.value = { mode: 1, items: [v("t", "term")] };
    layoutHistory.value = emptyHistory;
    const item = recallPaletteItems("browser")[0]!;
    expect(runCommand((item.data as { command: string }).command)).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["browser", "notes"]);
    expect(columns(layout.value)[0]!.params).toEqual({ url: "https://a.test" });
    expect(layout.value.mode).toBe(2);
    expect(toasts.value.at(-1)?.text).toMatch(/^Brought back Browser, Notes from today/);
    // replaceLayout recorded an undo step first: Undo puts the Terminal back.
    expect(canUndoLayoutChange.value).toBe(true);
    expect(undoLayout()).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["term"]);
    expect(restoreRecalled("gone")).toBe(false);
  });

  it("forgets everything on this device", () => {
    stand(split("browser", "notes"));
    expect(stored()).toHaveLength(1);
    forgetLayoutHistory();
    expect(localStorage.getItem(RECALL_KEY)).toBeNull();
    expect(recallPaletteItems("browser")).toEqual([]);
  });

  it("stops recording when the lab is switched off", () => {
    stand(split("browser", "notes"));
    labRecall.value = false;
    stand(split("term", "notes"));
    expect(stored()).toHaveLength(1);
  });

  it("remembers Not it on this device, ranks that layout lower in the rows, and forgets it with the history", () => {
    vi.setSystemTime(new Date(2026, 11, 9, 9, 0));
    stand(split("browser", "notes"));
    vi.setSystemTime(NOW);
    stand(split("browser", "term"));
    expect(recallPaletteItems("browser").map((i) => i.title)).toEqual(["Bring back this layout: Browser, Terminal", "Bring back this layout: Browser, Notes"]);
    const sig = recallRecord().entries.at(-1)!.sig;
    noteNotIt(sig);
    expect(JSON.parse(localStorage.getItem(NOT_IT_KEY)!)[sig]).toMatchObject({ n: 1 });
    expect(recallPaletteItems("browser").map((i) => i.title)).toEqual(["Bring back this layout: Browser, Notes", "Bring back this layout: Browser, Terminal"]);
    // Read back after a restart.
    __resetRecallForTests();
    labRecall.value = true;
    expect(notItMarks()[sig]).toMatchObject({ n: 1 });
    forgetLayoutHistory();
    expect(localStorage.getItem(NOT_IT_KEY)).toBeNull();
    expect(notItMarks()).toEqual({});
  });

  it("offers the Layouts I had… row beside the results, only with something recorded", () => {
    expect(recallClueItems("browser")).toEqual([]);
    stand(split("browser", "notes"));
    const [row] = recallClueItems("browser");
    expect(row).toMatchObject({ id: `command:${RECALL_CLUE}`, title: "Layouts I had…" });
    expect(row!.keywords).toContain("browser");
    expect(isRecallRow(row)).toBe(true);
    expect(isRecallRow(recallPaletteItems("browser")[0])).toBe(true);
    expect(isRecallRow({ id: "command:openApps" })).toBe(false);
    expect(recallClueItems("")).toEqual([]);
  });
});

describe("Not it with the lab off", () => {
  it("reads and writes nothing", () => {
    noteNotIt("x");
    expect(localStorage.getItem(NOT_IT_KEY)).toBeNull();
    localStorage.setItem(NOT_IT_KEY, JSON.stringify({ x: { n: 1, at: 1 } }));
    expect(notItMarks()).toEqual({});
    expect(recallClueItems("browser")).toEqual([]);
  });
});
