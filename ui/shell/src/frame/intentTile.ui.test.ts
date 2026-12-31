// @vitest-environment happy-dom
// Intent tiling (Labs), end to end in the shell: with the switch off there is no field, no palette row and nothing runs.
// On, the Arrange menu's field previews what the words would arrange (the because line, alternatives) without moving
// anything; Arrange puts the views in their panes in one undo step and closes nothing; Undo arrangement returns exactly
// what was on screen; a room's name enters the room; and reading the words never calls out.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { NOTES_APP, BROWSER_APP, TERMINAL_APP, AGENT_APP } from "../state/intentTile";
import { __resetIntentTileForTests, arrangeIntent, canUndoIntent, previewIntent, tileWhy, undoIntent } from "../state/intentTileStore";
import { labIntentTile } from "../state/labs";
import { protection } from "../state/lock";
import { columns, dockOf, type ShellLayout } from "../state/layout";
import { emptyHistory } from "../state/layoutHistory";
import { openList, resetOpenAppsForTest } from "../state/openApps";
import { emptyRooms, type Room } from "../state/rooms";
import { __resetRoomsForTests, CURRENT_KEY, currentRoomId, roomsState } from "../state/roomsStore";
import { apps, dockSpan, focusedId, layout, layoutHistory, maxPanes, swapItems, toasts, winW } from "../state/store";
import { runCommand } from "./commands";
import { IntentTileField, TILE_EXAMPLES } from "./IntentTile";
import { screenSig, TILE_FIELD_ID } from "../state/intentTile";
import { TILE_OPEN, TILE_UNDO, intentTilePaletteCommands, intentTilePaletteItems } from "./intentTileCommands";
import { LayoutGlyph, LayoutPicker } from "./LayoutPicker";
import { Toasts } from "./Overlays";

const app = (id: string, name: string, slots: string[] = ["pane"]) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots }] } }) as never;
const start: ShellLayout = { mode: 1, items: [{ id: "t1", appId: TERMINAL_APP, viewId: "main", slot: "pane" }] };
const launch: Room = {
  id: "rm_launch", name: "Launch brief", tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: 0, visits: [], createdAt: 0, updatedAt: 0,
  layout: { id: "rm_launch", name: "Launch brief", kind: "bundle", pinned: false, mode: 2, weights: [1, 1], panes: [{ col: 0, appId: NOTES_APP, viewId: "main" }, { col: 1, appId: BROWSER_APP, viewId: "main" }], createdAt: 0, updatedAt: 0 },
};

