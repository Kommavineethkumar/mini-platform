// @vitest-environment happy-dom
// Fork the moment, the shell's side (state/forkMomentStore.ts): only with both labs on; a fork is a new room laid out as the
// moment was, with fresh views (a page at its address), while the room you were in stays exactly as it was and nothing is
// closed; Rooms is shown; Back, Close (with Undo) and Keep; a fork from no room can go back to the desk it left.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TAPE_KEY } from "./deskTape";
import { __resetTapeForTests } from "./deskTapeStore";
import { paneNote } from "./forkMoment";
import { backFromFork, closeFork, forkFromMoment, forkOfMoment, keepFork } from "./forkMomentStore";
import { labFork, labTape } from "./labs";
import { columns, type ViewItem } from "./layout";
import { emptyHistory } from "./layoutHistory";
import { SAVE_DELAY, __resetRoomsForTests, currentRoom, currentRoomId, deleteRoomWithUndo, leaveRoom, renameRoomTo, roomsKey, roomsState, saveAsRoom } from "./roomsStore";
import { sidebarEntries, sidebarLayout } from "./sidebar";
import { apps, hooks, layout, layoutHistory, sidebarSheet, toasts, undoLayout, winW } from "./store";

/** The value, or a failed test when it is missing (in place of a non-null assertion). */
const must = <T>(x: T | null | undefined): T => { if (x === null || x === undefined) throw new Error("missing"); return x; };

const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const at = (h: number, m = 0) => new Date(2026, 11, 9, h, m).getTime();
const MOMENTS = [
  { id: "a", at: at(10), until: at(11), mode: 2, weights: [1.2, 0.8], workspace: "", room: "Research", panes: [
    { col: 0, appId: "browser", viewId: "main", app: "Browser", address: "https://github.com/mini/pull/12" },
    { col: 1, appId: "notes", viewId: "main", app: "Notes" },
  ] },
  { id: "p", at: at(12), until: at(12, 30), mode: 1, weights: [1], workspace: "", panes: [{ col: 0, blank: true }] },
  { id: "b", at: at(13), until: at(14), mode: 2, weights: [1, 1], workspace: "", panes: [{ col: 0, blank: true }, { col: 1, appId: "notes", viewId: "main", app: "Notes" }] },
];
const settle = () => vi.advanceTimersByTime(SAVE_DELAY + 100);
const lastToast = () => toasts.value[toasts.value.length - 1];
/** A room as stored, without the time of its last autosave (saving it as it is only moves that clock). */
const asIs = (id: string) => JSON.stringify(roomsState.value.rooms.find((r) => r.id === id), (k, x) => (k === "updatedAt" ? undefined : x));

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(TAPE_KEY, JSON.stringify({ moments: MOMENTS }));
  toasts.value = [];
  winW.value = 1400;
  apps.value = [app("browser", "Browser"), app("notes", "Notes"), app("term", "Terminal")];
  sidebarEntries.value = [];
  sidebarLayout.value = "thread";
  sidebarSheet.value = false;
  layout.value = { mode: 1, items: [v("t1", "term")] };
  layoutHistory.value = emptyHistory;
  __resetTapeForTests();
  __resetRoomsForTests("");
  labTape.value = true;
  labFork.value = true;
});
afterEach(() => {
  labFork.value = false; labTape.value = false;
  __resetTapeForTests(); __resetRoomsForTests("");
  apps.value = []; sidebarSheet.value = false;
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("the switches", () => {
  it("does nothing unless both Fork the moment and Tape are on", () => {
    labFork.value = false;
    expect(forkFromMoment("a")).toBeNull();
    labFork.value = true; labTape.value = false;
    expect(forkFromMoment("a")).toBeNull();
    expect(roomsState.value.rooms).toHaveLength(0);
    expect(columns(layout.value).map((c) => c.id)).toEqual(["t1"]);
  });
});

describe("forking from a room", () => {
  it("opens a new room laid out as the moment was, and leaves the room you were in exactly as it was", () => {
    const closed = vi.spyOn(hooks, "framesClosed");
    const write = must(saveAsRoom({ name: "Write" }));
    settle();
    const before = asIs(write.id);
    const fork = must(forkFromMoment("a"));
    expect(fork.name).toBe("Fork of Research at 10:00 AM");
    expect(fork.fork).toMatchObject({ at: at(10), from: write.id, fromName: "Write" });
    expect(must(fork.fork).back).toBeUndefined();
    expect(currentRoomId.value).toBe(fork.id);
    // Fresh views at the moment's ratio: the page reopens at its address, nothing on screen was taken or closed.
    const cols = columns(layout.value);
    expect(cols.map((c) => c.appId)).toEqual(["browser", "notes"]);
    expect(cols.map((c) => c.id)).not.toContain("t1");
    expect(must(cols[0]).params).toEqual({ url: "https://github.com/mini/pull/12", fresh: true });
    expect(must(cols[0]).size).toBe(1.2);
    expect(closed).not.toHaveBeenCalled();
    expect(asIs(write.id)).toBe(before);
    expect(roomsState.value.rooms).toHaveLength(2);
    // Rooms shows the branch.
    expect(sidebarLayout.value).toBe("rooms");
    expect(lastToast()?.text).toContain("“Write” is as you left it.");
    expect(lastToast()?.text).toContain("1 opens as it is now.");
    // One undo step puts the desk back as it was.
    settle();
    expect(undoLayout()).toBe(true);
    expect(columns(layout.value).map((c) => c.id)).toEqual(["t1"]);
  });

  it("goes back to the room it came from, and Close deletes the fork with an Undo", () => {
    const write = must(saveAsRoom({ name: "Write" }));
    settle();
    const fork = must(forkFromMoment("a"));
    settle();
    expect(backFromFork(fork.id)).toBe(true);
    expect(currentRoomId.value).toBe(write.id);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["term"]);
    expect(roomsState.value.rooms.some((r) => r.id === fork.id)).toBe(true);
    settle();
    expect(closeFork(fork.id)).toBe(true);
    expect(roomsState.value.rooms.some((r) => r.id === fork.id)).toBe(false);
    must(must(lastToast()).onAction)();
    expect(roomsState.value.rooms.some((r) => r.id === fork.id)).toBe(true);
  });

  it("closing the fork on screen goes back first", () => {
    const write = must(saveAsRoom({ name: "Write" }));
    settle();
    const fork = must(forkFromMoment("a"));
    settle();
    expect(closeFork(fork.id)).toBe(true);
    expect(currentRoomId.value).toBe(write.id);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["term"]);
  });

  it("Keep makes it an ordinary room with no pane notes", () => {
    saveAsRoom({ name: "Write" });
    settle();
    const fork = must(forkFromMoment("a"));
    expect(paneNote(must(currentRoom.value).fork, "c1", "notes")).not.toBeNull();
    expect(keepFork(fork.id)).toBe(true);
    expect(must(must(currentRoom.value).fork).kept).toBe(true);
    expect(paneNote(must(currentRoom.value).fork, "c1", "notes")).toBeNull();
    expect(keepFork(fork.id)).toBe(false);
  });
});

