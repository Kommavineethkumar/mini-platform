// @vitest-environment happy-dom
// Fork the moment, what the first build left undone (frame/forkCommands.ts, frame/ForkBranch.tsx, frame/Panes.tsx):
//   - the command bar's rows, each only when it applies: Fork from here while Tape's scrubber (Rewind the desk's, or the
//     Tape frame the panes show) is on an earlier moment that can be forked; Keep fork, Back to <room> and Close fork while
//     you are in a fork you have not kept, Back only while the desk it came from is there;
//   - the notes on a fork's panes under a pack frame's own pane heads, not only the classic header.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { TAPE_KEY } from "../state/deskTape";
import { __resetTapeForTests, rewindOpen, rewindPick, tapePreview } from "../state/deskTapeStore";
import { forkFromMoment } from "../state/forkMomentStore";
import { labFork, labTape } from "../state/labs";
import { columns, type ViewItem } from "../state/layout";
import { emptyHistory } from "../state/layoutHistory";
import { SAVE_DELAY, __resetRoomsForTests, currentRoom, deleteRoomWithUndo, enterRoom, roomsState, saveAsRoom } from "../state/roomsStore";
import { sidebarEntries, sidebarLayout } from "../state/sidebar";
import { BUILTIN_PACKS, themePackPref } from "../state/themePack";
import { apps, focusedId, layout, layoutHistory, paletteOpen, sidebarSheet, toasts, winW } from "../state/store";
import { paletteCommands, runCommand } from "./commands";
import { RewindDeskMount } from "./DeskTape";
import { FORK_BACK, FORK_CLOSE, FORK_FROM, FORK_KEEP, forkPaletteCommands } from "./forkCommands";
import { Panes } from "./Panes";

vi.mock("./CorePage", () => ({ CorePage: () => null }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null, syncFrameLayerNow: () => {} }));

/** The value, or a failed test when it is missing (in place of a non-null assertion). */
const must = <T>(x: T | null | undefined): T => { if (x === null || x === undefined) throw new Error("missing"); return x; };

const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, actions: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const at = (h: number, m = 0) => new Date(2026, 11, 9, h, m).getTime();
const MOMENTS = [
  { id: "a", at: at(10), until: at(11), mode: 3, weights: [1, 1, 1], workspace: "", room: "Research", panes: [
    { col: 0, appId: "browser", viewId: "main", app: "Browser", address: "https://github.com/mini/pull/12" },
    { col: 1, appId: "notes", viewId: "main", app: "Notes" },
    { col: 2, blank: true },
  ] },
  { id: "p", at: at(12), until: at(12, 30), mode: 1, weights: [1], workspace: "", panes: [{ col: 0, blank: true }] },
  { id: "c", at: at(14, 30), until: at(14, 50), mode: 1, weights: [1], workspace: "", panes: [{ col: 0, appId: "notes", viewId: "main", app: "Notes" }] },
];

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(NOW);
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((f: FrameRequestCallback) => { f(performance.now()); return 0; });
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem(TAPE_KEY, JSON.stringify({ moments: MOMENTS }));
  toasts.value = [];
  winW.value = 1400;
  apps.value = [app("browser", "Browser"), app("notes", "Notes"), app("term", "Terminal")];
  sidebarEntries.value = [];
  sidebarLayout.value = "thread";
  layout.value = { mode: 1, items: [v("t", "term")] };
  focusedId.value = "t";
  layoutHistory.value = emptyHistory;
  __resetTapeForTests(); __resetRoomsForTests("");
  labTape.value = true;
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  labFork.value = false; labTape.value = false; sidebarSheet.value = false; paletteOpen.value = false; themePackPref.value = null;
  __resetTapeForTests(); __resetRoomsForTests("");
  apps.value = []; sidebarLayout.value = "browser"; layout.value = { mode: 1, items: [] }; focusedId.value = null;
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
const settle = () => vi.advanceTimersByTime(SAVE_DELAY + 100);
const rows = () => forkPaletteCommands(NOW).map((r) => r.title);
const listed = (name: string) => paletteCommands().filter((c) => c.name === name && c.available());
const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });

