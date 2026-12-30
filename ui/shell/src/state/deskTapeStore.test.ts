// @vitest-environment happy-dom
// Desk Tape, the shell's side (state/deskTapeStore.ts and frame/tapeCommands.ts): nothing is recorded with the lab off; with
// it on a desk that stands is a moment with each pane's address, a title change is not a new moment, a private row and
// Presenting leave blanks, Forget this hour clears, and putting a moment back goes through the saved-layout path with one
// undo step. The palette lists the commands only while the lab is on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { presenting } from "./audience";
import { TAPE_DWELL_MS, TAPE_KEY, type TapeMoment } from "./deskTape";
import { __resetTapeForTests, deskTape, forgetTapeSpan, openTape, foldTape, restoreMoment, rewindOpen, tapeRecord, wireDeskTape } from "./deskTapeStore";
import { labTape } from "./labs";
import { columns, type ShellLayout, type ViewItem } from "./layout";
import { emptyHistory } from "./layoutHistory";
import { sidebarEntries, sidebarLayout } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { apps, canUndoLayoutChange, layout, layoutHistory, toasts, undoLayout, winW } from "./store";
import { PALETTE_COMMANDS, runCommand } from "../frame/commands";
import { must } from "../testSupport";

const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const row = (appId: string, id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "tab", title: id, state: { active: true }, ...extra });
const split = (a: string, b: string, ids = ["p1", "p2"]): ShellLayout => ({ mode: 2, items: [v(must(ids[0]), a), v(must(ids[1]), b)] });
const stored = () => { const s = localStorage.getItem(TAPE_KEY); return s ? (JSON.parse(s).moments as TapeMoment[]) : null; };
const stand = (l?: ShellLayout) => { if (l) layout.value = l; vi.advanceTimersByTime(TAPE_DWELL_MS + 10); };
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const tapeCmds = () => PALETTE_COMMANDS.filter((c) => c.name.startsWith("tape.") && c.available()).map((c) => c.title);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  toasts.value = [];
  winW.value = 1400;
  apps.value = [app("browser", "Browser"), app("notes", "Notes"), app("term", "Terminal")];
  sidebarEntries.value = [row("browser", "t1", { url: "https://github.com/mini/pull/12?tab=files", title: "Fix the dock" })];
  layout.value = { mode: 1, items: [] };
  layoutHistory.value = emptyHistory;
  presenting.value = false;
  labTape.value = false;
  __resetTapeForTests();
});
afterEach(() => { __resetTapeForTests(); labTape.value = false; presenting.value = false; apps.value = []; sidebarEntries.value = []; vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("with the lab off", () => {
  it("records nothing, reads nothing and lists no commands", () => {
    localStorage.setItem(TAPE_KEY, JSON.stringify({ moments: [{ id: "old", at: NOW - 1000, until: NOW - 1000, mode: 1, weights: [1], workspace: "", panes: [{ col: 0, appId: "notes", viewId: "main", app: "Notes" }] }] }));
    const before = localStorage.getItem(TAPE_KEY);
    wireDeskTape();
    stand(split("browser", "notes"));
    expect(localStorage.getItem(TAPE_KEY)).toBe(before);
    expect(tapeRecord().moments).toEqual([]);
    expect(tapeCmds()).toEqual([]);
    runCommand("tape.rewind");
    expect(rewindOpen.value).toBe(false);
  });
});

describe("with the lab on", () => {
  beforeEach(() => { labTape.value = true; wireDeskTape(); });

  it("notes a desk once it has stood, with each pane's address cut to its path", () => {
    layout.value = split("browser", "notes");
    vi.advanceTimersByTime(TAPE_DWELL_MS - 1000);
    expect(stored()).toBeNull();
    vi.advanceTimersByTime(2000);
    const m = must(stored());
    expect(m).toHaveLength(1);
    expect(must(m[0]).panes.map((p) => [p.appId, p.address])).toEqual([["browser", "https://github.com/mini/pull/12"], ["notes", undefined]]);
    expect(JSON.stringify(m)).not.toMatch(/Fix the dock|tab=files/);
  });

  it("does not take a title change for a new moment, but does an address change", () => {
    stand(split("browser", "notes"));
    sidebarEntries.value = [row("browser", "t1", { url: "https://github.com/mini/pull/12", title: "Fix the dock (2 new)" })];
    stand();
    expect(stored()).toHaveLength(1);
    sidebarEntries.value = [row("browser", "t1", { url: "https://github.com/mini/issues" })];
    stand();
    expect(must(stored()).map((m) => must(m.panes[0]).address)).toEqual(["https://github.com/mini/pull/12", "https://github.com/mini/issues"]);
  });

  it("leaves a blank for a private row, and every pane blank while Presenting", () => {
    sidebarEntries.value = [row("browser", "t1", { url: "https://bank.example/", private: true })];
    stand(split("browser", "notes"));
    expect(must(must(stored())[0]).panes[0]).toMatchObject({ blank: true, appId: "" });
    presenting.value = true;
    stand();
    const last = must(must(stored()).at(-1));
    expect(last.panes.every((p) => p.blank)).toBe(true);
    expect(JSON.stringify(stored())).not.toMatch(/bank\.example/);
  });

  it("keeps the pane of an app whose rows are all private, by its name and without an address or a title", () => {
    apps.value = [app("browser", "Browser"), { ...(app("notes", "Notes") as object), manifest: { name: "Notes", capabilities: [{ id: "shell.sidebar", privacy: "private" }], views: [{ id: "main", title: "Notes", slots: ["pane"] }] } } as never];
    sidebarEntries.value = [...sidebarEntries.value, row("notes", "n1", { title: "Salary talk", url: "https://notes.example/n1" })];
    stand(split("browser", "notes"));
    expect(must(must(stored())[0]).panes[1]).toEqual({ col: 1, appId: "notes", viewId: "main", app: "Notes" });
    expect(JSON.stringify(stored())).not.toMatch(/Salary|notes\.example/);
    sidebarEntries.value = [row("notes", "n1", { private: true })];
    stand(split("notes", "browser", ["p3", "p4"]));
    expect(must(must(stored()).at(-1)).panes[0]).toMatchObject({ blank: true, appId: "" });
  });

  it("forgets the last hour", () => {
    stand(split("browser", "notes"));
    stand(split("term", "notes"));
    expect(stored()).toHaveLength(2);
    expect(forgetTapeSpan("hour")).toBe(2);
    expect(stored()).toBeNull();
    expect(deskTape.value.moments).toEqual([]);
    stand(); // the desk on screen was part of that hour: not noted again until it changes
    expect(stored()).toBeNull();
    stand(split("notes", "term"));
    expect(stored()).toHaveLength(1);
    layout.value = split("browser", "term"); // still within its dwell when the hour is forgotten
    forgetTapeSpan("hour");
    stand();
    expect(stored()).toBeNull();
  });

  it("puts the desk back through the saved-layout path, with one undo step", () => {
    stand(split("browser", "notes"));
    const first = must(tapeRecord().moments[0]);
    stand({ mode: 1, items: [v("t", "term")] });
    expect(restoreMoment(first.id)).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["browser", "notes"]);
    expect(must(toasts.value.at(-1)).text).toMatch(/Put the desk back like today/);
    expect(toasts.value.at(-1)?.action).toBe("Undo last layout change");
    expect(canUndoLayoutChange.value).toBe(true);
    expect(undoLayout()).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["term"]);
    expect(restoreMoment("gone")).toBe(false);
  });

  it("lists its commands, opens Rewind the desk, and unfolds and folds Tape", () => {
    expect(tapeCmds()).toEqual(["Rewind the desk", "Desk history", "Delete the last hour of the desk history", "Delete today's desk history"]);
    expect(runCommand("tape.rewind")).toBe(true);
    expect(rewindOpen.value).toBe(true);
    sidebarLayout.value = "rooms";
    openTape();
    expect(sidebarLayout.value).toBe("tape");
    foldTape();
    expect(sidebarLayout.value).toBe("rooms");
    labTape.value = false;
    expect(rewindOpen.value).toBe(false);
  });
});