let root: HTMLElement;
const byText = (text: string) => [...root.querySelectorAll<HTMLElement>("button")].find((e) => e.textContent?.trim() === text);
const click = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
const field = () => root.querySelector<HTMLInputElement>(`#${TILE_FIELD_ID}`)!;
const nameOf = (el: Element) => document.getElementById(el.getAttribute("aria-labelledby") ?? "")?.textContent;
const type = (text: string) => act(() => { const f = field(); f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
const mount = (onDone = () => {}) => act(() => render(h(IntentTileField, { glyph: LayoutGlyph, onDone }), root));
const shown = () => columns(layout.value).slice(0, layout.value.mode).map((v) => v.appId);

function arrangeWords(text: string): string {
  const p = previewIntent(text);
  if (!p?.result.ok) throw new Error(`No plan for ${text}`);
  const { plan } = p.result;
  act(() => { expect(arrangeIntent(plan)).toBe(true); });
  return plan.because;
}

function drawToasts() {
  act(() => render(h(Toasts, {}), root));
  const stack = root.querySelector(".mini-toasts");
  if (!stack) throw new Error("Missing toast stack");
  act(() => { stack.dispatchEvent(new MouseEvent("mouseenter")); });
  expect(stack.classList.contains("open")).toBe(true);
}

function visibleUndo(text: string): HTMLButtonElement {
  const card = [...root.querySelectorAll(".mini-toast")].find((t) => t.querySelector(".tt")?.textContent === text);
  expect(card?.hasAttribute("inert")).toBe(false);
  const undo = [...(card?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === "Undo");
  if (!undo) throw new Error(`Missing Undo for ${text}`);
  return undo;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.removeItem(CURRENT_KEY);
  __resetIntentTileForTests();
  __resetRoomsForTests("");
  labIntentTile.value = false;
  toasts.value = [];
  winW.value = 1600;
  apps.value = [app(NOTES_APP, "Notes"), app(BROWSER_APP, "Browser"), app(TERMINAL_APP, "Terminal", ["pane", "dock"]), app(AGENT_APP, "Agent", ["pane", "dock"])];
  layout.value = start;
  focusedId.value = "t1";
  layoutHistory.value = emptyHistory;
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  __resetIntentTileForTests();
  __resetRoomsForTests("");
  labIntentTile.value = false;
  apps.value = [];
  vi.restoreAllMocks();
});

describe("with the lab off", () => {
  it("“compare these two” with one pane sets the app in front beside the one opened before it, and Undo puts one pane back", () => {
    labIntentTile.value = true;
    openList.value = [{ appId: BROWSER_APP, at: 5 }, { appId: NOTES_APP, at: 9 }, { appId: TERMINAL_APP, at: 12 }];
    arrangeWords("compare these two");
    expect(shown()).toEqual([TERMINAL_APP, NOTES_APP]);
    act(() => { expect(undoIntent()).toBe(true); });
    expect(shown()).toEqual([TERMINAL_APP]);
    resetOpenAppsForTest();
  });

  it("shows no field, offers no rows and arranges nothing", () => {
    mount();
    expect(root.querySelector(".it")).toBeNull();
    expect(previewIntent("notes and browser")).toBeNull();
    expect(intentTilePaletteItems("notes and browser")).toEqual([]);
    expect(intentTilePaletteCommands()).toEqual([]);
    expect(runCommand("intenttile:notes and browser")).toBe(false);
    expect(runCommand(TILE_UNDO)).toBe(false);
    expect(runCommand(TILE_OPEN)).toBe(false);
    labIntentTile.value = true;
    const p = previewIntent("notes and browser")!;
    labIntentTile.value = false;
    expect(p.result.ok && arrangeIntent(p.result.plan)).toBe(false);
    expect(layout.value).toBe(start);
  });
});

describe("with the lab on", () => {
  beforeEach(() => { labIntentTile.value = true; });

  it("the field has the heading's words as its name, not only an example that goes once you type", () => {
    mount();
    expect(nameOf(field())).toBe("Describe what you're about to do");
  });

  it("previews the arrangement and its because line without moving anything, and reads the words without calling out", () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    mount();
    // One pane is open: the two examples that would change the screen, not "compare these two" or "just this".
    expect(TILE_EXAMPLES.filter((x) => byText(x))).toEqual(["write while reading", "debug with agent below"]);
    type("write the reply while reading the thread");
    expect(root.querySelector(".it-because")?.textContent).toBe("Because “write” gives Notes the most space and “reading” keeps Browser beside it.");
    expect([...root.querySelectorAll(".it-why li")].map((li) => li.textContent)).toContain("Nothing was closed: Terminal stays open out of sight, and Undo arrangement brings the old desk back.");
    expect(root.querySelector(".it-glyph svg")).not.toBeNull();
    expect(byText("Arrange")?.hasAttribute("disabled")).toBe(false);
    expect(layout.value).toBe(start);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("with two panes open the other examples join in, and with nothing open the words say what is missing", () => {
    layout.value = { mode: 2, items: [{ id: "n1", appId: NOTES_APP, viewId: "main", slot: "pane", size: 2 }, { id: "b1", appId: BROWSER_APP, viewId: "main", slot: "pane" }] };
    focusedId.value = "n1";
    mount();
    expect(byText("compare these two")).toBeDefined();
    expect(byText("just this")).toBeDefined();
    act(() => { layout.value = { mode: 1, items: [] }; focusedId.value = null; });
    mount();
    expect(byText("compare these two")).toBeUndefined();
    type("compare these two");
    expect(root.querySelector(".it-miss")?.textContent).toBe("Nothing is open yet for “these” to mean. Open something first, or name it, like “write beside the browser”.");
  });

  it("speaks the reason in one live line that is there before you type, and only that line", () => {
    mount();
    const live = root.querySelector(".it [role=status]");
    expect(live?.textContent).toBe("");
    type("write the reply while reading the thread");
    expect(root.querySelector(".it [role=status]")).toBe(live);
    expect(live?.textContent).toBe("Because “write” gives Notes the most space and “reading” keeps Browser beside it.");
    expect(live?.querySelector("button, li")).toBeNull();
    expect(root.querySelectorAll(".it [role=status], .it [aria-live]")).toHaveLength(1);
    type("zorblax");
    expect(live?.textContent).toContain("Nothing open or installed matched “zorblax”");
  });

  it("the palette's row says where to go when the Arrange menu is not in view", () => {
    vi.useFakeTimers();
    try {
      expect(runCommand(TILE_OPEN)).toBe(true);
      vi.advanceTimersByTime(10);
      expect(toasts.value.at(-1)?.text).toBe("The Arrange menu is not in view here. Type what you're about to do in the command bar instead, like “write while reading”.");
    } finally { vi.useRealTimers(); }
  });

  it("Arrange sets the panes in one undo step, closes nothing, and Undo arrangement puts them back exactly", () => {
    const done = vi.fn();
    mount(done);
    type("write the reply while reading the thread");
    click(byText("Arrange"));
    expect(done).toHaveBeenCalled();
    expect(shown()).toEqual([NOTES_APP, BROWSER_APP]);
    expect(columns(layout.value).map((v) => v.id)).toContain("t1"); // kept as a hidden column
    expect(columns(layout.value)[0].size).toBe(2);
    expect(focusedId.value).toBe(columns(layout.value)[0].id);
    expect(toasts.value.at(-1)?.text).toBe("Because “write” gives Notes the most space and “reading” keeps Browser beside it.");
    expect(tileWhy.value?.because).toContain("“write” gives Notes");
    expect(canUndoIntent.value).toBe(true);
    expect(intentTilePaletteCommands().map((c) => c.name)).toEqual([TILE_OPEN, TILE_UNDO]);
    expect(runCommand(TILE_UNDO)).toBe(true);
    expect(layout.value).toEqual(start);
    expect(canUndoIntent.value).toBe(false);
  });

  it("with an empty field, says why the panes look like this and offers Undo arrangement", () => {
    const p = previewIntent("debug with agent below")!;
    // No editor here: "debug" finds the terminal that is open, and the agent goes to the dock.
    expect(p.result.ok && p.result.plan.because).toBe("Because “debug” puts Terminal on the whole stage and “below” puts Agent in the dock.");
    expect(p.result.ok && arrangeIntent(p.result.plan)).toBe(true);
    expect(dockOf(layout.value)?.appId).toBe(AGENT_APP);
    mount();
    expect(root.querySelector(".it-done .it-because")?.textContent).toContain("“below” puts Agent in the dock");
    click(byText("Undo arrangement"));
    expect(layout.value).toEqual(start);
    expect(root.querySelector(".it-done")).toBeNull();
  });

  it("an alternative changes the preview and is what Arrange applies", () => {
    mount();
    type("write the reply while reading the thread");
    click(byText("Even split"));
    expect(root.querySelector(".it-why li")?.textContent).toBe("You picked “Even split”. The lines below say what still holds.");
    click(byText("Arrange"));
    expect(columns(layout.value).slice(0, 2).map((v) => v.size)).toEqual([undefined, undefined]);
  });

  it("says when the panes already look like that, and when nothing matched", () => {
    mount();
    type("just the terminal");
    expect(root.querySelector(".it-because")?.textContent).toMatch(/^The panes already look like this\./);
    expect(byText("Arrange")?.hasAttribute("disabled")).toBe(true);
    type("zorblax");
    expect(root.querySelector(".it-miss")?.textContent).toContain("Nothing open or installed matched “zorblax”");
    expect(byText("Arrange")?.hasAttribute("disabled")).toBe(true);
  });

  it("Undo arrangement refuses once the panes were changed by hand", () => {
    const p = previewIntent("notes and browser")!;
    expect(p.result.ok && arrangeIntent(p.result.plan)).toBe(true);
    layout.value = { ...layout.value, mode: 1 };
    expect(canUndoIntent.value).toBe(false);
    expect(undoIntent()).toBe(false);
    expect(toasts.value.at(-1)?.text).toContain("Use Undo layout instead");
  });

  it("older visible Undo leaves the newer arrangement alone and its own Undo still works", () => {
    const firstReason = arrangeWords("notes and browser");
    const first = layout.value;
    expect(shown()).toEqual([NOTES_APP, BROWSER_APP]);
    const newestReason = arrangeWords("debug with agent below");
    const newest = layout.value;
    const newestHistory = layoutHistory.value;
    expect(dockOf(newest)?.appId).toBe(AGENT_APP);
    drawToasts();
    const oldUndo = visibleUndo(firstReason);
    expect(visibleUndo(newestReason)).not.toBe(oldUndo);

    click(oldUndo);
    expect(layout.value).toBe(newest);
    expect(layoutHistory.value).toBe(newestHistory);
    expect(canUndoIntent.value).toBe(true);
    click(visibleUndo(newestReason));
    expect(layout.value).toEqual(first);
    expect(canUndoIntent.value).toBe(false);
  });

  it("turning the Lab off makes its remaining Undo toast do nothing", () => {
    const reason = arrangeWords("notes and browser");
    const arranged = layout.value;
    const history = layoutHistory.value;
    drawToasts();
    act(() => { labIntentTile.value = false; });
    click(visibleUndo(reason));
    expect(layout.value).toBe(arranged);
    expect(layoutHistory.value).toBe(history);
  });

  it("does not Undo while the shell is locked (synthetic lock state)", () => {
    arrangeWords("notes and browser");
    const arranged = layout.value;
    const history = layoutHistory.value;
    const previous = protection.value;
    try {
      protection.value = { state: "locked" } as NonNullable<typeof protection.value>;
      expect(undoIntent()).toBe(false);
      expect(canUndoIntent.value).toBe(false);
      expect(layout.value).toBe(arranged);
      expect(layoutHistory.value).toBe(history);
    } finally { protection.value = previous; }
  });

  it("does not Undo the later swap when manual swaps end with Intent's identical screen", () => {
    const reason = arrangeWords("notes and browser");
    const sig = screenSig(layout.value, maxPanes.value);
    act(() => swapItems(0, 1));
    expect(shown()).toEqual([BROWSER_APP, NOTES_APP]);
    act(() => swapItems(0, 1));
    expect(screenSig(layout.value, maxPanes.value)).toBe(sig);
    const latest = layout.value;
    const history = layoutHistory.value;
    drawToasts();

    click(visibleUndo(reason));
    expect(layout.value).toBe(latest);
    expect(layoutHistory.value).toBe(history);
    expect(canUndoIntent.value).toBe(false);
  });

  it("keeps a later Dock under first column change that adds no history step", () => {
    const reason = arrangeWords("notes and browser and agent below");
    expect(shown()).toEqual([NOTES_APP, BROWSER_APP]);
    expect(dockOf(layout.value)?.appId).toBe(AGENT_APP);
    expect(layout.value.dockSpan).toBe("all");
    const sig = screenSig(layout.value, maxPanes.value);
    const history = layoutHistory.value;
    act(() => dockSpan("first")); // the Arrange menu's Dock under first column action
    const latest = layout.value;
    expect(latest.dockSpan).toBeUndefined();
    expect(screenSig(latest, maxPanes.value)).toBe(sig);
    expect(layoutHistory.value).toBe(history);
    drawToasts();

    click(visibleUndo(reason));
    expect(layout.value).toBe(latest);
    expect(layoutHistory.value).toBe(history);
    expect(canUndoIntent.value).toBe(false);
  });

  it("the named Room toast does not leave the Room or undo a later same-screen swap", () => {
    roomsState.value = { ...emptyRooms(), rooms: [launch] };
    const reason = arrangeWords("the launch brief room");
    expect(currentRoomId.value).toBe(launch.id);
    const sig = screenSig(layout.value, maxPanes.value);
    act(() => swapItems(0, 1));
    expect(shown()).toEqual([BROWSER_APP, NOTES_APP]);
    act(() => swapItems(0, 1));
    expect(screenSig(layout.value, maxPanes.value)).toBe(sig);
    const latest = layout.value;
    const history = layoutHistory.value;
    drawToasts();

    click(visibleUndo(reason));
    expect(currentRoomId.value).toBe(launch.id);
    expect(layout.value).toBe(latest);
    expect(layoutHistory.value).toBe(history);
    expect(canUndoIntent.value).toBe(false);
  });

  it("Undo arrangement still works for a named room that reopened only its available pane", () => {
    apps.value = apps.value.filter((a) => a.id !== BROWSER_APP);
    roomsState.value = { ...emptyRooms(), rooms: [launch] };
    arrangeWords("the launch brief room");
    expect(currentRoomId.value).toBe("rm_launch");
    expect(shown()).toEqual([NOTES_APP]);
    expect(runCommand(TILE_UNDO)).toBe(true);
    expect(currentRoomId.value).toBeNull();
    expect(layout.value).toEqual(start);
  });

  it("the palette offers strong sentences with their because line and runs them", () => {
    expect(intentTilePaletteItems("notes")).toEqual([]);
    expect(intentTilePaletteItems("just the terminal")).toEqual([]); // already on screen
    const [row] = intentTilePaletteItems("notes beside browser");
    expect(row?.title).toBe("Arrange for “notes beside browser”");
    expect(row?.sub).toBe("Because “notes” gives Notes the most space and “browser” keeps Browser beside it. Read on this device; nothing is closed.");
    expect(runCommand((row.data as { command: string }).command)).toBe(true);
    expect(shown()).toEqual([NOTES_APP, BROWSER_APP]);
  });

  it("the Arrange menu carries the field once the lab is on (loaded with the menu)", async () => {
    labIntentTile.value = false;
    act(() => render(h(LayoutPicker, { x: 0, y: 0, onClose: () => {} }), root));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(document.getElementById(TILE_FIELD_ID)).toBeNull();
    labIntentTile.value = true;
    for (let i = 0; i < 50 && !document.getElementById(TILE_FIELD_ID); i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(document.getElementById(TILE_FIELD_ID)).not.toBeNull();
  });

  it("a room's name enters the room, and Undo arrangement leaves it again", () => {
    roomsState.value = { ...emptyRooms(), rooms: [launch] };
    const p = previewIntent("the launch brief room")!;
    expect(p.result.ok && p.result.plan.kind).toBe("room");
    expect(p.result.ok && arrangeIntent(p.result.plan)).toBe(true);
    expect(currentRoomId.value).toBe("rm_launch");
    expect(shown()).toEqual([NOTES_APP, BROWSER_APP]);
    expect(undoIntent()).toBe(true);
    expect(currentRoomId.value).toBeNull();
    expect(shown()).toEqual([TERMINAL_APP]);
  });
});
