// @vitest-environment happy-dom
// Zoom out to the desk, the shell's side (state/zoomDeskStore.ts): opening only with the lab on, moving a pane between two
// rooms you are not in, moving one out of the room on screen (the panes follow) and Undo putting both halves back in one
// step, by the desk's Undo, by the toast and by the shell's own "Undo layout change", plus the pictures it keeps and drops.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lockedNow, presenting } from "./audience";
import { labZoomOut } from "./labs";
import { columns, type ViewItem } from "./layout";
import { emptyHistory } from "./layoutHistory";
import { SAVE_DELAY, __resetRoomsForTests, currentRoomId, enterRoom, leaveRoom, roomsState, saveAsRoom, setRoomsState } from "./roomsStore";
import { apps, layout, layoutHistory, toasts, undoLayout, winW } from "./store";
import { SCREEN_ID, pictureKey } from "./zoomDesk";
import {
  PICTURE_LIMIT, __resetDeskForTests, canUndoDeskMove, closeDesk, deskCardsNow, deskOpen, deskPictures, moveDeskPane, openDesk, pictureFor, saveScreenFromDesk, takePictures, toggleDesk, undoDeskMove, zoomInto,
} from "./zoomDeskStore";

const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const room = (id: string) => roomsState.value.rooms.find((r) => r.id === id)!;
const apps0 = (id: string) => (room(id).layout.panes ?? []).map((p) => p.appId);
const settle = () => vi.advanceTimersByTime(SAVE_DELAY + 100);

