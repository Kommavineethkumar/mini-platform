// @vitest-environment happy-dom
// Flow TAB-18 in the Rooms sidebar (Rooms.tsx): each other room's row carries a strip of when you were in it today, and
// "All tabs" flattens the rooms into one list, newest first, with Rooms (or Escape) to go back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { __resetRoomsForTests, leaveRoom, roomsFlat, roomsState, saveAsRoom } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, winW } from "../../state/store";
import { ROOMS_COMMANDS, ROOMS_PALETTE_COMMANDS } from "../roomsCommands";
import { RoomsList } from "./Rooms";

/** The value, or a failed test that says what was missing (no non-null assertions: the Biome ratchet). */
function must<T>(v: T | null | undefined, what = "a value"): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const entry = (appId: string, id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "tab", title: id, ...extra });

const T0 = new Date(2026, 11, 11, 9, 0, 0, 0).getTime();
let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app("browser", "Browser"), app("editor", "Editor"), app("term", "Terminal")];
  sidebarEntries.value = [];
  folded.value = new Set();
  layout.value = { mode: 2, items: [v("b", "browser"), v("e", "editor")] };
  focusedId.value = "b";
  __resetRoomsForTests("");
});
afterEach(() => { act(() => render(null, root)); root.remove(); __resetRoomsForTests(""); vi.useRealTimers(); });
const draw = () => act(() => render(h(RoomsList, { onMenu: vi.fn() }), root));

/** Write from 9:00, then Run from 9:40; the drawing happens at 10:10. */
function twoRooms() {
  saveAsRoom({ name: "Write" });
  leaveRoom();
  vi.setSystemTime(T0 + 40 * 60_000);
  layout.value = { mode: 1, items: [v("t", "term")] };
  focusedId.value = "t";
  saveAsRoom({ name: "Run" });
  vi.setSystemTime(T0 + 70 * 60_000);
}

describe("a strip of when you were in each room today", () => {
  it("draws the stay on the other room's row and says it in the row's name", () => {
    twoRooms();
    draw();
    const row = must(root.querySelector<HTMLElement>('[role="listbox"][aria-label="Rooms"] [role="option"]'));
    const strip = must(row.querySelector<HTMLElement>(".rm-today"));
    expect(strip.getAttribute("aria-hidden")).toBe("true");
    const stays = [...strip.querySelectorAll<HTMLElement>(".rm-stay")];
    expect(stays).toHaveLength(1);
    // The strip runs 9:00 to 11:00: Write's stay, 9:00 to 9:40, is its first third.
    expect(stays[0]?.style.left).toBe("0%");
    expect(Number.parseFloat(stays[0]?.style.width)).toBeCloseTo(100 / 3, 1);
    expect(row.getAttribute("aria-label")).toMatch(/Here today .+ to .+\.$/);
  });

  it("a room not visited today has no strip", () => {
    twoRooms();
    roomsState.value = { ...roomsState.value, rooms: roomsState.value.rooms.map((r) => (r.name === "Write" ? { ...r, visits: [T0 - 2 * 86_400_000] } : r)) };
    draw();
    const row = must(root.querySelector<HTMLElement>('[role="listbox"][aria-label="Rooms"] [role="option"]'));
    expect(row.querySelector(".rm-today")).toBeNull();
    expect(row.getAttribute("aria-label")).not.toContain("Here today");
  });
});

describe("All tabs: every room's tabs in one list, newest first", () => {
  it("flattens and comes back with Rooms, and with Escape", () => {
    sidebarEntries.value = [
      entry("browser", "Old page", { ownerInstance: "b", state: { active: true }, lastActiveAt: T0 - 5_000 }),
      entry("term", "zsh", { ownerInstance: "t", state: { active: true }, lastActiveAt: T0 - 1_000 }),
    ];
    twoRooms();
    draw();
    expect(root.querySelector(".rm-flat")).toBeNull();
    act(() => root.querySelector<HTMLButtonElement>(".rm-flat-tgl")?.click());
    expect(roomsFlat.value).toBe(true);
    const flat = must(root.querySelector<HTMLElement>('section.rm-flat[aria-label="All tabs, newest first"]'));
    expect(flat).not.toBeNull();
    // The rooms list and the hallway give way to the one list.
    expect(root.querySelector('[role="listbox"][aria-label="Rooms"]')).toBeNull();
    expect(root.querySelector(".rm-hall")).toBeNull();
    const rows = [...flat.querySelectorAll<HTMLElement>("[data-entry]")];
    expect(rows.map((x) => x.dataset.entry?.split("\u001f")[1])).toEqual(["zsh", "Old page"]);
    expect([...flat.querySelectorAll(".rm-where")].map((x) => x.textContent)).toEqual(["Run", "Write"]);
    act(() => flat.querySelector<HTMLButtonElement>(".rm-flat-back")?.click());
    expect(roomsFlat.value).toBe(false);
    expect(root.querySelector('[role="listbox"][aria-label="Rooms"]')).not.toBeNull();

    act(() => root.querySelector<HTMLButtonElement>(".rm-flat-tgl")?.click());
    act(() => { root.querySelector(".rm-flat")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(roomsFlat.value).toBe(false);
  });

  it("a tab in no room keeps its whole width: only its spoken name says so", () => {
    apps.value = [...apps.value, app("notes", "Notes")];
    sidebarEntries.value = [entry("notes", "Lunch menu", { lastActiveAt: T0 - 5_000 })];
    twoRooms();
    draw();
    act(() => root.querySelector<HTMLButtonElement>(".rm-flat-tgl")?.click());
    const row = must(root.querySelector<HTMLElement>(".rm-flat .sb-r"));
    expect(row.querySelector(".rm-where")).toBeNull();
    expect(row.getAttribute("aria-label")).toContain("not in a room");
  });

  it("offers no All tabs before there is a room", () => {
    draw();
    expect(root.querySelector(".rm-flat-tgl")).toBeNull();
  });

  it("the palette flattens and goes back, only in the Rooms sidebar", () => {
    twoRooms();
    const cmd = (n: string) => must(ROOMS_PALETTE_COMMANDS.find((c) => c.name === n), n);
    setSidebarLayout("thread", "window");
    expect(cmd("rooms.allTabs").available()).toBe(false);
    setSidebarLayout("rooms", "window");
    expect(cmd("rooms.allTabs").available()).toBe(true);
    expect(cmd("rooms.showRooms").available()).toBe(false);
    act(() => ROOMS_COMMANDS["rooms.allTabs"]?.());
    expect(roomsFlat.value).toBe(true);
    expect(cmd("rooms.allTabs").available()).toBe(false);
    expect(cmd("rooms.showRooms").available()).toBe(true);
    act(() => ROOMS_COMMANDS["rooms.showRooms"]?.());
    expect(roomsFlat.value).toBe(false);
  });
});
