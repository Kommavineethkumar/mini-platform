// @vitest-environment happy-dom
// Kin, the next step after Show kin (ROOMS-SPEC.md 3.8): from a pulled thread, "Open beside" puts a relative and the row in
// two Browser panes on the person's press, with Undo; a pane on screen that shows a relative gets a ring on its cell in the
// big miniature; and the palette's "Show kin for this tab" pulls the thread of the tab in front.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { columnSlots, type ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, kinShown } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, sidebarSheet, toasts, winW } from "../../state/store";
import { ROOMS_COMMANDS, ROOMS_PALETTE_COMMANDS, kinTarget } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { canOpenBeside, openKinBeside } from "./kinBeside";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
const B = "dev.mini.browser";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ownerInstance: "b", ...extra });
const K = (id: string, appId = B) => keyOf({ appId, id });
const ROWS: SbEntry[] = [
  tab("t1", { title: "Ring buffers", state: { active: true }, lastActiveAt: 5 }),
  tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], lastActiveAt: 4 }),
  { appId: "notes", id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "opened", id: "t2", appId: B }], lastActiveAt: 3 },
  tab("t9", { title: "Lunch menu", lastActiveAt: 2 }),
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
  sidebarSheet.value = false;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); });
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const rowOf = (id: string, appId = B) => root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`)!;
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const shown = () => columnSlots(layout.value, layout.value.mode).flatMap((i) => (i ? [i] : []));
const shownCols = () => shown().map((i) => i.id);
const beside = () => [...root.querySelectorAll<HTMLButtonElement>(".rm-kin-beside")];
const lastToast = () => toasts.value.at(-1)!;

describe("Open beside, from a pulled thread", () => {
  it("is offered on open relatives, named for both", () => {
    draw();
    press(rowOf("t2").querySelector(".sb-r")!, "k");
    const items = [...root.querySelectorAll<HTMLButtonElement>(".rm-kin-item")].map((b) => b.getAttribute("aria-label"));
    expect(items).toEqual(["Ring buffers, opened it", "Queue notes, opened from it"]);
    // The note is kin in another app: it can go beside the tab too (rooms.kinBesideApps.ui.test.ts).
    expect(beside().map((b) => b.getAttribute("aria-label"))).toEqual(["Open Ring buffers beside Durable queues", "Open Queue notes beside Durable queues"]);
    expect(beside()[0]!.closest("li")!.querySelector(".rm-kin-item")!.getAttribute("aria-label")).toBe("Ring buffers, opened it");
    // From the button, the arrows move on through the thread.
    beside()[0]!.focus();
    press(beside()[0]!, "ArrowDown");
    expect(document.activeElement!.getAttribute("aria-label")).toBe("Queue notes, opened from it");
  });

  it("puts the one further back on the left, moves nothing out of a pane for good, and Undo puts the panes back", async () => {
    draw();
    press(rowOf("t2").querySelector(".sb-r")!, "k");
    act(() => beside()[0]!.click());
    // Both tabs were in one Browser view: the opener moves to a new view on the left, the row stays in its view on the right.
    const cols = shown();
    expect(cols).toHaveLength(2);
    expect(cols[0]!.appId).toBe(B);
    expect(cols[0]!.params).toEqual({ tabId: "t1", adoptFrom: "b", moveTab: true });
    expect(cols[1]!.id).toBe("b");
    expect(layout.value.items.some((i) => i.id === "e")).toBe(true); // the Editor is a hidden column, not closed
    expect(focusedId.value).toBe("b"); // focus stays with the row whose thread is shown
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(expect.objectContaining({ id: "t2" }), "activate");
    await Promise.resolve();
    expect(politeText.value).toBe("Ring buffers and Durable queues side by side.");
    expect(lastToast()).toMatchObject({ text: "Ring buffers and Durable queues side by side.", action: "Undo" });
    act(() => lastToast().onAction!());
    expect(shownCols()).toEqual(["b", "e"]);
    await Promise.resolve();
    // Round one hundred and twenty: the tab moved out of view "b", whose frame is not up here, so it cannot be sent back.
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers could not be moved back, so the Browser keeps it open where it can.");
  });

  it("a relative further on goes on the right, and tabs already in two views keep their views", () => {
    sidebarEntries.value = [ROWS[0]!, { ...ROWS[1]!, ownerInstance: "b2" }];
    layout.value = { mode: 2, items: [v("b", B), v("e", "editor"), { ...v("b2", B), slot: "pane" }] };
    draw();
    press(rowOf("t1").querySelector(".sb-r")!, "k");
    expect(beside().map((b) => b.getAttribute("aria-label"))).toEqual(["Open Durable queues beside Ring buffers"]);
    act(() => beside()[0]!.click());
    expect(shownCols()).toEqual(["b", "b2"]);
    expect(focusedId.value).toBe("b");
    expect(vi.mocked(sidebarCommand).mock.calls.map(([e, c]) => `${e.id}:${c}`)).toEqual(["t2:activate", "t1:activate"]);
  });

  it("Undo never steps back a change made after the press", async () => {
    draw();
    press(rowOf("t2").querySelector(".sb-r")!, "k");
    act(() => beside()[0]!.click());
    const after = layout.value;
    layout.value = { ...after, mode: 1 };
    act(() => lastToast().onAction!());
    expect(layout.value.mode).toBe(1);
    await Promise.resolve();
    expect(politeText.value).toBe("The panes changed since, so nothing was put back.");
  });

  it("a second press on tabs already side by side changes nothing", () => {
    draw();
    press(rowOf("t2").querySelector(".sb-r")!, "k");
    act(() => beside()[0]!.click());
    // The Browser now says which view shows which tab, as it does after a move.
    const left = shown()[0]!.id;
    sidebarEntries.value = [{ ...ROWS[0]!, ownerInstance: left }, { ...ROWS[1]!, state: { active: true } }];
    const before = layout.value;
    const n = toasts.value.length;
    const t2 = sidebarEntries.value[1]!;
    expect(openKinBeside(t2, { key: K("t1"), rel: "opened", dir: "from", entry: sidebarEntries.value[0]!, title: "Ring buffers", private: false, room: null })).toBe(false);
    expect(layout.value).toBe(before);
    expect(toasts.value).toHaveLength(n);
  });

  it("is not offered with the lab off, in a window too narrow for two panes, or for a private or closed relative", () => {
    const row = ROWS[1]!;
    const rel = { entry: ROWS[0]!, private: false };
    expect(canOpenBeside(row, rel)).toBe(true);
    expect(canOpenBeside(row, { entry: null, private: false })).toBe(false);
    expect(canOpenBeside(row, { entry: { ...ROWS[0]!, private: true }, private: true })).toBe(false);
    expect(canOpenBeside({ ...row, private: true }, rel)).toBe(false);
    expect(canOpenBeside(row, { entry: row, private: false })).toBe(false);
    winW.value = 900;
    expect(canOpenBeside(row, rel)).toBe(false);
    winW.value = 1400;
    labKin.value = false;
    expect(canOpenBeside(row, rel)).toBe(false);
    expect(openKinBeside(row, { key: K("t1"), rel: "opened", dir: "from", entry: ROWS[0]!, title: "Ring buffers", private: false, room: null })).toBe(false);
    expect(layout.value).toBe(START);
  });
});

describe("the ring on the miniature", () => {
  it("rings the cell of a pane showing a relative while the thread is shown, and says how many are on screen", async () => {
    draw();
    const cell = () => root.querySelector<HTMLElement>('[data-key="cell:rm_loose000:c0"]')!;
    expect(cell().hasAttribute("data-kin")).toBe(false);
    press(rowOf("t2").querySelector(".sb-r")!, "k");
    expect(cell().hasAttribute("data-kin")).toBe(true);
    expect(cell().getAttribute("aria-label")).toContain("shows a related tab");
    expect(root.querySelector<HTMLElement>('[data-key="cell:rm_loose000:c1"]')!.hasAttribute("data-kin")).toBe(false);
    await Promise.resolve();
    expect(politeText.value).toBe("Showing 2 related: 1 opened it, 1 opened from it. 1 on screen");
    press(root.querySelector(".rm-kin-item")!, "Escape");
    expect(cell().hasAttribute("data-kin")).toBe(false);
  });

  it("does not ring the pane of the row itself, only its relatives", () => {
    draw();
    press(rowOf("t1").querySelector(".sb-r")!, "k");
    expect(root.querySelector("[data-kin].rm-cell")).toBeNull();
  });
});

describe("Show kin for this tab, in the palette", () => {
  const cmd = (name: string) => ROOMS_PALETTE_COMMANDS.find((c) => c.name === name)!;

  it("pulls the thread of the tab in front, bringing the sidebar into view, and Hide kin puts it back", () => {
    draw();
    expect(kinTarget()).toBe(K("t1"));
    expect(cmd("rooms.kin").available()).toBe(true);
    expect(cmd("rooms.kinHide").available()).toBe(false);
    winW.value = 1000; // the sidebar is a rail here: the command opens it as a sheet
    act(() => ROOMS_COMMANDS["rooms.kin"]!());
    expect(sidebarSheet.value).toBe(true);
    expect(kinShown.value).toBe(K("t1"));
    expect(root.querySelector("section.rm-kin")!.getAttribute("aria-label")).toBe("Related to Ring buffers");
    expect(cmd("rooms.kin").available()).toBe(false);
    expect(cmd("rooms.kinHide").available()).toBe(true);
    act(() => ROOMS_COMMANDS["rooms.kinHide"]!());
    expect(kinShown.value).toBeNull();
  });

  it("is not listed with the lab off, in another sidebar layout, or when the tab in front has no kin", () => {
    labKin.value = false;
    expect(kinTarget()).toBeNull();
    expect(cmd("rooms.kin").available()).toBe(false);
    labKin.value = true;
    setSidebarLayout("stacks", "window");
    expect(kinTarget()).toBeNull();
    setSidebarLayout("thread", "window"); // the default Thread + Lens sidebar pulls threads too (thread.kin.ui.test.ts)
    expect(kinTarget()).toBe(K("t1"));
    setSidebarLayout("rooms", "window");
    sidebarEntries.value = [tab("t9", { title: "Lunch menu", state: { active: true } })];
    expect(kinTarget()).toBeNull();
    act(() => ROOMS_COMMANDS["rooms.kin"]!());
    expect(kinShown.value).toBeNull();
  });
});