/** Three rooms: Write (Agent + Notes), Run (Terminal) and Read (Browser), with Read left on screen. */
function threeRooms() {
  layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
  const write = saveAsRoom({ name: "Write" })!;
  leaveRoom();
  layout.value = { mode: 1, items: [v("t", "term")] };
  const run = saveAsRoom({ name: "Run" })!;
  leaveRoom();
  layout.value = { mode: 1, items: [v("b", "browser")] };
  const read = saveAsRoom({ name: "Read" })!;
  settle();
  layoutHistory.value = emptyHistory;
  return { write, run, read };
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  toasts.value = [];
  winW.value = 1400;
  apps.value = [app("agent", "Agent"), app("notes", "Notes"), app("term", "Terminal"), app("browser", "Browser")];
  layout.value = { mode: 1, items: [] };
  layoutHistory.value = emptyHistory;
  __resetRoomsForTests("");
  __resetDeskForTests();
  labZoomOut.value = true;
});
afterEach(() => {
  labZoomOut.value = false;
  presenting.value = false;
  __resetDeskForTests();
  __resetRoomsForTests("");
  apps.value = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("opening the desk", () => {
  it("opens and closes only with the lab on", () => {
    labZoomOut.value = false;
    expect(openDesk()).toBe(false);
    expect(deskOpen.value).toBe(false);
    labZoomOut.value = true;
    toggleDesk();
    expect(deskOpen.value).toBe(true);
    toggleDesk();
    expect(deskOpen.value).toBe(false);
    openDesk();
    labZoomOut.value = false; // turning the lab off closes it
    expect(deskOpen.value).toBe(false);
  });

  it("lays every room on the desk with the one on screen marked, and the screen as a card while Loose", () => {
    const { write, run, read } = threeRooms();
    expect(deskCardsNow().map((c) => [c.name, c.onScreen])).toEqual([["Read", true], ["Run", false], ["Write", false]]);
    expect(new Set(deskCardsNow().map((c) => c.id))).toEqual(new Set([write.id, run.id, read.id]));
    leaveRoom();
    const cards = deskCardsNow();
    expect(cards[0]).toMatchObject({ id: SCREEN_ID, screen: true, onScreen: true });
    expect(cards).toHaveLength(4);
  });

  it("zooms into a room by entering it, and into the room on screen by just going back in", () => {
    const { write, read } = threeRooms();
    openDesk();
    expect(zoomInto(read.id)).toBe(true);
    expect(deskOpen.value).toBe(false);
    openDesk();
    expect(zoomInto(write.id)).toBe(true);
    expect(currentRoomId.value).toBe(write.id);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["agent", "notes"]);
    expect(deskOpen.value).toBe(false);
  });
});

describe("moving a pane between rooms", () => {
  it("moves a pane between two rooms you are not in, with an Undo that puts both back", () => {
    const { write, run } = threeRooms();
    const screen = layout.value;
    expect(moveDeskPane(write.id, "c1", run.id)).toBe(true);
    expect(apps0(write.id)).toEqual(["agent"]);
    expect(apps0(run.id)).toEqual(["term", "notes"]);
    expect(layout.value).toBe(screen); // nothing on screen changed
    expect(toasts.value.at(-1)).toMatchObject({ text: "Moved Notes to Run.", action: "Undo" });
    expect(canUndoDeskMove.value).toBe(true);
    expect(undoDeskMove()).toBe(true);
    expect(apps0(write.id)).toEqual(["agent", "notes"]);
    expect(apps0(run.id)).toEqual(["term"]);
    expect(canUndoDeskMove.value).toBe(false);
    expect(undoDeskMove()).toBe(false);
  });

  it("moves a pane out of the room on screen: the panes follow, and one undo step puts the panes and both rooms back", () => {
    const { write, run } = threeRooms();
    settle();
    enterRoom(write.id);
    settle();
    layoutHistory.value = emptyHistory;
    expect(moveDeskPane(write.id, "c0", run.id)).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["notes"]);
    expect(layoutHistory.value.past).toHaveLength(1); // one step
    expect(apps0(run.id)).toEqual(["term", "agent"]);
    settle();
    // The shell's own "Undo layout change" undoes the whole move.
    expect(undoLayout()).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["agent", "notes"]);
    expect(apps0(write.id)).toEqual(["agent", "notes"]);
    expect(apps0(run.id)).toEqual(["term"]);
    expect(canUndoDeskMove.value).toBe(false);
    settle();
    // Autosave afterwards keeps the room as the screen shows it.
    expect(apps0(write.id)).toEqual(["agent", "notes"]);
  });

  it("moves a pane into the room on screen, and the toast's Undo undoes that move only", () => {
    const { write, read } = threeRooms();
    expect(moveDeskPane(write.id, "c0", read.id)).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["browser", "agent"]);
    const first = toasts.value.at(-1)!;
    settle();
    expect(moveDeskPane(write.id, "c0", read.id)).toBe(false); // the last pane of Write stays
    expect(toasts.value.at(-1)!.text).toMatch(/at least one pane/);
    first.onAction?.();
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["browser"]);
    expect(apps0(write.id)).toEqual(["agent", "notes"]);
    expect(apps0(read.id)).toEqual(["browser"]);
  });

  it("moves a pane from the screen into a room while Loose, and back", () => {
    const { run } = threeRooms();
    leaveRoom();
    layout.value = { mode: 2, items: [v("a2", "agent"), v("b2", "browser")] };
    settle();
    expect(currentRoomId.value).toBeNull();
    expect(moveDeskPane(SCREEN_ID, "c1", run.id)).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["agent"]);
    expect(apps0(run.id)).toEqual(["term", "browser"]);
    settle();
    expect(moveDeskPane(run.id, "c0", SCREEN_ID)).toBe(true);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["agent", "term"]);
    expect(apps0(run.id)).toEqual(["browser"]);
  });

  it("does nothing with the lab off", () => {
    const { write, run } = threeRooms();
    labZoomOut.value = false;
    expect(moveDeskPane(write.id, "c1", run.id)).toBe(false);
    expect(apps0(write.id)).toEqual(["agent", "notes"]);
  });

  it("saves the screen as a room from the desk", () => {
    layout.value = { mode: 1, items: [v("a", "agent")] };
    const r = saveScreenFromDesk()!;
    expect(currentRoomId.value).toBe(r.id);
    expect(deskCardsNow().map((c) => c.id)).toEqual([r.id]);
  });
});

describe("a move from the screen that can no longer be undone whole", () => {
  it("leaves the room and the panes alone, and says so, when the panes changed since", () => {
    const { run } = threeRooms();
    leaveRoom();
    layout.value = { mode: 2, items: [v("a2", "agent"), v("b2", "browser")] };
    settle();
    expect(moveDeskPane(SCREEN_ID, "c1", run.id)).toBe(true);
    settle();
    // Something else changes the panes: the step the move made is no longer the last one.
    layoutHistory.value = { ...layoutHistory.value, past: [...layoutHistory.value.past, layout.value] };
    toasts.value = [];
    expect(undoDeskMove()).toBe(false);
    // The Browser pane is still in Run: it was not closed there without coming back on screen.
    expect(apps0(run.id)).toEqual(["term", "browser"]);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["agent"]);
    expect(toasts.value.map((t) => t.text).join(" ")).toMatch(/was not undone/);
    expect(canUndoDeskMove.value).toBe(false);
  });
});

