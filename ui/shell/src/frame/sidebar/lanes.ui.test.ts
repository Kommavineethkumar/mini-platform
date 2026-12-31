// @vitest-environment happy-dom
// Lanes (labs.lanes; Lanes.tsx, state/lanesStore.ts): the room you are in shown as named lanes. With the lab off Rooms is
// unchanged; with it on, the room's items can be sorted into lanes by key or by drag, each change has an Undo, the lanes are
// saved with the room, and opening a lane puts its items side by side without closing anything.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { columnSlots, type ViewItem } from "../../state/layout";
import { emptyHistory } from "../../state/layoutHistory";
import { labLanes, resetLabsForTest } from "../../state/labs";
import { addLaneTo, currentLanes, dropIntoLane, lanesPeek, moveItemToLane, openLane, peekedLanes, removeLaneWithUndo, setLanesShown, toggleLanes, togglePeek } from "../../state/lanesStore";
import { __resetRoomsForTests, currentRoom, flushRooms, leaveRoom, moveEntryToRoom, roomsKey, roomsState, saveAsRoom } from "../../state/roomsStore";
import { roomOfEntry, serializeRooms } from "../../state/rooms";
import { folded, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, contexts, focusedId, layout, layoutHistory, setLayout, sidebarCollapsed, swapItems, toasts, winW } from "../../state/store";
import { LANES_LIST, LANES_PREFIX, LANES_SHOW, lanesPaletteCommands, runLanesCommand } from "../lanesCommands";
import { sidebarCommand } from "./commands";
import { RoomsList } from "./Rooms";
import { RailLanes } from "./Lanes";
import { Sidebar } from "../Sidebar";
import { sbDrag } from "./dnd";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../../api/client", async (original) => {
  const m = await original<typeof import("../../api/client")>();
  const offline = () => Promise.reject(new Error("Offline sidebar fixture"));
  return { ...m, api: { ...m.api, surfaces: offline, coreSettings: offline, appUpdate: offline, updates: offline } };
});

/** The value, or a failed test that says what was missing (no non-null assertions: the Biome ratchet). */
function must<T>(v: T | null | undefined, what = "a value"): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}
const B = "dev.mini.browser";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: id, openedAt: 1000, ownerInstance: "b", ...extra });
const K = (id: string, appId = B) => keyOf({ appId, id });
const ROWS: SbEntry[] = [
  tab("Spec", { state: { active: true }, lastActiveAt: 5 }),
  tab("Queues", { lastActiveAt: 4 }),
  tab("Lunch", { lastActiveAt: 3 }),
  { appId: "notes", id: "n1", kind: "item", title: "Queue notes", lastActiveAt: 2 },
];
const START = { mode: 2 as const, items: [v("b", B), v("e", "editor")] };

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor"), app("notes", "Notes")];
  sidebarEntries.value = ROWS;
  folded.value = new Set();
  layout.value = START;
  focusedId.value = "b";
  toasts.value = [];
  sidebarLayout.value = "rooms";
  resetLabsForTest();
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); });

const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const press = (el: Element, key: string, o: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...o })); });
const lanes = () => [...root.querySelectorAll<HTMLElement>(".rm-lane")].map((l) => [l.querySelector(".rm-lane-name")?.textContent, [...l.querySelectorAll(".rm-chip .t")].map((t) => t.textContent)]);
const chip = (title: string) => must([...root.querySelectorAll<HTMLElement>(".rm-chip")].find((c) => c.querySelector(".t")?.textContent === title), title);
const toggle = () => root.querySelector<HTMLButtonElement>(".rm-lanes-tgl");
const lastToast = () => must(toasts.value.at(-1));
const PASCAL: Record<string, string> = { dragstart: "DragStart", dragover: "DragOver", dragleave: "DragLeave", dragend: "DragEnd", drop: "Drop" };
/** happy-dom has no `ondragstart` properties, so Preact listens for "DragStart" there (browsers get "dragstart"); as dnd.ui.test.ts. */
function drag(type: string, el: Element, clientX = 0) {
  const ev = new Event(`on${type}` in el ? type : must(PASCAL[type]), { bubbles: true, cancelable: true }) as DragEvent;
  const data = new Map<string, string>();
  Object.defineProperty(ev, "clientX", { value: clientX });
  Object.defineProperty(ev, "dataTransfer", { value: { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? "", effectAllowed: "", dropEffect: "" } });
  act(() => { el.dispatchEvent(ev); });
  return ev;
}
const roomId = () => must(currentRoom.value).id;
/** A room of the two panes on screen: it holds the three Browser tabs (the note is in no pane, so it is in the hallway). */
const saveRoom = () => must(saveAsRoom({ name: "Write" }));

