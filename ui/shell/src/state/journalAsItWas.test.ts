// @vitest-environment happy-dom
// Journal › Reopen as it was (state/journalStore.ts): the plain line changes nothing; the reopen, only on its own call, puts
// the desk back as it stood in one undo step, through Desk Tape's restore path; a room that still keeps the arrangement is
// entered, one that changed is never rewritten; the Tape's moment is used when Tape is on, and its private panes stay empty;
// a gap (a private window) is never reopened.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TAPE_KEY } from "./deskTape";
import { __resetTapeForTests } from "./deskTapeStore";
import type { JournalEntry, JournalPane } from "./journal";
import { asItWasFor, __resetJournalForTests, journal, reopenAsItWas } from "./journalStore";
import { labTape } from "./labs";
import { columns, type ViewItem } from "./layout";
import { emptyHistory } from "./layoutHistory";
import { __resetRoomsForTests, currentRoomId, leaveRoom, roomsState, saveAsRoom } from "./roomsStore";
import { BROWSER_APP } from "./savedLayouts";
import { apps, canUndoLayoutChange, focusedId, layout, layoutHistory, toasts, undoLayout, winW } from "./store";

const v = (id: string, appId: string, extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...extra });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const pane = (app: string, appName: string, address?: string): JournalPane => ({ app, view: "main", appName, title: "", ...(address ? { address } : {}) });
const AT = new Date(2026, 11, 9, 9, 22).getTime();
const flush = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const cols = () => columns(layout.value).map((i) => i.appId);
const must = <T>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };

function put(e: Partial<JournalEntry> & { panes: JournalPane[] }) {
  const entry: JournalEntry = {
    id: "j1", at: AT, until: AT + 5 * 60_000, kind: e.roomId ? "room" : "split", sig: "s", sentence: "x", state: "draft",
    layout: { id: "journal", name: "Journal", kind: "bundle", pinned: false, mode: e.panes.length as 1 | 2, weights: e.panes.map(() => 1 / e.panes.length),
      panes: e.panes.map((p, col) => ({ col, appId: p.app, viewId: p.view })), createdAt: AT, updatedAt: AT },
    ...e,
  };
  journal.value = { ...journal.value, entries: [entry] };
}

beforeEach(() => {
  // The desk ten minutes after AT, on any day: the Tape keeps a moment only thirty days, so against the real clock the
  // Tape's moment below would be gone from January 2027. Only Date is faked, and it moves with real time.
  vi.useFakeTimers({ toFake: ["Date"], now: AT + 10 * 60_000, shouldAdvanceTime: true });
  localStorage.clear(); sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(BROWSER_APP, "Browser"), app("notes", "Notes"), app("term", "Terminal"), app("ed", "Editor")];
  layout.value = { mode: 1, items: [v("t", "term")] };
  focusedId.value = "t";
  layoutHistory.value = emptyHistory;
  toasts.value = [];
  labTape.value = false;
  __resetTapeForTests(); __resetRoomsForTests(""); __resetJournalForTests("");
});
afterEach(() => { vi.useRealTimers(); labTape.value = false; __resetTapeForTests(); __resetRoomsForTests(""); __resetJournalForTests(""); });

