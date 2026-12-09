// @vitest-environment happy-dom
// Lanes (labs.lanes; Lanes.tsx, state/lanesStore.ts): the room you are in shown as named lanes. With the lab off Rooms is
// unchanged; with it on, the room's items can be sorted into lanes by key or by drag, each change has an Undo, the lanes are
// saved with the room, and opening a lane puts its items side by side without closing anything.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { columnSlots, type ViewItem } from "../../state/layout";
import { labLanes, resetLabsForTest } from "../../state/labs";
import { addLaneTo, currentLanes, moveItemToLane, openLane, removeLaneWithUndo, setLanesShown, toggleLanes } from "../../state/lanesStore";
import { __resetRoomsForTests, currentRoom, flushRooms, roomsKey, saveAsRoom } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, toasts, winW } from "../../state/store";
import { LANES_LIST, LANES_PREFIX, LANES_SHOW, lanesPaletteCommands, runLanesCommand } from "../lanesCommands";
import { sidebarCommand } from "./commands";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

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
  setSidebarLayout("rooms", "window");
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
    expect(lanesPaletteCommands().map((r) => r.title)).toEqual(["Show this room as lanes"]);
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