/** Two different non-Browser panes, so opening this lane changes only their arrangement. */
function setUpTwoAppLane() {
  const initial = { mode: 2 as const, items: [v("e", "editor"), v("n", "notes")] };
  const note: SbEntry = { appId: "notes", id: "notes-row", kind: "item", title: "Notes", ownerInstance: "n" };
  const editor: SbEntry = { appId: "editor", id: "editor-row", kind: "item", title: "Editor", ownerInstance: "e" };
  layout.value = initial;
  focusedId.value = "e";
  sidebarEntries.value = [note, editor];
  saveRoom();
  setLanesShown(roomId(), true);
  for (const row of [note, editor]) {
    moveEntryToRoom(row, roomId());
    moveItemToLane(roomId(), row, "ln2");
  }
  toasts.value = [];
  layoutHistory.value = emptyHistory;
  draw();
  return initial;
}
const openDoing = () => act(() => must(root.querySelector<HTMLButtonElement>('[aria-label="Open Doing: its items side by side"]')).click());
const visibleIds = () => columnSlots(layout.value, layout.value.mode).map((c) => c?.id);

describe("with the lab off", () => {
  it("Rooms is unchanged, even for a room that was shown as lanes", () => {
    saveRoom();
    labLanes.value = true;
    setLanesShown(roomId(), true);
    labLanes.value = false;
    draw();
    expect(toggle()).toBeNull();
    expect(root.querySelector(".rm-lanes")).toBeNull();
    expect(root.querySelector(".rm-tabs")).not.toBeNull();
    // Nothing can change the lanes while it is off.
    expect(toggleLanes(roomId())).toBe(false);
    expect(lanesPaletteCommands()).toEqual([]);
    expect(runLanesCommand(LANES_SHOW)).toBe(false);
  });
});