describe("forking from no room", () => {
  it("keeps the desk it left so the branch can draw it and go back to it", () => {
    expect(currentRoomId.value).toBeNull();
    const fork = must(forkFromMoment("b"));
    expect(fork.name).toBe("Fork of the desk at 1:00 PM");
    expect(fork.fork).toMatchObject({ fromName: "the desk" });
    expect(must(fork.fork).from).toBeUndefined();
    expect(must(fork.fork).back?.panes?.map((p) => p.appId)).toEqual(["term"]);
    // The private column stays empty; only Notes opens, in its own column.
    expect(layout.value.mode).toBe(2);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["notes"]);
    expect(must(fork.fork).panes.map((p) => p.how)).toEqual(["empty", "now"]);
    expect(lastToast()?.text).toContain("The desk you were on is as you left it.");
    settle();
    expect(backFromFork(fork.id)).toBe(true);
    expect(currentRoomId.value).toBeNull();
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["term"]);
  });

  it("says so and changes nothing when every pane of the moment was private, or the moment is gone", () => {
    expect(forkFromMoment("p")).toBeNull();
    expect(lastToast()?.text).toBe("Every pane in that moment was private, so there is nothing to fork.");
    expect(forkFromMoment("zzz")).toBeNull();
    expect(lastToast()?.text).toBe("That moment is no longer on the tape.");
    expect(roomsState.value.rooms).toHaveLength(0);
    expect(columns(layout.value).map((c) => c.id)).toEqual(["t1"]);
  });
});

