// @vitest-environment happy-dom
// Passing paper (Labs), drag it over (frame/paperDrop.ts): a pane lifted by its header and let go on another Room's row in the
// Rooms sidebar opens "Pass this pane…" with that Room picked. Nothing moves and nothing is recorded until Hand across is pressed.
// With the lab off the rows take no pane; the room the window is in, and a pane lent into it, offer no target.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Panes } from "./Panes";
import { PassingPaperMount } from "./PassingPaper";
import { RoomsList } from "./sidebar/Rooms";
import { PAPER_DROP, canPassByDrop, paperDropKey, paperDropRoom, paperHot, passByDrop } from "./paperDrop";
import { columns, parseDrop, type ViewItem } from "../state/layout";
import { apps, dragging, focusedId, layout, toasts, winW } from "../state/store";
import { SAVE_DELAY, __resetRoomsForTests, currentRoomId, enterRoom, leaveRoom, roomsState, saveAsRoom } from "../state/roomsStore";
import { __resetPaperRoomsForTests, borrowed } from "../state/paperRoomsStore";
import { paper, passDialogFor, resetPaperForTest } from "../state/passingPaper";
import { labPaper } from "../state/labs";
import { folded, sidebarEntries } from "../state/sidebar";

vi.mock("../state/sharedLayouts", () => ({ findPeople: async () => [] }));
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const v = (id: string, appId = id, extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...extra });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
/** The value, or a failed test: in place of a non-null assertion. */
function must<T>(x: T | null | undefined): T { if (x === null || x === undefined) throw new Error("missing"); return x; }
const settle = () => act(() => { vi.advanceTimersByTime(SAVE_DELAY + 100); });
const room = (id: string) => must(roomsState.value.rooms.find((r) => r.id === id));
const savedApps = (id: string) => (room(id).layout.panes ?? []).map((p) => p.appId);
const onScreen = () => columns(layout.value).map((c) => c.appId);

let stage: HTMLElement, side: HTMLElement, overlays: HTMLElement;
let under: Element | null = null;
let research = "", birch = "", studio = "";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  (document as unknown as { elementsFromPoint: () => Element[] }).elementsFromPoint = () => (under ? [under] : []);
  localStorage.clear(); sessionStorage.clear();
  toasts.value = [];
  winW.value = 1400;
  sidebarEntries.value = [];
  folded.value = new Set();
  apps.value = [app("agent", "Agent"), app("notes", "Notes"), app("term", "Terminal")];
  layout.value = { mode: 1, items: [] };
  __resetRoomsForTests("");
  resetPaperForTest();
  __resetPaperRoomsForTests();
  // Three rooms: Research (Agent + Notes), Client Birch (Terminal) and Studio (Agent); the window is in Research.
  layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes", { params: { note: "venues" } })] };
  research = must(saveAsRoom({ name: "Research" })).id;
  leaveRoom();
  layout.value = { mode: 1, items: [v("t", "term")] };
  birch = must(saveAsRoom({ name: "Client Birch" })).id;
  leaveRoom();
  layout.value = { mode: 1, items: [v("s", "agent")] };
  studio = must(saveAsRoom({ name: "Studio" })).id;
  settle();
  enterRoom(research);
  settle();
  focusedId.value = null;
  stage = document.createElement("div"); side = document.createElement("div"); overlays = document.createElement("div");
  document.body.append(side, stage, overlays);
  act(() => {
    render(h(Panes, {}), stage);
    render(h(RoomsList, { onMenu: vi.fn() }), side);
    render(h(PassingPaperMount, {}), overlays);
  });
});
afterEach(() => {
  act(() => { render(null, stage); render(null, side); render(null, overlays); });
  stage.remove(); side.remove(); overlays.remove();
  under = null; dragging.value = null; paperHot.value = null; borrowed.value = new Map();
  __resetPaperRoomsForTests();
  resetPaperForTest();
  __resetRoomsForTests("");
  apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null;
  labPaper.value = false;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const notesId = () => must(layout.value.items.find((i) => i.appId === "notes")).id;
const head = (id: string) => must(stage.querySelector<HTMLElement>(`[data-pane="${id}"] .phead`));
const ptr = (el: Element, type: string, x: number, y = 100) => act(() => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, button: 0 })); });
const row = (id: string) => must(side.querySelector<HTMLElement>(`[data-room-row="${id}"]`));
/** Lift the pane by its header and hold it over `over`. */
function lift(id: string, over: Element | null) {
  const hd = head(id);
  ptr(hd, "pointerdown", 100);
  ptr(hd, "pointermove", 140);
  under = over;
  ptr(hd, "pointermove", 160);
  return hd;
}