describe("with the lab on", () => {
  beforeEach(() => { labLanes.value = true; });

  it("Lanes beside the room's name shows the room in Reading, Doing and Waiting, and back as a list", () => {
    saveRoom();
    draw();
    expect(must(toggle()).getAttribute("aria-pressed")).toBe("false");
    act(() => must(toggle()).click());
    expect(must(toggle()).getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector(".rm-tabs")).toBeNull();
    expect(lanes()).toEqual([["Reading", ["Spec", "Queues", "Lunch"]], ["Doing", []], ["Waiting", []]]);
    expect(root.querySelector('.rm-lanes[aria-label="Write in lanes"]')).not.toBeNull();
    expect(root.querySelector(".rm-lane-empty")?.textContent).toBe("Drag items here");
    // One chip is the tab stop, the rest are reached with the arrows.
    expect([...root.querySelectorAll<HTMLButtonElement>(".rm-chip-b")].map((b) => b.tabIndex)).toEqual([0, -1, -1]);
    act(() => must(toggle()).click());
    expect(root.querySelector(".rm-lanes")).toBeNull();
    expect(root.querySelector(".rm-tabs")).not.toBeNull();
    // The lanes are kept for next time.
    expect(must(currentRoom.value).lanes?.on).toBe(false);
    expect(must(currentRoom.value).lanes?.lanes).toHaveLength(3);
  });

  it("Alt+Down moves an item to the next lane, with Undo, and saves it with the room on this device", () => {
    saveRoom();
    setLanesShown(roomId(), true);
    draw();
    const b = must(chip("Queues").querySelector<HTMLButtonElement>(".rm-chip-b"));
    b.focus();
    press(b, "ArrowDown", { altKey: true });
    expect(lanes()).toEqual([["Reading", ["Spec", "Lunch"]], ["Doing", ["Queues"]], ["Waiting", []]]);
    expect(chip("Queues").hasAttribute("data-landed")).toBe(true);
    expect(lastToast().text).toBe("Moved Queues to Doing.");
    flushRooms();
    const stored = JSON.parse(must(localStorage.getItem(roomsKey(""))));
    expect(stored.rooms[0].lanes.lanes[1]).toEqual({ id: "ln2", name: "Doing", keys: [K("Queues")] });
    // Nothing was opened or closed: the panes are as they were.
    expect(layout.value).toEqual(START);
    expect(sidebarCommand).not.toHaveBeenCalled();
    act(() => lastToast().onAction?.());
    expect(lanes()).toEqual([["Reading", ["Spec", "Queues", "Lunch"]], ["Doing", []], ["Waiting", []]]);
  });

  it("a toast's Undo still on screen does nothing once the lab is turned off", () => {
    saveRoom();
    setLanesShown(roomId(), true);
    moveItemToLane(roomId(), must(ROWS[1]), "ln2");
    const undo = lastToast();
    const moved = JSON.stringify(must(currentRoom.value).lanes);
    labLanes.value = false;
    act(() => undo.onAction?.());
    expect(JSON.stringify(must(currentRoom.value).lanes)).toBe(moved);
  });

  it("Undo leaves a later change alone", () => {
    saveRoom();
    setLanesShown(roomId(), true);
    moveItemToLane(roomId(), must(ROWS[1]), "ln2");
    const undo = lastToast();
    moveItemToLane(roomId(), must(ROWS[2]), "ln3");
    act(() => undo.onAction?.());
    expect(must(currentLanes.value).groups.map((g) => g.rows.map((r) => r.entry.id))).toEqual([["Spec"], ["Queues"], ["Lunch"]]);
  });

  it("Alt+Left and Alt+Right move within a lane; the arrows move focus between items and lanes", () => {
    saveRoom();
    setLanesShown(roomId(), true);
    moveItemToLane(roomId(), must(ROWS[2]), "ln2");
    draw();
    const first = must(chip("Spec").querySelector<HTMLButtonElement>(".rm-chip-b"));
    first.focus();
    press(first, "ArrowRight", { altKey: true });
    expect(lanes()[0]).toEqual(["Reading", ["Queues", "Spec"]]);
    press(must(chip("Spec").querySelector(".rm-chip-b")), "ArrowRight", { altKey: true });
    expect(lanes()[0]).toEqual(["Reading", ["Queues", "Spec"]]);
    press(must(chip("Spec").querySelector(".rm-chip-b")), "ArrowUp", { altKey: true });
    expect(lanes()[0]).toEqual(["Reading", ["Queues", "Spec"]]);
    // Moving within a lane gives no toast; the arrows without Alt change nothing in the lanes.
    expect(toasts.value).toHaveLength(1);
    press(must(chip("Queues").querySelector(".rm-chip-b")), "ArrowDown");
    press(must(chip("Queues").querySelector(".rm-chip-b")), "ArrowRight");
    expect(lanes()).toEqual([["Reading", ["Queues", "Spec"]], ["Doing", ["Lunch"]], ["Waiting", []]]);
  });

  it("a chip dragged onto another lane lands there", () => {
    saveRoom();
    setLanesShown(roomId(), true);
    draw();
    drag("dragstart", chip("Lunch"));
    const waiting = must(root.querySelectorAll<HTMLElement>(".rm-lane")[2]);
    drag("dragover", waiting);
    expect(waiting.hasAttribute("data-over")).toBe(true);
    drag("drop", waiting);
    expect(lanes()).toEqual([["Reading", ["Spec", "Queues"]], ["Doing", []], ["Waiting", ["Lunch"]]]);
    expect(waiting.hasAttribute("data-over")).toBe(false);
    expect(lastToast().text).toBe("Moved Lunch to Waiting.");
  });

  it("a chip dropped on the left half of another chip lands before it", () => {
    saveRoom();
    setLanesShown(roomId(), true);
    draw();
    drag("dragstart", chip("Lunch"));
    const spec = chip("Spec");
    spec.getBoundingClientRect = () => ({ left: 0, width: 100, top: 0, height: 24, right: 100, bottom: 24, x: 0, y: 0, toJSON: () => ({}) });
    drag("dragover", spec, 10);
    expect(spec.getAttribute("data-drop")).toBe("before");
    drag("drop", spec, 10);
    expect(lanes()[0]).toEqual(["Reading", ["Lunch", "Spec", "Queues"]]);
  });

  it("a lane can be renamed (F2), added and removed with Undo; the last one stays", () => {
    saveRoom();
    setLanesShown(roomId(), true);
    moveItemToLane(roomId(), must(ROWS[0]), "ln2");
    draw();
    const name = must(root.querySelectorAll<HTMLButtonElement>(".rm-lane-name")[1]);
    press(name, "F2");
    const field = must(root.querySelector<HTMLInputElement>(".rm-lane-rename"));
    expect(document.activeElement).toBe(field);
    act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true })); });
    expect(root.querySelector(".rm-lane-rename")).toBe(field);
    act(() => { field.value = "Making"; field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(must(lanes()[1])[0]).toBe("Making");
    act(() => must(root.querySelector<HTMLButtonElement>(".rm-lane-add")).click());
    expect(root.querySelector<HTMLInputElement>(".rm-lane-rename")?.value).toBe("Lane 4");
    act(() => { must(root.querySelector<HTMLInputElement>(".rm-lane-rename")).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(lanes().map((l) => l[0])).toEqual(["Reading", "Making", "Waiting", "Lane 4"]);
    act(() => { removeLaneWithUndo(roomId(), "ln2"); });
    expect(lanes()).toEqual([["Reading", ["Spec", "Queues", "Lunch"]], ["Waiting", []], ["Lane 4", []]]);
    expect(lastToast().text).toBe("Removed Making. Its items are in Reading.");
    act(() => lastToast().onAction?.());
    expect(lanes()[1]).toEqual(["Making", ["Spec"]]);
    for (const id of ["ln1", "ln2", "ln3"]) act(() => { removeLaneWithUndo(roomId(), id); });
    expect(lanes().map((l) => l[0])).toEqual(["Lane 4"]);
    expect(removeLaneWithUndo(roomId(), "ln4")).toBe(false);
    expect(addLaneTo(roomId())).toBe("ln5");
  });

  it("a private tab is never placed in a lane", () => {
    sidebarEntries.value = [...ROWS, tab("Secret", { private: true, lastActiveAt: 9 })];
    saveRoom();
    setLanesShown(roomId(), true);
    expect(moveItemToLane(roomId(), must(sidebarEntries.value.at(-1)), "ln2")).toBe(false);
    expect(must(must(currentRoom.value).lanes).lanes.every((l) => !l.keys.includes(K("Secret")))).toBe(true);
  });

  it("Open puts a lane's items side by side, closes nothing, and Undo puts the panes back", () => {
    saveRoom();
    setLanesShown(roomId(), true);
    moveItemToLane(roomId(), must(ROWS[0]), "ln2");
    moveItemToLane(roomId(), must(ROWS[1]), "ln2");
    draw();
    const open = root.querySelectorAll<HTMLButtonElement>(".rm-lane-open");
    expect([...open].map((b) => b.disabled)).toEqual([false, false, true]);
    act(() => must(open[1]).click());
    const cols = columnSlots(layout.value, layout.value.mode).map((c) => must(c));
    expect(layout.value.mode).toBe(2);
    // Spec keeps its own Browser view; Queues moves into a new one beside it. The Editor stays open as a hidden column.
    expect(must(cols[0]).id).toBe("b");
    expect(must(cols[1]).appId).toBe(B);
    expect(must(cols[1]).params).toEqual({ tabId: "Queues", adoptFrom: "b", moveTab: true });
    expect(layout.value.items.some((i) => i.id === "e" && i.slot === "pane")).toBe(true);
    expect(vi.mocked(sidebarCommand).mock.calls.map((c) => [c[0].id, c[1]])).toEqual([["Spec", "activate"]]);
    expect(lastToast().text).toBe("Doing side by side: Spec and Queues.");
    act(() => lastToast().onAction?.());
    expect(layout.value).toEqual(START);
  });

  it("opening the same arrangement again focuses and activates, without taking the first Open's Undo", () => {
    const initial = setUpTwoAppLane();
    openDoing();
    const opened = layout.value;
    expect(visibleIds()).toEqual(["n", "e"]);
    const originalUndo = must(lastToast().onAction);
    const firstStep = layoutHistory.value;
    expect(firstStep.past).toEqual([initial]);

    focusedId.value = "e";
    openDoing();
    expect(focusedId.value).toBe("n");
    expect(vi.mocked(sidebarCommand).mock.calls.map(([e, action]) => [e.id, action])).toEqual([
      ["notes-row", "activate"], ["editor-row", "activate"], ["notes-row", "activate"], ["editor-row", "activate"],
    ]);
    expect(layout.value).toEqual(opened);
    expect(layoutHistory.value).toBe(firstStep);
    expect(lastToast().action).toBeUndefined();

    act(originalUndo);
    expect(layout.value).toEqual(initial);
    const afterUndo = layoutHistory.value;
    expect(afterUndo.past).toEqual([]);
    act(originalUndo);
    expect(layout.value).toEqual(initial);
    expect(layoutHistory.value).toBe(afterUndo);
  });

  it("the original Open toast does not undo newer swaps that returned the same visible panes", () => {
    setUpTwoAppLane();
    openDoing();
    expect(visibleIds()).toEqual(["n", "e"]);
    const originalUndo = must(lastToast().onAction);
    act(() => swapItems(0, 1));
    expect(visibleIds()).toEqual(["e", "n"]);
    act(() => swapItems(0, 1));
    expect(visibleIds()).toEqual(["n", "e"]);
    const latest = layout.value;
    const latestHistory = layoutHistory.value;

    act(originalUndo);
    expect(layout.value).toBe(latest);
    expect(layoutHistory.value).toBe(latestHistory);
  });

  it("does not offer the Undo of an existing history step when history dedupes the lane's arrangement", () => {
    const initial = setUpTwoAppLane();
    const previous = { past: [initial] };
    layoutHistory.value = previous;
    openDoing();
    expect(visibleIds()).toEqual(["n", "e"]);
    expect(layoutHistory.value).toBe(previous);
    expect(lastToast().action).toBeUndefined();
  });

  it("the Open toast does not undo a later resize with the same history and visible panes", () => {
    setUpTwoAppLane();
    openDoing();
    const undo = must(lastToast().onAction);
    const history = layoutHistory.value;
    const opened = layout.value;
    const resized = { ...opened, items: opened.items.map((item) => (item.id === "n" ? { ...item, size: 0.6 } : item)) };
    act(() => setLayout(resized));
    expect(visibleIds()).toEqual(["n", "e"]);
    expect(layoutHistory.value).toBe(history);

    act(undo);
    expect(layout.value).toBe(resized);
    expect(layoutHistory.value).toBe(history);
  });

  it("the Open toast belongs to the room, even if leaving keeps its panes on screen", () => {
    setUpTwoAppLane();
    openDoing();
    const undo = must(lastToast().onAction);
    const opened = layout.value;
    const history = layoutHistory.value;
    act(leaveRoom);
    expect(currentRoom.value).toBeNull();
    expect(layout.value).toBe(opened);

    act(undo);
    expect(layout.value).toBe(opened);
    expect(layoutHistory.value).toBe(history);
  });

  it("Open shows only as many items as the window has panes for, and says how many stayed", () => {
    saveRoom();
    setLanesShown(roomId(), true);
    winW.value = 700;
    expect(openLane(roomId(), "ln1")).toBe(true);
    expect(layout.value.mode).toBe(1);
    expect(lastToast().text).toBe("Reading: Spec. 2 more items stay in the lane.");
    expect(openLane(roomId(), "ln3")).toBe(false);
  });

  it("the palette offers lanes for the room you are in, and nothing outside a room", () => {
    expect(lanesPaletteCommands()).toEqual([]);
    saveRoom();
    // Lanes by pane (flow TAB-19) adds its own two rows while the room is a list.
    expect(lanesPaletteCommands().map((r) => r.title)).toEqual(["Show this room as lanes", "Show this room by pane", "Zip the pane lanes"]);
    expect(runLanesCommand(LANES_SHOW)).toBe(true);
    expect(must(currentRoom.value).lanes?.on).toBe(true);
    expect(lanesPaletteCommands().map((r) => r.title)).toEqual(["Show this room as a list", "Open lane: Reading", "Add a lane"]);
    expect(runLanesCommand(`${LANES_PREFIX}ln1`)).toBe(true);
    expect(layout.value.mode).toBe(3);
    expect(runLanesCommand(`${LANES_PREFIX}nope`)).toBe(false);
    expect(runLanesCommand(LANES_LIST)).toBe(true);
    expect(must(currentRoom.value).lanes?.on).toBe(false);
  });

  it("turns its motion off under reduced motion unless the person chose full motion", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "lanes.css"), "utf8");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion="full"\]\) \.rm-lanes, :root:not\(\[data-motion="full"\]\) \.rm-chip\[data-landed\] \.rm-chip-b \{ animation: none; \}/);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.rm-lanes \{ --dur-layout: 1ms; \}/);
  });
});

