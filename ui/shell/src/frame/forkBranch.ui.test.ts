// @vitest-environment happy-dom
// Fork the moment on screen (frame/ForkBranch.tsx, frame/DeskTape.tsx): "Fork from here" in Rewind the desk only with the
// lab on, and only for an earlier moment; the branch in Rooms with the desk you left beside the fork, how each pane came
// back, Keep and Close; the notes on a fork's panes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { TAPE_KEY } from "../state/deskTape";
import { __resetTapeForTests, rewindOpen } from "../state/deskTapeStore";
import { backFromFork, forkFromMoment } from "../state/forkMomentStore";
import { labFork, labTape } from "../state/labs";
import { columns, type ViewItem } from "../state/layout";
import { emptyHistory } from "../state/layoutHistory";
import { SAVE_DELAY, __resetRoomsForTests, currentRoom, roomsState, saveAsRoom } from "../state/roomsStore";
import { sidebarEntries, sidebarLayout } from "../state/sidebar";
import { apps, focusedId, layout, layoutHistory, sidebarSheet, toasts, winW } from "../state/store";
import { RewindDeskMount } from "./DeskTape";
import { ForkBranch, ForkPaneNote, ForkSlotNote, forkLine } from "./ForkBranch";

/** The value, or a failed test when it is missing (in place of a non-null assertion). */
const must = <T>(x: T | null | undefined): T => { if (x === null || x === undefined) throw new Error("missing"); return x; };

const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const at = (h: number, m = 0) => new Date(2026, 11, 9, h, m).getTime();
const MOMENTS = [
  { id: "a", at: at(10), until: at(11), mode: 3, weights: [1, 1, 1], workspace: "", room: "Research", panes: [
    { col: 0, appId: "browser", viewId: "main", app: "Browser", address: "https://github.com/mini/pull/12" },
    { col: 1, appId: "notes", viewId: "main", app: "Notes" },
    { col: 2, blank: true },
  ] },
  { id: "c", at: at(14, 30), until: at(14, 50), mode: 1, weights: [1], workspace: "", panes: [{ col: 0, appId: "notes", viewId: "main", app: "Notes" }] },
];

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(NOW);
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
  labFork.value = false; labTape.value = false; sidebarSheet.value = false;
  __resetTapeForTests(); __resetRoomsForTests("");
  apps.value = []; sidebarLayout.value = "browser";
  vi.useRealTimers(); vi.unstubAllGlobals();
});
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });

describe("Open as a new room in Rewind the desk", () => {
  it("is not there with the lab off", () => {
    rewindOpen.value = true;
    act(() => render(h(RewindDeskMount, {}), root));
    expect(root.querySelector(".dt-fork")).toBeNull();
  });

  it("forks the moment picked, closes the dialog, and is off for the desk now", () => {
    labFork.value = true;
    rewindOpen.value = true;
    act(() => render(h(RewindDeskMount, {}), root));
    const fork = must(button("Open as a new room"));
    expect(fork).toBeTruthy();
    // The scrubber opens one step back (the 2:30 PM moment); End is the desk now, which cannot be forked.
    const slider = must(root.querySelector('[role="slider"]'));
    key(slider, "End");
    expect(must(button("Open as a new room")).disabled).toBe(true);
    expect(root.querySelector("#dt-fork-sub")?.textContent).toBe("Pick an earlier moment to open it as a new room.");
    key(slider, "Home");
    expect(must(button("Open as a new room")).disabled).toBe(false);
    expect(root.querySelector("#dt-fork-sub")?.textContent).toContain("the desk you are on, which stays as it is");
    act(() => { must(button("Open as a new room")).click(); });
    expect(rewindOpen.value).toBe(false);
    expect(currentRoom.value?.name).toBe("Copy of Research at 10:00 AM");
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["browser", "notes"]);
  });
});