describe("the drop key", () => {
  it("names a room, and is none of the pane engine's own keys", () => {
    expect(paperDropKey("rm_1")).toBe(`${PAPER_DROP}rm_1`);
    expect(paperDropRoom("paper:rm_1")).toBe("rm_1");
    expect(paperDropRoom("paper:")).toBeNull();
    expect(paperDropRoom("swap:1")).toBeNull();
    expect(paperDropRoom(null)).toBeNull();
    expect(parseDrop("paper:rm_1")).toBeNull();
  });
});

describe("dragging a pane onto a room", () => {
  it("with the lab off, the rows take no pane and a drop over one moves nothing", () => {
    const hd = lift(notesId(), null);
    expect(dragging.value).toBe(notesId());
    expect(row(birch).dataset.drop).toBeUndefined();
    expect(passByDrop(must(layout.value.items.find((i) => i.appId === "notes")), birch)).toBe(false);
    under = row(birch);
    ptr(hd, "pointermove", 170);
    ptr(hd, "pointerup", 170);
    expect(passDialogFor.value).toBeNull();
    expect(onScreen()).toEqual(["agent", "notes"]);
  });

  it("marks the other rooms while a pane is lifted, never the room it is in, and lights the one under the pointer", () => {
    act(() => { labPaper.value = true; });
    expect(side.querySelector("[data-pp-drop]")).toBeNull();
    const hd = lift(notesId(), null);
    expect(row(birch).dataset.drop).toBe(paperDropKey(birch));
    expect(row(studio).dataset.drop).toBe(paperDropKey(studio));
    expect(side.querySelector(`[data-room-row="${research}"]`)).toBeNull(); // the room you are in is drawn on top, not as a row
    expect(side.querySelector(`[data-drop="${paperDropKey(research)}"]`)).toBeNull();
    expect(row(birch).dataset.ppDrop).toBe("");

    under = row(birch);
    ptr(hd, "pointermove", 170);
    expect(row(birch).dataset.ppDrop).toBe("hot");
    expect(row(birch).hasAttribute("data-over")).toBe(true);
    expect(row(birch).textContent).toContain("Let go to pass it to Client Birch");
    expect(row(studio).dataset.ppDrop).toBe("");

    // Escape puts it down: nothing opens, the marks go
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(passDialogFor.value).toBeNull();
    expect(side.querySelector("[data-pp-drop]")).toBeNull();
    expect(paperHot.value).toBeNull();
  });

  it("a drop opens Pass this pane with the room picked; the pane stays, and only Hand across passes it", () => {
    act(() => { labPaper.value = true; });
    const hd = lift(notesId(), row(birch));
    ptr(hd, "pointerup", 160);

    // nothing moved or was recorded
    expect(onScreen()).toEqual(["agent", "notes"]);
    expect(savedApps(birch)).toEqual(["term"]);
    expect(paper.value.passes).toHaveLength(0);
    expect(side.querySelector("[data-pp-drop]")).toBeNull();

    const dlg = must(document.querySelector<HTMLElement>('[role="dialog"][aria-labelledby="pp-t"]'));
    expect(must(dlg.querySelector("h2")).textContent).toBe("Pass “Notes”");
    const picked = [...dlg.querySelectorAll<HTMLLabelElement>(".sl-opt")].filter((l) => l.querySelector("input")?.checked).map((l) => l.textContent);
    expect(picked).toEqual(["Client Birch"]);
    expect(must(passDialogFor.value).params).toEqual({ note: "venues" });

    const hand = [...dlg.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Hand across");
    expect(must(hand).disabled).toBe(false);
    act(() => { must(hand).click(); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(paper.value.passes).toHaveLength(1);
    expect(paper.value.passes[0]).toMatchObject({ mode: "lend", canEdit: false, holder: { userId: `room:${birch}`, name: "Client Birch" } });
    expect(savedApps(birch)).toEqual(["term", "notes"]);
    expect(onScreen()).toEqual(["agent", "notes"]);
  });

  it("Cancel after a drop leaves everything as it was", () => {
    act(() => { labPaper.value = true; });
    ptr(lift(notesId(), row(studio)), "pointerup", 160);
    const dlg = must(document.querySelector<HTMLElement>('[role="dialog"]'));
    const picked = [...dlg.querySelectorAll<HTMLLabelElement>(".sl-opt")].filter((l) => l.querySelector("input")?.checked).map((l) => l.textContent);
    expect(picked).toEqual(["Studio"]);
    act(() => { must([...dlg.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Cancel")).click(); });
    expect(passDialogFor.value).toBeNull();
    expect(paper.value.passes).toHaveLength(0);
    expect(savedApps(studio)).toEqual(["agent"]);
  });

  it("a pane lent into this room offers no target and opens nothing", () => {
    act(() => { labPaper.value = true; });
    const id = notesId();
    borrowed.value = new Map([[id, "pp_x"]]);
    expect(canPassByDrop(id)).toBe(false);
    const hd = lift(id, null);
    expect(row(birch).dataset.drop).toBeUndefined();
    expect(passByDrop(must(layout.value.items.find((i) => i.id === id)), birch)).toBe(false);
    ptr(hd, "pointerup", 160);
    expect(passDialogFor.value).toBeNull();
  });

  it("passByDrop refuses the room the window is in and a room that is gone", () => {
    act(() => { labPaper.value = true; });
    const it = must(layout.value.items.find((i) => i.appId === "notes"));
    expect(currentRoomId.value).toBe(research);
    expect(passByDrop(it, research)).toBe(false);
    expect(passByDrop(it, "rm_gone")).toBe(false);
    expect(passDialogFor.value).toBeNull();
    expect(passByDrop(it, birch)).toBe(true);
    expect(must(passDialogFor.value).to).toEqual({ roomId: birch });
  });
});

describe("the switch or the room changes while a pane is carried", () => {
  it("the lab going off mid-carry takes the marks away, and letting go over the row opens nothing and moves nothing", () => {
    act(() => { labPaper.value = true; });
    const id = notesId();
    const before = onScreen();
    const hd = lift(id, row(birch));
    expect(row(birch).dataset.ppDrop).toBe("hot");
    act(() => { labPaper.value = false; });
    expect(side.querySelector("[data-pp-drop]")).toBeNull();
    expect(row(birch).dataset.drop).toBeUndefined();
    // No move since: the pane engine still holds the row's key from before the switch went off.
    ptr(hd, "pointerup", 160);
    expect(passDialogFor.value).toBeNull();
    expect(paperHot.value).toBeNull();
    expect(onScreen()).toEqual(before);
    expect(paper.value.passes).toHaveLength(0);
  });

  it("a carry begun with the lab off is an ordinary one: a row is no place to drop until the switch is on", () => {
    const id = notesId();
    const before = onScreen();
    const hd = lift(id, row(birch));
    expect(side.querySelector("[data-pp-drop]")).toBeNull();
    expect(paperHot.value).toBeNull();
    ptr(hd, "pointerup", 160);
    expect(passDialogFor.value).toBeNull();
    expect(onScreen()).toEqual(before);
  });

  it("a room deleted while the pane is over its row opens nothing", () => {
    act(() => { labPaper.value = true; });
    const id = notesId();
    const before = onScreen();
    const hd = lift(id, row(birch));
    expect(paperHot.value).toBe(birch);
    act(() => { roomsState.value = { ...roomsState.value, rooms: roomsState.value.rooms.filter((r) => r.id !== birch) }; });
    ptr(hd, "pointerup", 160);
    expect(passDialogFor.value).toBeNull();
    expect(onScreen()).toEqual(before);
    expect(paper.value.passes).toHaveLength(0);
  });
});