describe("a room you are not in, as lanes (read only)", () => {
  beforeEach(() => { labLanes.value = true; });
  /** Write (the three Browser tabs, Lunch in Waiting), then a second room, Mail, which is where you are. */
  const twoRooms = () => {
    const w = saveRoom();
    setLanesShown(w.id, true);
    moveItemToLane(w.id, must(ROWS[2]), "ln3");
    setLanesShown(w.id, false);
    layout.value = { mode: 1, items: [v("e", "editor")] };
    focusedId.value = "e";
    const m = must(saveAsRoom({ name: "Mail" }));
    toasts.value = [];
    return { w: must(roomsState.value.rooms.find((r) => r.id === w.id)), m };
  };
  const peekLanes = () => [...root.querySelectorAll<HTMLElement>(".rm-peek .rm-lane")].map((l) => [l.querySelector(".rm-lane-name")?.textContent, [...l.querySelectorAll(".rm-chip .t")].map((t) => t.textContent)]);

  it("L on a room's row shows its lanes, read only, from what the room keeps; Escape hides it", () => {
    const { w } = twoRooms();
    draw();
    expect(root.querySelector(".rm-peek")).toBeNull();
    const row = must(root.querySelector<HTMLElement>(`[data-room-row="${w.id}"]`));
    press(row, "l");
    expect(lanesPeek.value).toBe(w.id);
    expect(must(root.querySelector(".rm-peek")).getAttribute("aria-label")).toBe("Write in lanes, read only");
    expect(peekLanes()).toEqual([["Reading", ["Spec", "Queues"]], ["Doing", []], ["Waiting", ["Lunch"]]]);
    expect(root.querySelector(".rm-peek-sub")?.textContent).toBe("3 open, 0 not open. Pressing one enters Write first.");
    // Read only: nothing to open side by side, no lane menu, no renaming, nothing to drag.
    expect(root.querySelector(".rm-peek .rm-lane-open, .rm-peek .rm-lane-more, .rm-peek .rm-lane-add, .rm-peek button.rm-lane-name")).toBeNull();
    expect(root.querySelector(".rm-peek [draggable]")).toBeNull();
    // One item is the tab stop; the arrows move on.
    const chips = [...root.querySelectorAll<HTMLButtonElement>(".rm-peek .rm-chip-b")];
    expect(chips.map((b) => b.tabIndex)).toEqual([0, -1, -1]);
    expect(must(chips[2]).getAttribute("aria-label")).toBe("Lunch, in Waiting, was in the left pane. Enters Write");
    press(must(chips[0]), "Escape");
    expect(root.querySelector(".rm-peek")).toBeNull();
    // Looking changed nothing: no toast, no change to the room, the screen as it was.
    expect(toasts.value).toEqual([]);
    expect(must(roomsState.value.rooms.find((r) => r.id === w.id)).lanes).toEqual(w.lanes);
    expect(layout.value).toEqual({ mode: 1, items: [v("e", "editor")] });
  });

  it.each(["preview", "queued Done", "queued Done across a round trip"] as const)("keeps %s in its own workspace when room ids match", (scenario) => {
    const previous = contexts.peek();
    const a = "local:peek-a", b = "local:peek-b";
    const space = (workspace: string) => ({ local: [{ id: a, name: "A" }, { id: b, name: "B" }], accounts: [], active: { workspace } });
    const switchTo = (workspace: string) => act(() => { contexts.value = space(workspace); });
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const flushFrames = () => act(() => { for (const frame of frames.splice(0)) frame(0); });
    try {
      switchTo(a);
      __resetRoomsForTests(a);
      const { w } = twoRooms();
      flushRooms();
      const saved = roomsState.peek(), arrangement = layout.peek();
      localStorage.setItem(roomsKey(b), serializeRooms({
        ...saved, rooms: saved.rooms.map(r => r.id === w.id ? { ...r, name: "Other Write" } : r),
      }));
      draw();
      flushFrames();
      const row = () => must(root.querySelector<HTMLElement>(`[data-room-row="${w.id}"]`));
      const open = () => {
        row().focus();
        press(row(), "l");
        expect(lanesPeek.peek()).toBe(w.id);
        expect(root.querySelector(".rm-peek")?.getAttribute("aria-label")).toBe("Write in lanes, read only");
      };
      // A normal Escape still returns to its own room's row without editing its arrangement.
      open();
      const chip = must(root.querySelector<HTMLElement>(".rm-peek .rm-chip-b"));
      chip.focus();
      press(chip, "Escape");
      flushFrames();
      expect(document.activeElement).toBe(row());
      expect(roomsState.peek()).toBe(saved);
      expect(layout.peek()).toBe(arrangement);

      open();
      if (scenario !== "preview") {
        const done = must(root.querySelector<HTMLButtonElement>('.rm-peek button[aria-label^="Done"]'));
        done.focus();
        act(() => done.click());
        expect(lanesPeek.peek()).toBeNull();
      }
      if (scenario === "queued Done across a round trip") {
        act(() => { contexts.value = space(b); contexts.value = space(a); });
      } else {
        switchTo(b);
      }
      // The destination actually contains a different room with the same id: it isn't a missing-row case.
      expect(row().textContent).toContain(scenario === "queued Done across a round trip" ? "Write" : "Other Write");
      (document.activeElement as HTMLElement | null)?.blur();
      flushFrames();
      expect(lanesPeek.peek()).toBeNull();
      expect(root.querySelector(".rm-peek")).toBeNull();
      expect(document.activeElement).not.toBe(row());
      if (scenario === "preview") {
        switchTo(a);
        expect(root.querySelector(".rm-peek")).toBeNull();
      }
    } finally {
      act(() => { contexts.value = previous; });
      vi.unstubAllGlobals();
    }
  });

  it("moves Peek chip focus immediately without reclaiming it from another control", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const elsewhere = document.createElement("button");
    elsewhere.textContent = "Outside Rooms";
    document.body.append(elsewhere);
    try {
      const { w } = twoRooms();
      draw();
      const row = must(root.querySelector<HTMLElement>(`[data-room-row="${w.id}"]`));
      press(row, "l");
      const [first, second] = root.querySelectorAll<HTMLButtonElement>(".rm-peek .rm-chip-b");
      must(first).focus();
      press(must(first), "ArrowRight");
      expect(document.activeElement).toBe(second);
      expect(second?.tabIndex).toBe(0);
      elsewhere.focus();
      act(() => { for (const frame of frames.splice(0)) frame(0); });
      expect(document.activeElement).toBe(elsewhere);
    } finally {
      elsewhere.remove();
      vi.unstubAllGlobals();
    }
  });

  it("an item that is not open is listed by the title the room saved, dimmed, and the gaps are said", () => {
    const { w } = twoRooms();
    sidebarEntries.value = ROWS.filter((e) => e.id !== "Queues");
    togglePeek(w.id);
    draw();
    expect(peekLanes()).toEqual([["Reading", ["Spec", "Queues"]], ["Doing", []], ["Waiting", ["Lunch"]]]);
    const q = must([...root.querySelectorAll<HTMLElement>(".rm-peek .rm-chip")].find((c) => c.textContent === "Queues"));
    expect(q.hasAttribute("data-closed")).toBe(true);
    expect(q.querySelector("button")?.getAttribute("aria-label")).toBe("Queues, in Reading, not open, was in the left pane. Enters Write");
    expect(root.querySelector(".rm-peek-sub")?.textContent).toBe("2 open, 1 not open. Pressing one enters Write first.");
    // A room never shown as lanes: everything in the first lane, and it says so.
    leaveRoom();
    togglePeek(must(roomsState.value.rooms.find((r) => r.name === "Mail")).id);
    draw();
    expect([...root.querySelectorAll(".rm-peek-missing li")].map((li) => li.textContent)).toContain("This room has not been sorted into lanes yet, so everything is in Reading.");
  });

  it("pressing an item enters the room first, then shows the item", () => {
    const { w } = twoRooms();
    togglePeek(w.id);
    draw();
    const lunch = must([...root.querySelectorAll<HTMLButtonElement>(".rm-peek .rm-chip-b")].find((b) => b.textContent === "Lunch"));
    act(() => lunch.click());
    expect(must(currentRoom.value).id).toBe(w.id);
    // Its arrangement is back on screen: the Browser beside the Editor.
    expect(layout.value.items.filter((i) => i.slot === "pane").map((i) => i.appId).sort()).toEqual([B, "editor"]);
    expect(vi.mocked(sidebarCommand).mock.calls.map((c) => [c[0].id, c[1]])).toEqual([["Lunch", "activate"]]);
    // In the room now: the read-only lanes are gone.
    expect(lanesPeek.value).toBeNull();
    expect(root.querySelector(".rm-peek")).toBeNull();
  });

  it("the row menu offers it, and with the lab off there is nothing", () => {
    const { w } = twoRooms();
    draw();
    const row = must(root.querySelector<HTMLElement>(`[data-room-row="${w.id}"]`));
    act(() => { row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 5, clientY: 5 })); });
    const item = must([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((m) => m.textContent?.includes("Show its lanes")));
    act(() => item.click());
    expect(lanesPeek.value).toBe(w.id);
    // The room you are in is never peeked (its own lanes are above).
    expect(togglePeek(must(currentRoom.value).id)).toBe(false);
    labLanes.value = false;
    expect(lanesPeek.value).toBeNull();
    expect(peekedLanes.value).toBeNull();
    expect(togglePeek(w.id)).toBe(false);
    draw();
    press(row, "l");
    expect(root.querySelector(".rm-peek")).toBeNull();
  });
});