describe("a moment that was forked before", () => {
  it("says so in Rewind the desk and opens the fork you have, or makes another", () => {
    labFork.value = true;
    saveAsRoom({ name: "Write" });
    vi.advanceTimersByTime(SAVE_DELAY + 100);
    const first = must(forkFromMoment("a"));
    vi.advanceTimersByTime(SAVE_DELAY + 100);
    backFromFork(first.id);
    vi.advanceTimersByTime(SAVE_DELAY + 100);
    rewindOpen.value = true;
    act(() => render(h(RewindDeskMount, {}), root));
    expect(button("Open that copy")).toBeUndefined(); // the scrubber opens on another moment
    key(must(root.querySelector('[role="slider"]')), "Home");
    expect(root.querySelector("#dt-fork-sub")?.textContent).toBe("You opened this moment before, as “Copy of Research at 10:00 AM”. This makes another copy.");
    act(() => { must(button("Open that copy")).click(); });
    expect(rewindOpen.value).toBe(false);
    expect(currentRoom.value?.id).toBe(first.id);
    expect(roomsState.value.rooms).toHaveLength(2);
  });
});

describe("the branch in Rooms", () => {
  it("draws the room you left beside the fork, says how each pane came back, and goes with Keep", () => {
    labFork.value = true;
    saveAsRoom({ name: "Write" });
    vi.advanceTimersByTime(SAVE_DELAY + 100);
    const fork = must(forkFromMoment("a"));
    act(() => render(h(ForkBranch, {}), root));
    const branch = must(root.querySelector('[aria-label="Copy of an earlier moment"]'));
    expect(branch).not.toBeNull();
    const caps = [...branch.querySelectorAll("figcaption")].map((f) => f.textContent);
    expect(caps).toEqual(["Writenow, as you left it", "This copyas the desk was at 10:00 AM"]);
    expect(branch.querySelectorAll(".rm-mini.small")).toHaveLength(2);
    expect(branch.querySelector(".fk-sum")?.textContent).toBe("1 of 3 panes put back as it was, pages at their address. 1 opens as it is now. 1 left empty. Nothing the Agent did was run again.");
    expect([...branch.querySelectorAll(".fk-notes li")].map((li) => li.textContent)).toEqual([
      "Notes opens as it is now, its current saved version, not as it was at 10:00 AM.",
      "Private then, or Mini was locked or Presenting, so nothing of this pane was kept. Left empty.",
    ]);
    expect(forkLine(must(roomsState.value.rooms.find((r) => r.id === fork.id)))).toBe("Copied from Write as it was at 10:00 AM");
    expect(root.textContent).not.toMatch(/—|–/);
    act(() => { must(button("Keep this copy")).click(); });
    expect(root.querySelector('[aria-label="Copy of an earlier moment"]')).toBeNull();
    expect(currentRoom.value?.fork?.kept).toBe(true);
  });

  it("Close fork goes back to the room you left and deletes the fork", () => {
    labFork.value = true;
    const write = must(saveAsRoom({ name: "Write" }));
    vi.advanceTimersByTime(SAVE_DELAY + 100);
    const fork = must(forkFromMoment("a"));
    vi.advanceTimersByTime(SAVE_DELAY + 100);
    act(() => render(h(ForkBranch, {}), root));
    act(() => { must(button("Close this copy")).click(); });
    expect(currentRoom.value?.id).toBe(write.id);
    expect(roomsState.value.rooms.some((r) => r.id === fork.id)).toBe(false);
    expect(root.querySelector('[aria-label="Copy of an earlier moment"]')).toBeNull();
  });

  it("is not drawn with the lab off", () => {
    labFork.value = true;
    forkFromMoment("a");
    labFork.value = false;
    act(() => render(h(ForkBranch, {}), root));
    expect(root.querySelector('[aria-label="Copy of an earlier moment"]')).toBeNull();
  });
});

describe("notes on the fork's panes", () => {
  it("a pane that opened as it is now says so; an empty column says why; a page at its address says nothing", () => {
    labFork.value = true;
    forkFromMoment("a");
    const [browser, notes] = columns(layout.value);
    act(() => render(h("div", {}, h(ForkPaneNote, { item: must(browser) }), h(ForkPaneNote, { item: must(notes) }), h(ForkSlotNote, { index: 2 }), h(ForkSlotNote, { index: 0 })), root));
    const notesEl = root.querySelectorAll(".fk-pnote");
    expect(notesEl).toHaveLength(1);
    expect(must(notesEl[0]).getAttribute("aria-label")).toBe("Notes opens as it is now, its current saved version, not as it was at 10:00 AM.");
    expect(must(notesEl[0]).textContent).toBe("As it is now");
    const slots = root.querySelectorAll(".fk-snote");
    expect(slots).toHaveLength(1);
    expect(must(slots[0]).textContent).toContain("Left empty.");
  });
});
