// @vitest-environment happy-dom
// Passing paper, round twenty-eight: "put it beside my Sheet" (frontier.html#passing-paper, "Open app & split panes"). A pane
// passed to another Room on this device lands in the spot the person picked: beside a named pane (a new column between, the
// panes after it moving along), in an empty column or in the dock. Taking it out puts the room back as it was, and the record's
// other keys for that room move with their panes so every pass still names the pane it means.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { columns, type ViewItem } from "./layout";
import { SAVE_DELAY, __resetRoomsForTests, currentRoomId, enterRoom, leaveRoom, roomsState, saveAsRoom, updateRoom } from "./roomsStore";
import { apps, layout, toasts, winW } from "./store";
import { endLend, paper, parsePaper, recordPass, resetPaperForTest, roomHolder, serialisePaper, shiftRoomKeys, type PaperState, type PanePass } from "./passingPaper";
import { landingSpots, placeInRoom } from "./paperRooms";
import { __resetPaperRoomsForTests, borrowed, passProblem, passToRoom, reconcilePaper } from "./paperRoomsStore";
import { labPaper } from "./labSignals";

const v = (id: string, appId = id, extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...extra });
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
function must<T>(x: T | null | undefined): T { if (x === null || x === undefined) throw new Error("missing"); return x; }
const onScreen = () => columns(layout.value).map((c) => c.appId);
const room = (id: string) => must(roomsState.value.rooms.find((r) => r.id === id));
const savedCols = (id: string) => (room(id).layout.panes ?? []).map((p) => [p.col, p.appId]);
const settle = () => vi.advanceTimersByTime(SAVE_DELAY + 100);
const nameOf = (id: string) => apps.value.find((a) => a.id === id)?.manifest.name ?? id;
const passOf = (id: string) => must(paper.value.passes.find((p) => p.id === id));

let research = "", birch = "";
beforeEach(() => {
  vi.useFakeTimers();
  labPaper.value = true;
  localStorage.clear(); sessionStorage.clear();
  toasts.value = [];
  winW.value = 1400;
  apps.value = [app("agent", "Agent"), app("notes", "Notes"), app("sheets", "Sheets"), app("term", "Terminal")];
  layout.value = { mode: 1, items: [] };
  __resetRoomsForTests("");
  resetPaperForTest();
  __resetPaperRoomsForTests();
  // Research: Notes alone. Client Birch: Sheets and the Terminal side by side. The window ends in Research.
  layout.value = { mode: 1, items: [v("n", "notes", { params: { note: "venues" } })] };
  research = must(saveAsRoom({ name: "Research" })).id;
  leaveRoom();
  layout.value = { mode: 2, items: [v("s", "sheets"), v("t", "term")] };
  birch = must(saveAsRoom({ name: "Client Birch" })).id;
  settle();
  enterRoom(research);
  settle();
});
afterEach(() => {
  __resetPaperRoomsForTests();
  resetPaperForTest();
  __resetRoomsForTests("");
  apps.value = [];
  labPaper.value = false;
  vi.useRealTimers();
});