describe("a hallway tab dropped onto a lane", () => {
  beforeEach(() => { labLanes.value = true; });
  const RECIPES = tab("Recipes", { ownerInstance: "x", lastActiveAt: 1 });
  const withHallway = () => {
    sidebarEntries.value = [...ROWS, RECIPES];
    saveRoom();
    setLanesShown(roomId(), true);
    toasts.value = [];
  };

  it("goes into the room and that lane in one move, with one Undo for both", () => {
    withHallway();
    draw();
    const row = must(root.querySelector<HTMLElement>(`.rm-hall [data-entry="${CSS.escape(K("Recipes"))}"]`));
    drag("dragstart", row);
    const doing = must(root.querySelectorAll<HTMLElement>(".rm-lane")[1]);
    const over = drag("dragover", doing);
    expect(over.defaultPrevented).toBe(true);
    expect(doing.hasAttribute("data-over")).toBe(true);
    drag("drop", doing);
    expect(sbDrag.value).toBeNull();
    expect(lanes()).toEqual([["Reading", ["Spec", "Queues", "Lunch"]], ["Doing", ["Recipes"]], ["Waiting", []]]);
    expect(must(roomOfEntry(roomsState.value.rooms, RECIPES)).id).toBe(roomId());
    expect(root.querySelector(`.rm-hall [data-entry="${CSS.escape(K("Recipes"))}"]`)).toBeNull();
    expect(toasts.value.map((t) => t.text)).toEqual(["Moved Recipes to Write, Doing."]);
    // Nothing opened or closed.
    expect(layout.value).toEqual(START);
    act(() => lastToast().onAction?.());
    expect(roomOfEntry(roomsState.value.rooms, RECIPES)).toBeNull();
    expect(lanes()).toEqual([["Reading", ["Spec", "Queues", "Lunch"]], ["Doing", []], ["Waiting", []]]);
    expect(must(currentRoom.value).lanes?.lanes.every((l) => !l.keys.includes(K("Recipes")))).toBe(true);
  });

  it("is the same as dropping it on the room and then moving it", () => {
    withHallway();
    expect(dropIntoLane(roomId(), RECIPES, "ln3")).toBe(true);
    const pick = () => { const r = must(currentRoom.value); return JSON.stringify({ lanes: r.lanes, members: r.members.map(({ appId, id, title }) => ({ appId, id, title })) }); };
    const one = pick();
    act(() => lastToast().onAction?.());
    expect(roomOfEntry(roomsState.value.rooms, RECIPES)).toBeNull();
    // The two steps by hand: dropped on the room's row (moveEntryToRoom), then moved to the lane.
    moveEntryToRoom(RECIPES, roomId());
    moveItemToLane(roomId(), RECIPES, "ln3");
    expect(pick()).toBe(one);
  });

  it("Undo leaves a later change alone; a private tab is refused; with the lab off nothing happens", () => {
    withHallway();
    dropIntoLane(roomId(), RECIPES, "ln2");
    const undo = lastToast();
    moveItemToLane(roomId(), must(ROWS[0]), "ln3");
    act(() => undo.onAction?.());
    expect(must(roomOfEntry(roomsState.value.rooms, RECIPES)).id).toBe(roomId());
    const secret = tab("Secret", { private: true, ownerInstance: "x" });
    expect(dropIntoLane(roomId(), secret, "ln2")).toBe(false);
    expect(roomOfEntry(roomsState.value.rooms, secret)).toBeNull();
    labLanes.value = false;
    expect(dropIntoLane(roomId(), tab("Other", { ownerInstance: "x" }), "ln2")).toBe(false);
  });

  it("an item already in the room only changes lane", () => {
    withHallway();
    expect(dropIntoLane(roomId(), must(ROWS[1]), "ln2")).toBe(true);
    expect(lastToast().text).toBe("Moved Queues to Doing.");
  });
});