describe("the command bar's Fork the moment rows", () => {
  it("are not there with the lab off, and their names do nothing", () => {
    rewindOpen.value = true;
    act(() => render(h(RewindDeskMount, {}), root));
    expect(rewindPick.value).toBe("c");
    expect(forkPaletteCommands(NOW)).toEqual([]);
    expect(listed(FORK_FROM)).toEqual([]);
    for (const n of [FORK_FROM, FORK_KEEP, FORK_BACK, FORK_CLOSE]) expect(runCommand(n)).toBe(false);
    expect(roomsState.value.rooms).toHaveLength(0);
  });

  it("offer Open this moment as a new room only while Rewind's scrubber is on an earlier moment that can be forked, and it forks that moment", () => {
    labFork.value = true;
    expect(rows()).toEqual([]);
    rewindOpen.value = true;
    act(() => render(h(RewindDeskMount, {}), root));
    // The scrubber opens one step back, on the 2:30 PM moment.
    expect(rows()).toEqual(["Open this moment as a new room"]);
    expect(must(forkPaletteCommands(NOW)[0]).sub).toBe("A new room laid out as the desk was at 2:30 PM; the desk you are on stays as it is");
    expect(listed(FORK_FROM)).toHaveLength(1);
    const slider = must(root.querySelector('[role="slider"]'));
    key(slider, "End"); // the desk now
    expect(rewindPick.value).toBeNull();
    expect(rows()).toEqual([]);
    expect(runCommand(FORK_FROM)).toBe(false);
    key(slider, "ArrowLeft"); key(slider, "ArrowLeft"); // the 12:00 PM moment, all private
    expect(rewindPick.value).toBe("p");
    expect(rows()).toEqual([]);
    key(slider, "Home"); // 10:00 AM in Research
    expect(rows()).toEqual(["Open this moment as a new room"]);
    paletteOpen.value = true;
    expect(runCommand(FORK_FROM)).toBe(true);
    expect(paletteOpen.value).toBe(false);
    expect(rewindOpen.value).toBe(false);
    expect(currentRoom.value?.name).toBe("Copy of Research at 10:00 AM");
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["browser", "notes"]);
  });

  it("offer Open this moment as a new room for the Tape frame the panes show, with Rewind closed", () => {
    labFork.value = true;
    tapePreview.value = "p";
    expect(rows()).toEqual([]);
    tapePreview.value = "c";
    expect(rows()).toEqual(["Open this moment as a new room"]);
    labTape.value = false; // Fork reads Tape's record: with Tape off there is nothing to fork from
    expect(rows()).toEqual([]);
    labTape.value = true;
    tapePreview.value = "c";
    expect(runCommand(FORK_FROM)).toBe(true);
    expect(currentRoom.value?.name).toBe("Copy of the desk at 2:30 PM");
    expect(tapePreview.value).toBeNull();
  });

  it("offer Keep fork, Back to the room and Close fork in a fork, and each does what the branch's button does", () => {
    labFork.value = true;
    const write = must(saveAsRoom({ name: "Write" }));
    settle();
    expect(rows()).toEqual([]);
    const fork = must(forkFromMoment("a"));
    settle();
    expect(rows()).toEqual(["Keep this copy", "Back to Write", "Close this copy"]);
    expect(listed(FORK_BACK).map((c) => c.title)).toEqual(["Back to Write"]);
    // Back: to the room you left; the fork stays in Rooms, and the rows go (you are not in a fork now).
    expect(runCommand(FORK_BACK)).toBe(true);
    expect(currentRoom.value?.id).toBe(write.id);
    expect(roomsState.value.rooms.some((r) => r.id === fork.id)).toBe(true);
    expect(rows()).toEqual([]);
    expect(runCommand(FORK_KEEP)).toBe(false);
    settle();
    // Keep: an ordinary room, so no row is left.
    enterRoom(fork.id);
    settle();
    expect(rows()).toEqual(["Keep this copy", "Back to Write", "Close this copy"]);
    expect(runCommand(FORK_KEEP)).toBe(true);
    expect(currentRoom.value?.fork?.kept).toBe(true);
    expect(rows()).toEqual([]);
    expect(runCommand(FORK_CLOSE)).toBe(false);
    expect(roomsState.value.rooms.some((r) => r.id === fork.id)).toBe(true);
  });

  it("Close fork goes back to the room you left and deletes the fork, with Undo", () => {
    labFork.value = true;
    const write = must(saveAsRoom({ name: "Write" }));
    settle();
    const fork = must(forkFromMoment("a"));
    settle();
    expect(runCommand(FORK_CLOSE)).toBe(true);
    expect(currentRoom.value?.id).toBe(write.id);
    expect(roomsState.value.rooms.some((r) => r.id === fork.id)).toBe(false);
    expect(toasts.value.some((t) => t.action === "Undo")).toBe(true);
  });

  it("say Back to the desk for a fork made from no room, and leave Back out once the room it came from is gone", () => {
    labFork.value = true;
    must(forkFromMoment("c"));
    settle();
    expect(rows()).toEqual(["Keep this copy", "Back to the desk", "Close this copy"]);
    expect(runCommand(FORK_BACK)).toBe(true);
    expect(currentRoom.value).toBeNull();
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["term"]);

    const write = must(saveAsRoom({ name: "Write" }));
    settle();
    must(forkFromMoment("c"));
    settle();
    deleteRoomWithUndo(write.id);
    settle();
    expect(rows()).toEqual(["Keep this copy", "Close this copy"]);
    expect(must(forkPaletteCommands(NOW).find((r) => r.name === FORK_CLOSE)).sub).toBe("Go back to the desk and delete this copy, with Undo");
    expect(runCommand(FORK_BACK)).toBe(false);
  });
});