describe("lending a pane beside a pane the person picked", () => {
  it("lands between Sheets and the Terminal, shows there view only, and the room is as it was once the lend ends", () => {
    expect(currentRoomId.value).toBe(research);
    const spots = landingSpots(room(birch), nameOf);
    expect(spots.map((x) => x.label)).toEqual(["Beside Terminal", "Beside Sheets", "In the dock, under the panes"]);
    const beside = must(spots.find((x) => x.label === "Beside Sheets"));
    const notesId = must(layout.value.items.find((i) => i.appId === "notes")).id;
    expect(passProblem({ itemId: notesId, title: "Notes: Venues", mode: "lend", roomId: birch, spot: beside.spot })).toBeNull();

    const r = passToRoom({ itemId: notesId, title: "Notes: Venues", mode: "lend", roomId: birch, spot: beside.spot, where: beside.label });
    if (!r.ok) throw new Error(r.message);
    expect(r.pass.place).toMatchObject({ roomId: birch, key: "c1", grew: true, inserted: true });
    expect(savedCols(birch)).toEqual([[0, "sheets"], [1, "notes"], [2, "term"]]);
    expect(must(toasts.value.at(-1)).text).toBe("Lent Notes: Venues to Client Birch, beside Sheets.");
    // the owner keeps theirs
    expect(onScreen()).toEqual(["notes"]);

    enterRoom(birch);
    settle();
    reconcilePaper();
    expect(onScreen()).toEqual(["sheets", "notes", "term"]);
    expect([...borrowed.value.values()]).toEqual([r.pass.id]);

    endLend(r.pass.id);
    reconcilePaper();
    settle();
    expect(onScreen()).toEqual(["sheets", "term"]);
    expect(savedCols(birch)).toEqual([[0, "sheets"], [1, "term"]]);
    expect(room(birch).layout.mode).toBe(2);
  });

  it("moves the record's other keys for that room with their panes, and back", () => {
    // From Client Birch, lend the Terminal (its second column) to Research first.
    enterRoom(birch);
    settle();
    const termId = must(layout.value.items.find((i) => i.appId === "term")).id;
    const out = passToRoom({ itemId: termId, title: "Terminal", mode: "lend", roomId: research });
    if (!out.ok) throw new Error(out.message);
    expect(out.pass.from).toMatchObject({ roomId: birch, key: "c1" });

    // Then, from Research, give Notes to Client Birch beside Sheets: the Terminal moves to the third column.
    enterRoom(research);
    settle();
    reconcilePaper();
    const notesId = must(layout.value.items.find((i) => i.appId === "notes")).id;
    const gave = passToRoom({ itemId: notesId, title: "Notes: Venues", mode: "give", roomId: birch, spot: { kind: "beside", col: 0 }, where: "Beside Sheets" });
    if (!gave.ok) throw new Error(gave.message);
    expect(savedCols(birch)).toEqual([[0, "sheets"], [1, "notes"], [2, "term"]]);
    expect(passOf(out.pass.id).from).toMatchObject({ roomId: birch, key: "c2" });
    expect(passOf(gave.pass.id).place?.key).toBe("c1");

    // Undo from the give's notice: Notes is back here, Client Birch is two columns again, and the lend's key with it.
    const undo = must(toasts.value.find((t) => t.text === "Gave Notes: Venues to Client Birch, beside Sheets."));
    undo.onAction?.();
    settle();
    expect(savedCols(birch)).toEqual([[0, "sheets"], [1, "term"]]);
    expect(passOf(out.pass.id).from).toMatchObject({ roomId: birch, key: "c1" });
  });

  it("a window that shows the room when another window lends into it puts the pane between, as in the room", () => {
    enterRoom(birch);
    settle();
    expect(onScreen()).toEqual(["sheets", "term"]);
    // Another window pressed Hand across: the room and the record change under this window.
    const placed = placeInRoom(room(birch), { appId: "notes", viewId: "main", params: { note: "venues" } }, Date.now(), { kind: "beside", col: 0 });
    if (!placed.ok) throw new Error(placed.message);
    updateRoom(birch, () => placed.room);
    const r = recordPass({ pane: { key: "other", appId: "notes", viewId: "main", title: "Notes: Venues" }, mode: "lend", holder: roomHolder(room(birch)), place: placed.place, from: { name: "Research" } });
    if (!r.ok) throw new Error(r.message);
    reconcilePaper();
    expect(onScreen()).toEqual(["sheets", "notes", "term"]);
    expect([...borrowed.value.values()]).toEqual([r.pass.id]);
  });

  it("refuses a spot the room no longer offers, and passes nothing", () => {
    const notesId = must(layout.value.items.find((i) => i.appId === "notes")).id;
    const before = paper.value;
    const r = passToRoom({ itemId: notesId, title: "Notes: Venues", mode: "copy", roomId: birch, spot: { kind: "free", col: 1 } });
    expect(r).toEqual({ ok: false, message: "Client Birch has changed since you picked where it goes. Pick again." });
    expect(paper.value).toBe(before);
    expect(savedCols(birch)).toEqual([[0, "sheets"], [1, "term"]]);
  });
});

describe("the record's keys (shiftRoomKeys)", () => {
  const pass = (id: string, extra: Partial<PanePass>): PanePass => ({
    id, mode: "lend", pane: { key: "x", appId: "notes", viewId: "main", title: "Notes" }, holder: { userId: "room:rm_b", name: "B" }, canEdit: false, at: 1, ...extra,
  });
  const s: PaperState = {
    passes: [
      pass("a", { place: { roomId: "rm_b", key: "c1", appId: "notes", viewId: "main" } }),
      pass("b", { from: { name: "B", roomId: "rm_b", key: "c2" } }),
      pass("c", { place: { roomId: "rm_b", key: "dock", appId: "notes", viewId: "main" }, from: { name: "A", roomId: "rm_a", key: "c1" } }),
      pass("d", { place: { roomId: "rm_b", key: "c0", appId: "notes", viewId: "main" } }),
    ],
    log: [],
  };

  it("moves only that room's column keys at or after the column, and leaves the pass that made the change", () => {
    const n = shiftRoomKeys(s, "rm_b", 1, 1, "d");
    expect(n.passes.map((p) => [p.place?.key, p.from?.key])).toEqual([["c2", undefined], [undefined, "c3"], ["dock", "c1"], ["c0", undefined]]);
    expect(shiftRoomKeys(n, "rm_b", 2, -1)).toEqual(s);
    expect(shiftRoomKeys(s, "rm_z", 0, 1)).toBe(s);
  });

  it("keeps `inserted` across a reload only with `grew`", () => {
    const placed: PaperState = { passes: [pass("a", { place: { roomId: "rm_b", key: "c1", appId: "notes", viewId: "main", grew: true, inserted: true } }), pass("b", { place: { roomId: "rm_b", key: "c1", appId: "notes", viewId: "main", inserted: true } })], log: [] };
    const back = parsePaper(serialisePaper(placed), 2);
    expect(back.passes.map((p) => p.place?.inserted)).toEqual([true, undefined]);
  });
});