describe("Journal › Reopen as it was", () => {
  it("reading the line changes nothing on screen", () => {
    put({ panes: [pane(BROWSER_APP, "Browser", "https://github.com/mini/pull/12"), pane("notes", "Notes")] });
    const before = layout.value;
    const plan = must(asItWasFor("j1"), "plan");
    expect(plan.opens).toMatch(/^Opens the .+ desk: Browser at github\.com\/mini\/pull\/12 and Notes side by side\.$/);
    expect(plan.notRestored).toContain("Private tabs and windows are never reopened.");
    expect(layout.value).toBe(before);
    expect(canUndoLayoutChange.value).toBe(false);
  });

  it("puts a loose desk back in one undo step, a fresh Browser pane at the address it showed", () => {
    put({ panes: [pane(BROWSER_APP, "Browser", "https://github.com/mini/pull/12"), pane("notes", "Notes")] });
    expect(reopenAsItWas("j1")).toBe(true);
    expect(cols()).toEqual([BROWSER_APP, "notes"]);
    expect(columns(layout.value)[0]?.params).toEqual({ url: "https://github.com/mini/pull/12" });
    const t = must(toasts.value.at(-1), "toast");
    expect(t.text).toMatch(/^Reopened the desk as it was at /);
    expect(t.action).toBe("Undo");
    t.onAction?.();
    expect(cols()).toEqual(["term"]);
    expect(canUndoLayoutChange.value).toBe(false);
  });

  it("the Undo of the toast and Undo layout change are the same single step", () => {
    put({ panes: [pane("notes", "Notes"), pane("ed", "Editor")] });
    reopenAsItWas("j1");
    expect(undoLayout()).toBe(true);
    expect(cols()).toEqual(["term"]);
    expect(undoLayout()).toBe(false);
  });

  it("enters a room that still keeps the arrangement", () => {
    layout.value = { mode: 2, items: [v("e", "ed"), v("n", "notes")] };
    const room = must(saveAsRoom({ name: "Writing" }), "room");
    leaveRoom();
    layout.value = { mode: 1, items: [v("t", "term")] };
    put({ roomId: room.id, roomName: "Writing", panes: [pane("ed", "Editor"), pane("notes", "Notes")] });
    expect(asItWasFor("j1")?.via).toBe("room");
    expect(reopenAsItWas("j1")).toBe(true);
    expect(currentRoomId.value).toBe(room.id);
    expect(cols()).toEqual(["ed", "notes"]);
    expect(toasts.value.at(-1)?.text).toBe(`Reopened Writing as it was at ${new Date(AT).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`);
  });

  it("a room arranged differently since is left as it is: the desk opens outside it", async () => {
    layout.value = { mode: 2, items: [v("e", "ed"), v("n", "notes")] };
    const room = must(saveAsRoom({ name: "Writing" }), "room");
    expect(currentRoomId.value).toBe(room.id);
    const kept = JSON.stringify(must(roomsState.value.rooms[0], "saved room").layout.panes);
    put({ roomId: room.id, roomName: "Writing", panes: [pane("term", "Terminal"), pane("notes", "Notes")] });
    const plan = must(asItWasFor("j1"), "plan");
    expect(plan.via).toBe("journal");
    expect(plan.notRestored).toContain("Writing stays as you have arranged it since; this desk opens outside the room.");
    expect(reopenAsItWas("j1")).toBe(true);
    expect(cols()).toEqual(["term", "notes"]);
    expect(currentRoomId.value).toBeNull();
    await flush(800);
    expect(JSON.stringify(must(roomsState.value.rooms[0], "saved room").layout.panes)).toBe(kept);
  });

  it("uses the Tape's moment while Tape is on: what each view was given comes back, a private pane stays empty", () => {
    localStorage.setItem(TAPE_KEY, JSON.stringify({ moments: [{
      id: "tp1", at: AT - 60_000, until: AT + 4 * 60_000, mode: 2, weights: [0.5, 0.5], workspace: "",
      panes: [{ col: 0, appId: "notes", viewId: "main", app: "Notes", params: { doc: "n1" } }, { col: 1, blank: true }],
    }] }));
    put({ panes: [pane("notes", "Notes"), pane("ed", "Editor")] });
    // Off: the Tape is not read, and the entry is the source.
    expect(asItWasFor("j1")?.via).toBe("journal");
    labTape.value = true;
    const plan = must(asItWasFor("j1"), "plan");
    expect(plan.via).toBe("tape");
    expect(plan.opens).toMatch(/desk: Notes\.$/);
    expect(plan.notRestored[0]).toBe("A pane that was private stays empty, and private tabs and windows are never reopened.");
    expect(reopenAsItWas("j1")).toBe(true);
    expect(cols()).toEqual(["notes"]);
    expect(columns(layout.value)[0]?.params).toEqual({ doc: "n1" });
  });

  it("never reopens a private window's gap, and opens nothing when nothing can open here", () => {
    journal.value = { ...journal.value, entries: [{ id: "g1", at: AT, until: AT, kind: "gap", panes: [], sig: "", sentence: "", state: "draft" }] };
    const before = layout.value;
    expect(asItWasFor("g1")).toBeNull();
    expect(reopenAsItWas("g1")).toBe(false);
    put({ panes: [pane("gone.app", "Gone")] });
    expect(asItWasFor("j1")?.ok).toBe(false);
    expect(reopenAsItWas("j1")).toBe(false);
    expect(layout.value).toBe(before);
    expect(toasts.value.at(-1)?.text).toMatch(/^Nothing from the .+ desk can be opened here\.$/);
  });
});