describe("the notes on a fork's panes under a pack frame", () => {
  const frames = [...new Set(BUILTIN_PACKS.map((p) => p.frame).filter((f) => f !== "classic"))];

  it("a classic header wears the short note; no band is drawn", () => {
    labFork.value = true;
    forkFromMoment("a");
    act(() => render(h(Panes, {}), root));
    const [browser, notes] = columns(layout.value);
    expect(root.querySelector(`[data-pane="${must(notes).id}"] .fk-pnote`)?.textContent).toBe("As it is now");
    expect(root.querySelector(`[data-pane="${must(browser).id}"] .fk-pnote`)).toBeNull();
    expect(root.querySelector(".fk-pband")).toBeNull();
    expect(root.querySelector('[data-slot="2"] .fk-snote')?.textContent).toContain("Left empty.");
  });

  it.each(frames)("under the %s frame, the pane that opened as it is now says so and why, and the empty column says why", (frame) => {
    labFork.value = true;
    forkFromMoment("a");
    themePackPref.value = must(BUILTIN_PACKS.find((p) => p.frame === frame)).id;
    act(() => render(h(Panes, {}), root));
    const [browser, notes] = columns(layout.value);
    const band = must(root.querySelector(`[data-pane="${must(notes).id}"] .fk-pband`));
    expect(band.getAttribute("role")).toBe("note");
    expect(band.textContent).toBe("As it is nowNotes opens as it is now, its current saved version, not as it was at 10:00 AM.");
    // The page reopened at its address: it wears nothing.
    expect(root.querySelector(`[data-pane="${must(browser).id}"] .fk-pband`)).toBeNull();
    expect(root.querySelectorAll(".fk-pband")).toHaveLength(1);
    expect(root.querySelector('[data-slot="2"] .fk-snote')?.textContent).toContain("Private then");
    // After Keep it is an ordinary room: no note anywhere.
    act(() => { runCommand(FORK_KEEP); });
    expect(root.querySelector(".fk-pband")).toBeNull();
    expect(root.querySelector(".fk-snote")).toBeNull();
  });

  it("a pane alone on the stage (no classic header) gets the band too, and nothing shows with the lab off", () => {
    labFork.value = true;
    forkFromMoment("c");
    act(() => render(h(Panes, {}), root));
    expect(root.querySelector(".fk-pband")?.textContent).toContain("Notes opens as it is now");
    act(() => { labFork.value = false; });
    expect(root.querySelector(".fk-pband")).toBeNull();
  });
});