describe("pictures", () => {
  const page = (id: string, x: number, src: string) => ({ id, x, y: 0, w: 600, h: 500, src });
  /** Where the panes on screen are: the first column on the left, the second on the right. */
  const panesNow = () => columns(layout.value).map((c, i) => ({ id: c.id, x: i * 700, y: 0, w: 700, h: 600 }));

  it("keeps the pictures of the room on screen by pane, and moves a pane's picture with it", () => {
    const { write, run } = threeRooms();
    settle();
    enterRoom(write.id);
    settle();
    expect(takePictures([page("p1", 10, "data:a"), page("p2", 710, "data:n")], panesNow(), 5)).toBe(2);
    expect(Object.keys(deskPictures.value).sort()).toEqual([pictureKey(write.id, "c0"), pictureKey(write.id, "c1")]);
    settle();
    moveDeskPane(write.id, "c1", run.id);
    expect(deskPictures.value[pictureKey(run.id, "c1")]?.src).toBe("data:n");
    expect(deskPictures.value[pictureKey(write.id, "c1")]).toBeUndefined();
  });

  it("does not draw a pane with a picture of the app that used to be there", () => {
    const { write } = threeRooms();
    settle();
    enterRoom(write.id);
    settle();
    takePictures([page("p1", 10, "data:a"), page("p2", 710, "data:n")], panesNow(), 5);
    const pics = deskPictures.value;
    expect(pictureFor(pics, write.id, { key: "c1", appId: "notes", viewId: "main" })?.src).toBe("data:n");
    // The second column now holds Terminal: the picture of Notes is not its picture.
    expect(pictureFor(pics, write.id, { key: "c1", appId: "term", viewId: "main" })).toBeUndefined();
  });

  it("forgets a room's pictures when the room is deleted", () => {
    const { write, read } = threeRooms();
    settle();
    deskPictures.value = {
      [pictureKey(write.id, "c0")]: { src: "data:a", at: 1, of: "agent/main" },
      [pictureKey(read.id, "c0")]: { src: "data:b", at: 2, of: "browser/main" },
      [pictureKey(SCREEN_ID, "c0")]: { src: "data:s", at: 3, of: "agent/main" },
    };
    const st = roomsState.value;
    setRoomsState({ ...st, rooms: st.rooms.filter((r) => r.id !== write.id) });
    expect(Object.keys(deskPictures.value).sort()).toEqual([pictureKey(SCREEN_ID, "c0"), pictureKey(read.id, "c0")].sort());
  });

  it("keeps no picture of a private pane, and none once the lab is off", () => {
    const { write } = threeRooms();
    settle();
    enterRoom(write.id);
    settle();
    const notes = app("notes", "Notes") as { manifest: Record<string, unknown> };
    notes.manifest.capabilities = [{ id: "shell.sidebar", privacy: "private" }];
    apps.value = [app("agent", "Agent"), notes as never, app("term", "Terminal"), app("browser", "Browser")];
    expect(takePictures([page("p1", 10, "data:a"), page("p2", 710, "data:n")], panesNow(), 5)).toBe(1);
    expect(Object.values(deskPictures.value).map((x) => x.src)).toEqual(["data:a"]);
    openDesk();
    labZoomOut.value = false;
    expect(deskPictures.value).toEqual({});
    expect(deskOpen.value).toBe(false);
    expect(takePictures([page("p1", 10, "data:a")], panesNow())).toBe(0);
  });

  it("keeps none while Presenting, drops them all when it starts, and keeps at most the limit", () => {
    const { write } = threeRooms();
    settle();
    enterRoom(write.id);
    settle();
    presenting.value = true;
    expect(takePictures([page("p1", 10, "data:a")], panesNow())).toBe(0);
    presenting.value = false;
    takePictures([page("p1", 10, "data:a")], panesNow());
    expect(Object.keys(deskPictures.value)).toHaveLength(1);
    presenting.value = true;
    expect(deskPictures.value).toEqual({});
    presenting.value = false;
    deskPictures.value = Object.fromEntries(Array.from({ length: PICTURE_LIMIT }, (_, i) => [`rm_x${i}|c0`, { src: "data:x", at: i, of: "x/main" }]));
    takePictures([page("p1", 10, "data:new")], panesNow(), 999);
    expect(Object.keys(deskPictures.value)).toHaveLength(PICTURE_LIMIT);
    expect(deskPictures.value["rm_x0|c0"]).toBeUndefined();
    expect(lockedNow.value).toBe(false);
    closeDesk();
  });
});