/** The rooms as this device keeps them now: what a window that closes this moment leaves behind. */
const stored = () => (JSON.parse(localStorage.getItem(roomsKey("")) ?? '{"rooms":[]}') as { rooms: { id: string; name: string; fork?: { kept?: boolean } }[] }).rooms;

describe("a window that closes right away", () => {
  it("a fork, keeping it and closing it are each saved at once, with no wait for the autosave", () => {
    const fork = must(forkFromMoment("a"));
    expect(stored().map((r) => r.id)).toEqual([fork.id]);
    keepFork(fork.id);
    expect(stored()[0]?.fork?.kept).toBe(true);
    closeFork(fork.id);
    expect(stored()).toEqual([]);
  });

  it("a room change still waiting to be saved is written when the window goes away or is hidden", () => {
    const write = must(saveAsRoom({ name: "Write" }));
    expect(stored()).toEqual([]);
    window.dispatchEvent(new Event("pagehide"));
    expect(stored().map((r) => r.name)).toEqual(["Write"]);
    renameRoomTo(write.id, "Draft");
    expect(stored()[0]?.name).toBe("Write");
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    hidden.mockRestore();
    expect(stored()[0]?.name).toBe("Draft");
  });

  it("the panes moved just before the window goes are in the room too", () => {
    saveAsRoom({ name: "Write" });
    settle();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    layout.value = { mode: 2, items: [v("t1", "term"), v("n1", "notes")] };
    window.dispatchEvent(new Event("pagehide"));
    expect(JSON.stringify(stored()[0])).toContain('"notes"');
  });
});

describe("the same moment again", () => {
  it("gets a name of its own, and the first fork can be found", () => {
    expect(forkOfMoment(at(10))).toBeNull();
    const first = must(forkFromMoment("a"));
    settle();
    expect(forkOfMoment(at(10))?.id).toBe(first.id);
    const second = must(forkFromMoment("a"));
    settle();
    const third = must(forkFromMoment("a"));
    expect([first, second, third].map((r) => r.name)).toEqual(["Fork of Research at 10:00 AM", "Fork of Research at 10:00 AM (2)", "Fork of Research at 10:00 AM (3)"]);
    expect(second.layout.name).toBe(second.name);
    // The newest one is the one to go back to.
    expect(forkOfMoment(at(10))?.id).toBe(third.id);
    // Another moment is not this one.
    expect(forkOfMoment(at(13))).toBeNull();
  });
});

describe("leaving", () => {
  it("a fork whose room was left is still a room in the list", () => {
    saveAsRoom({ name: "Write" });
    settle();
    const fork = must(forkFromMoment("a"));
    settle();
    leaveRoom();
    expect(roomsState.value.rooms.find((r) => r.id === fork.id)?.fork?.fromName).toBe("Write");
  });

  it("closing a fork whose desk is gone keeps the fork and says where the person is", () => {
    const write = must(saveAsRoom({ name: "Write" }));
    settle();
    const fork = must(forkFromMoment("a"));
    settle();
    expect(deleteRoomWithUndo(write.id)).toBe(true);
    settle();
    expect(currentRoomId.value).toBe(fork.id);
    expect(closeFork(fork.id)).toBe(false);
    expect(roomsState.value.rooms.some((r) => r.id === fork.id)).toBe(true);
    expect(currentRoomId.value).toBe(fork.id);
    expect(must(lastToast()).text).toContain("was not closed");
    expect(must(lastToast()).text).toContain("is gone");
  });

  it("a pane a narrow window has no room for is reported, not counted as put back", () => {
    localStorage.setItem(TAPE_KEY, JSON.stringify({ moments: [{ id: "w", at: at(10), until: at(11), mode: 3, weights: [1, 1, 1], workspace: "", panes: [
      { col: 0, appId: "browser", viewId: "main", app: "Browser", address: "https://github.com/mini/pull/12" },
      { col: 1, appId: "notes", viewId: "main", app: "Notes" },
      { col: 2, appId: "term", viewId: "main", app: "Terminal" },
    ] }] }));
    __resetTapeForTests();
    winW.value = 700;
    const fork = must(forkFromMoment("w"));
    const f = must(fork.fork);
    const shown = columns(layout.value).length;
    expect(shown).toBeLessThan(3);
    expect(f.panes.filter((p) => p.how === "empty").length).toBe(3 - shown);
  });
});