describe("the rail (the sidebar collapsed, as Dusk sets it)", () => {
  beforeEach(() => { labLanes.value = true; });
  const RECIPES = tab("Recipes", { ownerInstance: "x", lastActiveAt: 1 });
  const rail = (rest: SbEntry[]) => act(() => render(h(RailLanes, { rest, button: (e: SbEntry) => h("button", { key: keyOf(e), class: "app-btn", "aria-label": e.title }) }), root));
  const groups = () => [...root.querySelectorAll<HTMLElement>(".rm-rail-lane")].map((g) => [g.querySelector(".rm-rail-name")?.textContent, [...g.querySelectorAll(".app-btn")].map((b) => b.getAttribute("aria-label"))]);

  it("shows the room's lanes compactly (empty ones left out), then the other tabs", () => {
    sidebarEntries.value = [...ROWS, RECIPES];
    saveRoom();
    setLanesShown(roomId(), true);
    moveItemToLane(roomId(), must(ROWS[2]), "ln3");
    rail(sidebarEntries.value.filter((e) => e.kind === "tab"));
    expect(groups()).toEqual([["Reading", ["Spec", "Queues"]], ["Waiting", ["Lunch"]], ["Other", ["Recipes"]]]);
    expect([...root.querySelectorAll(".rm-rail-lane")].map((g) => g.getAttribute("aria-label"))).toEqual(["Write, Reading, 2 items", "Write, Waiting, 1 item", "Not in Write, 1 tab"]);
  });

  it("draws nothing when the room is not shown as lanes, or the lab is off", () => {
    saveRoom();
    rail(ROWS);
    expect(root.innerHTML).toBe("");
    setLanesShown(roomId(), true);
    labLanes.value = false;
    rail(ROWS);
    expect(root.innerHTML).toBe("");
  });

  it("the sidebar's rail draws them in place of its flat list of tabs", () => {
    sidebarEntries.value = [...ROWS, RECIPES];
    saveRoom();
    sidebarCollapsed.value = true;
    try {
      act(() => render(h(Sidebar as never, {}), root));
      const list = () => [...root.querySelectorAll(".sidebar.rail .sb-scroll .app-btn")].map((b) => b.getAttribute("aria-label"));
      expect(root.querySelector(".rm-rail-lane")).toBeNull();
      expect(list()).toEqual(["Spec", "Queues", "Lunch", "Recipes"]);
      act(() => { setLanesShown(roomId(), true); moveItemToLane(roomId(), must(ROWS[0]), "ln2"); });
      expect(groups()).toEqual([["Reading", ["Queues", "Lunch"]], ["Doing", ["Spec"]], ["Other", ["Recipes"]]]);
      // Every tab is still there, and still opens with a press.
      act(() => must(root.querySelector<HTMLButtonElement>('.rm-rail-lane[data-lane="ln2"] .app-btn')).click());
      expect(vi.mocked(sidebarCommand).mock.calls.map((c) => [c[0].id, c[1]])).toEqual([["Spec", "activate"]]);
      act(() => { labLanes.value = false; });
      expect(root.querySelector(".rm-rail-lane")).toBeNull();
      expect(list()).toEqual(["Spec", "Queues", "Lunch", "Recipes"]);
    } finally { sidebarCollapsed.value = false; }
  });
});

// Fail if fixture setup or a rendered panel unexpectedly tries to contact a host.
const offlineTransportAudit = vi.spyOn(globalThis, "fetch");
afterAll(() => {
  try { expect(offlineTransportAudit).not.toHaveBeenCalled(); }
  finally { offlineTransportAudit.mockRestore(); }
});
