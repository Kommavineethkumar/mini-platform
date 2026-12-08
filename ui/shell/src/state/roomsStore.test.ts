// @vitest-environment happy-dom
// Rooms, the shell's side (state/roomsStore.ts): persistence, entering a room, autosave and the Undo of a delete.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { columns, type ViewItem } from "./layout";
import {
  CURRENT_KEY, SAVE_DELAY, __resetRoomsForTests, currentRoom, currentRoomId, deleteRoomWithUndo, dismissRoomSuggestion, enterRoom, flushRooms, leaveRoom, renameRoomTo,
  resizeRoomPanes, rooms, roomsKey, roomsState, saveAsRoom, suggestion,
} from "./roomsStore";
import { apps, focusedId, hooks, layout, layoutHistory, toasts, undoLayout, winW } from "./store";

const v = (id: string, appId = id, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const key = roomsKey("");

describe("the rooms store", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    sessionStorage.clear();
    toasts.value = [];
    winW.value = 1400;
    apps.value = [app("agent", "Agent"), app("notes", "Notes"), app("term", "Terminal")];
    layout.value = { mode: 1, items: [] };
    __resetRoomsForTests("");
  });
  afterEach(() => { __resetRoomsForTests(""); apps.value = []; vi.useRealTimers(); vi.restoreAllMocks(); });

  it("saves the arrangement as a room, named from its apps, and writes it after a pause", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    const r = saveAsRoom()!;
    expect(r.name).toBe("Agent + Notes");
    expect(currentRoomId.value).toBe(r.id);
    expect(localStorage.getItem(key)).toBeNull();
    vi.advanceTimersByTime(SAVE_DELAY);
    expect(JSON.parse(localStorage.getItem(key)!).rooms).toHaveLength(1);
    expect(JSON.parse(sessionStorage.getItem(CURRENT_KEY)!)).toEqual({ ws: "", id: r.id });
  });

  it("enters a room in one undo step and parks the views it replaces instead of closing them", () => {
    const closed = vi.spyOn(hooks, "framesClosed");
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    const first = saveAsRoom({ name: "Write" })!;
    leaveRoom();
    layout.value = { mode: 1, items: [v("t", "term")] };
    const second = saveAsRoom({ name: "Run" })!;
    vi.advanceTimersByTime(SAVE_DELAY + 100);
    const steps = layoutHistory.value;
    expect(enterRoom(first.id)).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["agent", "notes"]);
    expect(closed).not.toHaveBeenCalled();
    expect(layoutHistory.value).not.toBe(steps);
    expect(currentRoomId.value).toBe(first.id);
    // A second switch while the first settles is ignored.
    expect(enterRoom(second.id)).toBe(false);
    vi.advanceTimersByTime(SAVE_DELAY + 100);
    expect(undoLayout()).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["term"]);
  });

  it("keeps a view that is in both rooms (its id stays)", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    saveAsRoom({ name: "A" });
    leaveRoom();
    layout.value = { mode: 2, items: [v("n", "notes"), v("t", "term")] };
    const b = saveAsRoom({ name: "B" })!;
    leaveRoom();
    layout.value = { mode: 2, items: [v("a", "agent"), v("n2", "notes")] };
    vi.advanceTimersByTime(SAVE_DELAY + 100);
    enterRoom(b.id);
    expect(columns(layout.value).find((c) => c.appId === "notes")?.id).toBe("n2");
  });

  it("autosaves what changes while in a room, but never an empty screen", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    const r = saveAsRoom()!;
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    layout.value = { mode: 3, items: [v("a", "agent"), v("n", "notes"), v("t", "term")] };
    focusedId.value = "t";
    vi.advanceTimersByTime(SAVE_DELAY + 10);
    expect(currentRoom.value?.layout.mode).toBe(3);
    expect(currentRoom.value?.focus).toBe("c2");
    layout.value = { mode: 1, items: [] };
    vi.advanceTimersByTime(SAVE_DELAY + 10);
    expect(roomsState.value.rooms.find((x) => x.id === r.id)?.layout.mode).toBe(3);
  });

  it("does not write layout changes from a window without focus", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    saveAsRoom();
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    layout.value = { mode: 3, items: [v("a", "agent"), v("n", "notes"), v("t", "term")] };
    vi.advanceTimersByTime(SAVE_DELAY + 10);
    expect(currentRoom.value?.layout.mode).toBe(2);
  });

  it("renames, and deletes with an Undo that puts the room back at its place", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    const a = saveAsRoom({ name: "A" })!;
    leaveRoom();
    const b = saveAsRoom({ name: "B" })!;
    expect(renameRoomTo(a.id, "  Deep work ")).toBe(true);
    expect(renameRoomTo(a.id, "   ")).toBe(false);
    const before = rooms.value.map((r) => r.id);
    expect(deleteRoomWithUndo(b.id)).toBe(true);
    expect(currentRoomId.value).toBeNull();
    const t = toasts.value.at(-1)!;
    expect(t).toMatchObject({ text: "Deleted “B”.", action: "Undo" });
    t.onAction!();
    expect(rooms.value.map((r) => r.id)).toEqual(before);
    expect(rooms.value.find((r) => r.id === a.id)?.name).toBe("Deep work");
  });

  it("follows another window's save through the storage event", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    saveAsRoom({ name: "Mine" });
    flushRooms();
    const other = JSON.parse(localStorage.getItem(key)!);
    other.rooms[0].name = "Renamed elsewhere";
    localStorage.setItem(key, JSON.stringify(other));
    window.dispatchEvent(new StorageEvent("storage", { key }));
    expect(rooms.value[0]!.name).toBe("Renamed elsewhere");
    other.rooms = [];
    localStorage.setItem(key, JSON.stringify(other));
    window.dispatchEvent(new StorageEvent("storage", { key }));
    expect(currentRoomId.value).toBeNull();
  });

  it("keeps working in memory when storage refuses writes", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    expect(saveAsRoom()).not.toBeNull();
    expect(() => vi.advanceTimersByTime(SAVE_DELAY)).not.toThrow();
    expect(rooms.value).toHaveLength(1);
  });

  it("resizes the panes from the miniature, snapping to a detent", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    expect(resizeRoomPanes(0, 0.16, { stageW: 1200 })).toEqual([67, 33]);
    expect(resizeRoomPanes(0, 0.5, { stageW: 1200, free: true })![1]).toBeGreaterThanOrEqual(23);
    expect(resizeRoomPanes(4, 0.1, { stageW: 1200 })).toBeNull();
  });

  it("suggests a split seen on two days and forgets it on Not now", () => {
    const day = 24 * 3_600_000;
    vi.setSystemTime(new Date(2026, 11, 8, 9));
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    vi.advanceTimersByTime(SAVE_DELAY + 10);
    layout.value = { mode: 1, items: [v("a", "agent")] };
    vi.advanceTimersByTime(SAVE_DELAY + 10);
    vi.setSystemTime(Date.now() + day);
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    vi.advanceTimersByTime(SAVE_DELAY + 10);
    expect(suggestion.value).toBe("You keep opening Agent beside Notes.");
    dismissRoomSuggestion();
    expect(suggestion.value).toBeNull();
  });
});
