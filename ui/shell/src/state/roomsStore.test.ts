// @vitest-environment happy-dom
// Rooms, the shell's side (state/roomsStore.ts): persistence, entering a room, autosave and the Undo of a delete.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markReady, registerFrame } from "../frame/bridge";
import { columns, type ViewItem } from "./layout";
import {
  CURRENT_KEY, SAVE_DELAY, __resetRoomsForTests, currentRoom, currentRoomId, deleteRoomWithUndo, dismissRoomSuggestion, enterRoom, flushRooms, leaveRoom, renameRoomTo, roomsIn,
  resizeRoomPanes, rooms, roomsKey, roomsState, saveAsRoom, suggestion,
} from "./roomsStore";
import { parseRooms, serializeRooms, type RoomsState } from "./rooms";
import { sidebarEntries } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { apps, focusedId, hooks, layout, layoutHistory, toasts, undoLayout, winW } from "./store";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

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
    const first = must(saveAsRoom({ name: "Write" }));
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
    expect(rooms.value[0].name).toBe("Renamed elsewhere");
    other.rooms = [];
    localStorage.setItem(key, JSON.stringify(other));
    window.dispatchEvent(new StorageEvent("storage", { key }));
    expect(currentRoomId.value).toBeNull();
  });

  /** Another window's save: it writes the whole list, and this window hears of it. `heard` false: the word of it is still on its way. */
  const elsewhere = (change: (s: RoomsState) => RoomsState, heard = true) => {
    localStorage.setItem(key, serializeRooms(change(parseRooms(localStorage.getItem(key)))));
    if (heard) window.dispatchEvent(new StorageEvent("storage", { key }));
  };
  const names = () => parseRooms(localStorage.getItem(key)).rooms.map((r) => r.name).sort();

  it("keeps a room made here when another window saves its own a moment later", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    const first = must(saveAsRoom({ name: "First" }));
    flushRooms();
    leaveRoom();
    const mine = must(saveAsRoom({ name: "Mine" }));
    vi.advanceTimersByTime(100);
    elsewhere((s) => ({ ...s, rooms: [...s.rooms.map((r) => ({ ...r, name: "First, renamed there" })), { ...first, id: "rm_there001", name: "Theirs" }] }));
    expect(rooms.value.map((r) => r.name).sort()).toEqual(["First, renamed there", "Mine", "Theirs"]);
    expect(currentRoomId.value).toBe(mine.id);
    vi.advanceTimersByTime(SAVE_DELAY);
    expect(names()).toEqual(["First, renamed there", "Mine", "Theirs"]);
  });

  it("does not write over a room another window saved before the word of it arrives", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    const first = must(saveAsRoom({ name: "First" }));
    flushRooms();
    renameRoomTo(first.id, "Renamed here");
    elsewhere((s) => ({ ...s, rooms: [...s.rooms, { ...first, id: "rm_there001", name: "Theirs" }] }), false);
    vi.advanceTimersByTime(SAVE_DELAY);
    expect(names()).toEqual(["Renamed here", "Theirs"]);
    expect(rooms.value.map((r) => r.name).sort()).toEqual(["Renamed here", "Theirs"]);
  });

  it("leaves out what either window deleted, and a delete here is not undone by the other window's save", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    const a = must(saveAsRoom({ name: "A" }));
    leaveRoom();
    const b = must(saveAsRoom({ name: "B" }));
    flushRooms();
    deleteRoomWithUndo(a.id);
    elsewhere((s) => ({ ...s, rooms: s.rooms.filter((r) => r.id !== b.id) }));
    vi.advanceTimersByTime(SAVE_DELAY);
    expect(names()).toEqual([]);
  });

  it("a delete made here stands after the rooms of another workspace were looked at (Kept copies in Settings does)", () => {
    layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
    const a = must(saveAsRoom({ name: "A" }));
    flushRooms();
    deleteRoomWithUndo(a.id);
    expect(roomsIn("ws_other")).toEqual([]);
    vi.advanceTimersByTime(SAVE_DELAY);
    expect(names()).toEqual([]);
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

  describe("the tab a pane was on", () => {
    const row = (id: string, active = false): SbEntry => ({ appId: "agent", id, kind: "chat", title: id, ...(active ? { state: { active: true } } : {}) });
    const show = (id: string) => { sidebarEntries.value = [row("one", id === "one"), row("two", id === "two")]; };
    let sent: { name: string; args: unknown }[] = [];
    let off = () => {};
    beforeEach(() => {
      sent = [];
      const win = { postMessage: vi.fn((m: { type: string; name: string; args: unknown }) => { if (m.type === "command") sent.push({ name: m.name, args: m.args }); }) };
      const r = registerFrame({ itemId: "a", appId: "agent", win: win as unknown as Window, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
      markReady(r.ctx);
      off = r.unregister;
      vi.spyOn(document, "hasFocus").mockReturnValue(true);
    });
    afterEach(() => { off(); sidebarEntries.value = []; });

    it("comes back with the room, and is not forgotten while its app is asked", async () => {
      layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
      show("one");
      const first = must(saveAsRoom({ name: "Write" }));
      expect(first.tabs.c0?.active?.id).toBe("one");
      leaveRoom();
      // The same Agent pane goes on with another chat, beside something else.
      layout.value = { mode: 2, items: [v("a", "agent"), v("t", "term")] };
      show("two");
      vi.advanceTimersByTime(SAVE_DELAY + 100);
      enterRoom(first.id);
      await vi.advanceTimersByTimeAsync(SAVE_DELAY + 100);
      expect(sent).toEqual([{ name: "sidebar.activate", args: { id: "one" } }]);
      // Autosave ran meanwhile, with the other chat still in the pane.
      focusedId.value = "n";
      await vi.advanceTimersByTimeAsync(SAVE_DELAY + 10);
      expect(currentRoom.value?.tabs.c0?.active?.id).toBe("one");
      // The pane answered: from here the room follows the person again.
      show("one");
      await vi.advanceTimersByTimeAsync(4_000);
      show("two");
      await vi.advanceTimersByTimeAsync(SAVE_DELAY + 10);
      expect(currentRoom.value?.tabs.c0?.active?.id).toBe("two");
      expect(sent).toHaveLength(1);
    });

    it("asks nothing when the pane still shows it", async () => {
      layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
      show("one");
      const first = must(saveAsRoom({ name: "Write" }));
      leaveRoom();
      layout.value = { mode: 1, items: [v("t", "term")] };
      vi.advanceTimersByTime(SAVE_DELAY + 100);
      enterRoom(first.id);
      await vi.advanceTimersByTimeAsync(SAVE_DELAY + 100);
      expect(sent).toEqual([]);
    });
  });
});
