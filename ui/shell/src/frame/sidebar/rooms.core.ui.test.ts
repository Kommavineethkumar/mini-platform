// @vitest-environment happy-dom
// Consolidated Rooms sidebar UI suite (rooms list, all tabs, drift, kin, kin beside, kin stack) using roomsSidebarHarness.
import { politeText } from "../../state/announce";
import { AWAY_MS } from "../../state/drift";
import { DRIFT_KEY, driftSort, driftSortPref } from "../../state/driftStore";
import { labDrift, labKin } from "../../state/labs";
import type { ShellLayout, ViewItem } from "../../state/layout";
import { roomFromArrangement, type Room } from "../../state/rooms";
import { currentRoomId, kinAllFor, kinShown, leaveRoom, rooms, roomsFlat, roomsState, saveAsRoom, toggleKin } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, pendingRequests, sidebarSheet, toasts, winW } from "../../state/store";
import { toolbarStates } from "../../state/toolbar";
import { ROOMS_COMMANDS, ROOMS_PALETTE_COMMANDS, kinStackTarget, kinTarget } from "../roomsCommands";
import { Miniature } from "./Miniature";
import { RoomsList } from "./Rooms";
import { sidebarCommand } from "./commands";
import { sbDrag } from "./dnd";
import { canOpenBeside, openKinBeside } from "./kinBeside";
import { KIN_STACK_ACTION, KIN_UNSTACK_ACTION, makeKinStack } from "./kinStack";
import { EntryMenu, type MenuAt } from "./rows";
import { applyMotion } from "@mini/kit";
import { parseToolbarState } from "@mini/types/toolbar";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRoomsSidebarEnv, paneItem as v, mockSidebarApp as app, must, pressKey as press, shownPanes as shown, shownCols } from "./roomsSidebar.fixture";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const env = useRoomsSidebarEnv();
const { draw, beside } = env;
beforeEach(() => { vi.mocked(sidebarCommand).mockClear(); });
describe("Rooms · rooms list", () => {
  const entry = (appId: string, id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "tab", title: id, ...extra });

  beforeEach(() => {
    apps.value = [app("browser", "Browser"), app("editor", "Editor"), app("term", "Terminal")];
    sidebarEntries.value = [];
    layout.value = { mode: 2, items: [v("b", "browser"), v("e", "editor")] };
    focusedId.value = "b";
  });

  describe("the Rooms sidebar", () => {
    it("a tab in a group can be opened from here: the group's line opens in place, and stays open", () => {
      const group = { id: "g1", title: "Trip" };
      sidebarEntries.value = [entry("browser", "alone"), entry("browser", "flights", { group }), entry("browser", "hotel", { group })];
      draw();
      const line = () => env.root.querySelector<HTMLButtonElement>('button[aria-label="Trip, 2 items"]')!;
      expect(line().getAttribute("aria-expanded")).toBe("false");
      expect(env.root.querySelector('[data-entry$="flights"]')).toBeNull();
      act(() => line().click());
      expect(line().getAttribute("aria-expanded")).toBe("true");
      act(() => env.root.querySelector<HTMLButtonElement>('[data-entry$="flights"] .sb-r')!.click());
      expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "flights" }), "activate");
      expect(env.root.querySelector('button[aria-label="Make a room from Trip"]')).not.toBeNull();
    });

    it("leaves pinned tabs out of the rows in no room: they stand in the strip above, as in the other layouts", () => {
      sidebarEntries.value = [entry("browser", "alone"), entry("browser", "mail", { pinned: true })];
      draw();
      expect(env.root.querySelector('[data-entry$="alone"]')).not.toBeNull();
      expect(env.root.querySelector('[data-entry$="mail"]')).toBeNull();
    });

    it("first run: the panes on screen, one sentence and one button", () => {
      draw();
      expect(env.root.querySelector(".rm-here.loose .rm-name")?.textContent).toBe("On screen now");
      expect(env.root.querySelector('[role="group"][aria-label="Panes on screen, not saved as a room"]')).not.toBeNull();
      expect(env.root.textContent).toContain("Rooms remember how you arrange your panes.");
      const save = env.root.querySelector<HTMLButtonElement>(".rm-here.loose .rm-save")!;
      expect(save.textContent).toBe("Save as room");
      act(() => save.click());
      expect(rooms.value).toHaveLength(1);
      expect(env.root.querySelector('[role="group"][aria-label^="Current room: "]')).not.toBeNull();
    });

    it("Save as room opens the suggested name in edit; Enter keeps the typed name, Escape keeps the old one", () => {
      draw();
      act(() => env.root.querySelector<HTMLButtonElement>(".rm-here.loose .rm-save")!.click());
      const field = env.root.querySelector<HTMLInputElement>(".rm-rename")!;
      expect(field).not.toBeNull();
      expect(document.activeElement).toBe(field);
      // The Return that ends a word written with an input method is the word's: the name goes on.
      act(() => { field.value = "Wri"; field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true })); });
      expect(env.root.querySelector(".rm-rename")).toBe(field);
      act(() => { field.value = "Writing"; field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      expect(rooms.value[0].name).toBe("Writing");
      expect(env.root.querySelector(".rm-rename")).toBeNull();
      // A click on the name renames too; Escape after typing keeps the old name even though the field then blurs.
      act(() => env.root.querySelector<HTMLButtonElement>(".rm-name")!.click());
      const again = env.root.querySelector<HTMLInputElement>(".rm-rename")!;
      act(() => { again.value = "Scratch"; again.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      act(() => { again.dispatchEvent(new FocusEvent("blur")); });
      expect(rooms.value[0].name).toBe("Writing");
    });

    it("a name typed with the keys leaves the keyboard on the name or the row, and Leave on what stands there next", async () => {
      const frame = () => act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
      const end = (k: string) => act(() => { must(env.root.querySelector(".rm-rename")).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
      const other = must(saveAsRoom({ name: "Elsewhere" }));
      leaveRoom();
      saveAsRoom({ name: "Research" });
      draw();
      act(() => must(env.root.querySelector<HTMLElement>(".rm-here .rm-name")).click());
      end("Enter"); await frame();
      expect(document.activeElement).toBe(env.root.querySelector(".rm-here .rm-name"));
      const row = () => env.root.querySelector<HTMLElement>(`[data-room-row="${other.id}"]`);
      act(() => row()?.focus());
      act(() => { row()?.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true })); });
      end("Escape"); await frame();
      expect(document.activeElement).toBe(row());
      const leave = must([...env.root.querySelectorAll<HTMLElement>(".rm-here button")].find((b) => b.textContent === "Leave"));
      leave.focus();
      act(() => leave.click());
      await frame();
      expect(document.activeElement).toBe(env.root.querySelector(".rm-here .rm-save"));
    });

    it("names the cells by app and active tab, and only the focused one is pressed", () => {
      sidebarEntries.value = [entry("browser", "Ring buffer vs durable queue", { ownerInstance: "b", state: { active: true } })];
      saveAsRoom({ name: "Research" });
      draw();
      const cells = [...env.root.querySelectorAll<HTMLButtonElement>('[aria-label="Current room: Research"] .rm-cell')];
      expect(cells.map((c) => c.getAttribute("aria-label"))).toEqual(["Browser pane: Ring buffer vs durable queue", "Editor pane"]);
      expect(cells.map((c) => c.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
      expect(cells.map((c) => c.tabIndex)).toEqual([0, -1]);
      act(() => cells[1].click());
      expect(focusedId.value).toBe("e");
    });

    it("marks a page of Mini with the page's own icon, not an app picture it does not have", () => {
      layout.value = { mode: 2, items: [{ ...v("r", "core"), viewId: "reminders" }, v("e", "editor")] } as typeof layout.value;
      draw();
      const [page, app] = [...env.root.querySelectorAll<HTMLElement>(".rm-cell")];
      expect(page.querySelector("img")).toBeNull();
      expect(page.querySelector("svg")).not.toBeNull();
      expect(page.querySelector("svg")!.innerHTML).not.toBe(app.querySelector("svg")?.innerHTML);
    });

    it("lists the other rooms as options with what they hold, and enters one on Enter", () => {
      saveAsRoom({ name: "Write" });
      leaveRoom();
      layout.value = { mode: 1, items: [v("t", "term")] };
      saveAsRoom({ name: "Run" });
      draw();
      const opts = [...env.root.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="Rooms"] [role="option"]')];
      expect(opts).toHaveLength(1);
      expect(opts[0].getAttribute("aria-label")).toMatch(/^Write, 2 panes: Browser, Editor\. Last here /);
      expect(opts[0].querySelector(".rm-mini.small")?.getAttribute("aria-hidden")).toBe("true");
      act(() => { opts[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      expect(rooms.value.find((r) => r.id === currentRoomId.value)?.name).toBe("Write");
    });

    it("Delete on a row moves focus to the row that takes its place, then to Save when none is left", async () => {
      saveAsRoom({ name: "A" }); leaveRoom();
      layout.value = { mode: 1, items: [v("t", "term")] };
      saveAsRoom({ name: "B" }); leaveRoom();
      layout.value = { mode: 1, items: [v("e", "editor")] };
      saveAsRoom({ name: "C" });
      draw();
      const opts = () => [...env.root.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="Rooms"] [role="option"]')];
      expect(opts()).toHaveLength(2);
      const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
      const first = opts()[0];
      const survivor = opts()[1].getAttribute("data-room-row");
      first.focus();
      act(() => { first.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
      await act(frame);
      expect(opts()).toHaveLength(1);
      expect(document.activeElement?.getAttribute("data-room-row")).toBe(survivor);
      act(() => { opts()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
      await act(frame);
      expect(opts()).toHaveLength(0);
      expect(document.activeElement?.classList.contains("rm-add") || document.activeElement?.classList.contains("rm-name")).toBe(true);
    });

    it("lists tabs in no room under those words, never the spec's names for them", () => {
      sidebarEntries.value = [entry("term", "build log")];
      draw();
      const head = env.root.querySelector<HTMLButtonElement>(".rm-hall-head .t")!;
      expect(head.textContent).toContain("Not in a room");
      expect(env.root.querySelector('[aria-label^="build log"]')).not.toBeNull();
      const heard = [...env.root.querySelectorAll("[aria-label], [title]")].map((el) => `${el.getAttribute("aria-label") ?? ""} ${el.getAttribute("title") ?? ""}`).join(" ");
      expect(`${env.root.textContent} ${heard}`).not.toMatch(/hallway|loose/i);
    });
  });

  describe("snoozed tabs in Rooms", () => {
    const titles = (sel: string) => [...env.root.querySelectorAll(`${sel} .sb-r .t`)].map((x) => x.textContent);
    const lunch = () => entry("term", "Lunch menu", { snoozedUntil: Date.now() + 3_600_000 });

    it("wait under Later, folded, and are in no other list", () => {
      sidebarEntries.value = [entry("term", "build log"), lunch()];
      draw();
      expect(titles(".rm-hall")).toEqual(["build log"]);
      expect(env.root.querySelector(".rm-hall-head .num")?.textContent).toBe("1");
      const pill = env.root.querySelector<HTMLButtonElement>('.th-later button[aria-label="Later, 1 snoozed"]');
      expect(pill?.getAttribute("aria-expanded")).toBe("false");
      expect(titles(".th-later")).toEqual([]);
      act(() => pill?.click());
      expect(titles(".th-later")).toEqual(["Lunch menu"]);
      expect(env.root.querySelector(".th-later .sb-item .sb-r")?.getAttribute("aria-label")).toContain("Snoozed until");
    });

    it("leave the room they were in, and come back to it when their time comes", () => {
      const inRoom = entry("browser", "Notes on tides", { ownerInstance: "b", state: { active: true } });
      sidebarEntries.value = [inRoom];
      act(() => { saveAsRoom({ name: "Writing" }); });
      draw();
      expect(titles(".rm-tabs")).toEqual(["Notes on tides"]);
      act(() => { sidebarEntries.value = [{ ...inRoom, snoozedUntil: Date.now() + 3_600_000 }]; });
      expect(titles(".rm-tabs")).toEqual([]);
      expect(env.root.querySelector('[aria-label="Later, 1 snoozed"]')).not.toBeNull();
      act(() => { sidebarEntries.value = [{ ...inRoom, snoozedUntil: Date.now() - 1 }]; });
      expect(titles(".rm-tabs")).toEqual(["Notes on tides"]);
      expect(env.root.querySelector(".th-later")).toBeNull();
    });

    it("draws no Later when nothing is snoozed", () => {
      sidebarEntries.value = [entry("term", "build log")];
      draw();
      expect(env.root.querySelector(".th-later")).toBeNull();
    });
  });

  describe("the miniature", () => {
    const roomOf = (items: ViewItem[], mode: 1 | 2 | 3 = 2, dockSpan?: "first" | "all") =>
      roomFromArrangement({ mode, items, ...(dockSpan ? { dockSpan } : {}) }, [], { maxCols: 3, now: 0 }, { id: "rm_test0001", name: "T", origin: "save" });

    it("draws a cell per column, the dock as a band and the side panel as a notch", () => {
      const r = roomOf([v("a", "browser"), v("b", "editor"), v("c", "term"), v("d", "term", "dock"), v("s", "editor", "sidebar-panel")], 3, "all");
      act(() => render(h(Miniature, { room: r, size: "small" }), env.root));
      const box = env.root.querySelector(".rm-mini")!;
      expect(box.getAttribute("aria-hidden")).toBe("true");
      expect(box.querySelectorAll(".rm-cell:not([data-dock])")).toHaveLength(3);
      expect(box.querySelector<HTMLElement>(".rm-cell[data-dock]")!.style.gridColumn).toBe("1 / -1");
      expect(box.querySelector(".rm-notch")).not.toBeNull();
      expect(box.querySelector("button")).toBeNull();
    });

    it("gives the big one grips as separators, and none when the window is too narrow", () => {
      const r = roomOf([v("a", "browser"), v("b", "editor")]);
      act(() => render(h(Miniature, { room: r, size: "big", focusKey: "c0" }), env.root));
      const grip = env.root.querySelector('[role="separator"]')!;
      expect(grip.getAttribute("aria-label")).toBe("Resize panes 1 and 2");
      expect(grip.getAttribute("aria-valuetext")).toMatch(/percent, \d+ percent$/);
      act(() => { winW.value = 900; });
      expect(env.root.querySelector('[role="separator"]')).toBeNull();
      expect(env.root.querySelector(".rm-cell[data-hidden]")?.getAttribute("aria-label")).toBe("Editor pane, hidden, window too narrow");
    });

    it("marks an app that is not installed", () => {
      const r = roomOf([v("a", "browser"), v("b", "linear")]);
      act(() => render(h(Miniature, { room: r, size: "big" }), env.root));
      expect(env.root.querySelector(".rm-cell[data-missing]")?.getAttribute("aria-label")).toBe("linear pane, app not installed");
    });

    it("turns its motion off under reduced motion unless the person chose full motion", () => {
      const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "rooms.css"), "utf8");
      expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion="full"\]\) \.rm-here \.rm-mini\.big \{ animation: none; \}/);
    });
  });
});

describe("Rooms · all tabs", () => {
  /** The value, or a failed test that says what was missing (no non-null assertions: the Biome ratchet). */

  const entry = (appId: string, id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "tab", title: id, ...extra });

  const T0 = new Date(2026, 11, 11, 9, 0, 0, 0).getTime();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    apps.value = [app("browser", "Browser"), app("editor", "Editor"), app("term", "Terminal")];
    sidebarEntries.value = [];
    layout.value = { mode: 2, items: [v("b", "browser"), v("e", "editor")] };
    focusedId.value = "b";
  });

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
      const row = must(env.root.querySelector<HTMLElement>('[role="listbox"][aria-label="Rooms"] [role="option"]'));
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
      const row = must(env.root.querySelector<HTMLElement>('[role="listbox"][aria-label="Rooms"] [role="option"]'));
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
      expect(env.root.querySelector(".rm-flat")).toBeNull();
      act(() => env.root.querySelector<HTMLButtonElement>(".rm-flat-tgl")?.click());
      expect(roomsFlat.value).toBe(true);
      const flat = must(env.root.querySelector<HTMLElement>('section.rm-flat[aria-label="All tabs, newest first"]'));
      expect(flat).not.toBeNull();
      // The rooms list and the hallway give way to the one list.
      expect(env.root.querySelector('[role="listbox"][aria-label="Rooms"]')).toBeNull();
      expect(env.root.querySelector(".rm-hall")).toBeNull();
      const rows = [...flat.querySelectorAll<HTMLElement>("[data-entry]")];
      expect(rows.map((x) => x.dataset.entry?.split("\u001f")[1])).toEqual(["zsh", "Old page"]);
      expect([...flat.querySelectorAll(".rm-where")].map((x) => x.textContent)).toEqual(["Run", "Write"]);
      act(() => flat.querySelector<HTMLButtonElement>(".rm-flat-back")?.click());
      expect(roomsFlat.value).toBe(false);
      expect(env.root.querySelector('[role="listbox"][aria-label="Rooms"]')).not.toBeNull();

      act(() => env.root.querySelector<HTMLButtonElement>(".rm-flat-tgl")?.click());
      act(() => { env.root.querySelector(".rm-flat")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      expect(roomsFlat.value).toBe(false);
    });

    it("a tab in no room keeps its whole width: only its spoken name says so", () => {
      apps.value = [...apps.value, app("notes", "Notes")];
      sidebarEntries.value = [entry("notes", "Lunch menu", { lastActiveAt: T0 - 5_000 })];
      twoRooms();
      draw();
      act(() => env.root.querySelector<HTMLButtonElement>(".rm-flat-tgl")?.click());
      const row = must(env.root.querySelector<HTMLElement>(".rm-flat .sb-r"));
      expect(row.querySelector(".rm-where")).toBeNull();
      expect(row.getAttribute("aria-label")).toContain("not in a room");
    });

    it("offers no All tabs before there is a room", () => {
      draw();
      expect(env.root.querySelector(".rm-flat-tgl")).toBeNull();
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
});

describe("Rooms · drift", () => {
  const must = <T,>(x: T | null | undefined, what: string): T => { if (x == null) throw new Error(`missing ${what}`); return x; };
  // Midday today, so "today" counts never cross midnight whatever time the suite runs.
  const NOW = new Date().setHours(12, 0, 0, 0);
  const MIN = 60_000;

  function room(id: string, name: string, ago: number, appIds: string[], o: Partial<Room> = {}): Room {
    const l: ShellLayout = { mode: appIds.length as 1 | 2, items: appIds.map((a, i) => v(`${id}${i}`, a)) };
    const r = roomFromArrangement(l, [], { maxCols: 3, now: NOW - 10 * 60 * MIN }, { id, name, origin: "save" });
    return { ...r, visitedAt: NOW - ago, visits: [NOW - ago], ...o };
  }
  // Recency order: Docs, Run, Mail, Planning. Only Mail shows Terminal, so a Terminal approval is Mail's.
  const docs = room("rm_docs0000", "Docs and review", 10 * MIN, ["browser", "editor"]);
  const run = room("rm_runn0000", "Run and watch", 30 * MIN, ["browser", "editor"]);
  const mail = room("rm_mail0000", "Mail triage", 60 * MIN, ["term", "browser"]);
  const plan = room("rm_plan0000", "Planning", 90 * MIN, ["editor", "browser"]);
  const ask = (id: string) => ({ id, kind: "action", actor: { kind: "app", appId: "term" }, appId: "term", summary: "Run a command", detail: {}, risk: "low", status: "pending", limits: {}, createdAt: NOW, expiresAt: NOW + 60 * MIN, routedTo: "shell" }) as never;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    apps.value = [app("browser", "Browser"), app("editor", "Editor"), app("term", "Terminal")];
    sidebarEntries.value = [];
    layout.value = { mode: 1, items: [v("x", "browser")] };
    focusedId.value = "x";
    roomsState.value = { v: 1, rooms: [docs, run, mail, plan], seen: {}, dismissed: [] };
    labDrift.value = false;
  });
  const names = () => [...env.root.querySelectorAll<HTMLElement>(".rm-list .rm-row .nm")].map((n) => n.textContent);
  const whys = () => [...env.root.querySelectorAll<HTMLElement>(".rm-list .rm-row")].map((r) => r.querySelector(".rm-why")?.textContent ?? "");
  const toggle = (label: string) => must([...env.root.querySelectorAll<HTMLButtonElement>('fieldset[aria-label="Order rooms by"] button')].find((b) => b.textContent === label), label);
  const list = () => must(env.root.querySelector<HTMLElement>('.rm-list[role="listbox"]'), "the list");

  describe("Rooms that drift", () => {
    it("with the lab off there is no choice and the list is in Recency order, even with Pull kept", () => {
      localStorage.setItem(DRIFT_KEY, JSON.stringify("pull"));
      driftSortPref.value = "pull";
      pendingRequests.value = [ask("q1")];
      draw();
      expect(env.root.querySelector('[aria-label="Order rooms by"]')).toBeNull();
      expect(driftSort.value).toBe("recent");
      expect(names()).toEqual(["Docs and review", "Run and watch", "Mail triage", "Planning"]);
      expect(whys().every((w) => w === "")).toBe(true);
    });

    it("Pull floats the room that waits on you and says why; Recency is one press back; the choice stays on this device", () => {
      labDrift.value = true;
      pendingRequests.value = [ask("q1")];
      draw();
      expect(toggle("Recency").getAttribute("aria-pressed")).toBe("true");
      expect(names()[0]).toBe("Docs and review");
      act(() => toggle("Pull").click());
      expect(toggle("Pull").getAttribute("aria-pressed")).toBe("true");
      expect(JSON.parse(localStorage.getItem(DRIFT_KEY) ?? "null")).toBe("pull");
      expect(names()).toEqual(["Mail triage", "Docs and review", "Run and watch", "Planning"]);
      expect(whys()).toEqual(["Waiting on you: 1 approval", "", "", ""]);
      const row = must(env.root.querySelector<HTMLElement>('[data-room-row="rm_mail0000"]'), '[data-room-row="rm_mail0000"]');
      expect(row.getAttribute("aria-label")).toContain("Moved up: Waiting on you: 1 approval.");
      // Rows that only moved down, or did not move, carry no line.
      expect(must(env.root.querySelector('[data-room-row="rm_docs0000"]'), '[data-room-row="rm_docs0000"]').hasAttribute("data-why")).toBe(false);
      act(() => toggle("Recency").click());
      expect(names()).toEqual(["Docs and review", "Run and watch", "Mail triage", "Planning"]);
      expect(whys().every((w) => w === "")).toBe(true);
      expect(JSON.parse(localStorage.getItem(DRIFT_KEY) ?? "null")).toBe("recent");
    });

    it("a room you keep coming back to today floats up and says so", () => {
      labDrift.value = true;
      driftSortPref.value = "pull";
      const back = { ...plan, visits: [NOW - 5 * MIN, NOW - 4 * MIN, NOW - 3 * MIN, NOW - 90 * MIN] };
      roomsState.value = { v: 1, rooms: [docs, run, mail, back], seen: {}, dismissed: [] };
      draw();
      expect(names()[0]).toBe("Planning");
      expect(whys()[0]).toBe("You came back 4 times today");
    });

    it("never moves a row under the pointer or the focus; after being away from the list, it follows again", () => {
      vi.useRealTimers();
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      labDrift.value = true;
      driftSortPref.value = "pull";
      draw();
      expect(names()).toEqual(["Docs and review", "Run and watch", "Mail triage", "Planning"]);
      act(() => { list().dispatchEvent(new Event("pointerenter")); });
      act(() => { pendingRequests.value = [ask("q1")]; });
      act(() => { vi.advanceTimersByTime(AWAY_MS * 2); });
      expect(names()).toEqual(["Docs and review", "Run and watch", "Mail triage", "Planning"]);
      // Pointer gone, but the keyboard focus is on a row: still held.
      act(() => { must(env.root.querySelector<HTMLElement>('[data-room-row="rm_runn0000"]'), '[data-room-row="rm_runn0000"]').focus(); });
      act(() => { list().dispatchEvent(new Event("pointerleave")); });
      act(() => { vi.advanceTimersByTime(AWAY_MS * 2); });
      expect(names()).toEqual(["Docs and review", "Run and watch", "Mail triage", "Planning"]);
      // Focus leaves too: not straight away…
      act(() => { (document.activeElement as HTMLElement | null)?.blur(); });
      act(() => { vi.advanceTimersByTime(AWAY_MS - 1_000); });
      expect(names()[0]).toBe("Docs and review");
      // …but once away for long enough.
      act(() => { vi.advanceTimersByTime(2_000); });
      expect(names()).toEqual(["Mail triage", "Docs and review", "Run and watch", "Planning"]);
      expect(whys()[0]).toBe("Waiting on you: 1 approval");
    });

    it("opening the list again takes the order afresh", () => {
      labDrift.value = true;
      driftSortPref.value = "pull";
      draw();
      act(() => { list().dispatchEvent(new Event("pointerenter")); });
      act(() => { pendingRequests.value = [ask("q1")]; });
      expect(names()[0]).toBe("Docs and review");
      act(() => render(null, env.root));
      draw();
      expect(names()[0]).toBe("Mail triage");
    });

    const fakeAll = () => { vi.useRealTimers(); vi.useFakeTimers(); vi.setSystemTime(NOW); };
    const RECENCY = ["Docs and review", "Run and watch", "Mail triage", "Planning"];

    it("with the lab off (or Recency chosen) nothing is listened to and no timer runs", () => {
      fakeAll();
      const types: string[] = [];
      const add = vi.spyOn(EventTarget.prototype, "addEventListener").mockImplementation((t: string) => { types.push(t); });
      driftSortPref.value = "pull";
      draw();
      expect(vi.getTimerCount()).toBe(0);
      expect(types.filter((t) => t === "pointerenter" || t === "focusin" || t === "visibilitychange")).toEqual([]);
      add.mockRestore();
      labDrift.value = true;
      driftSortPref.value = "recent";
      act(() => render(null, env.root));
      draw();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("turning the lab off mid-hold restores the old order at once and clears the timer", () => {
      fakeAll();
      labDrift.value = true;
      driftSortPref.value = "pull";
      draw();
      act(() => { list().dispatchEvent(new Event("pointerenter")); });
      act(() => { pendingRequests.value = [ask("q1")]; });
      act(() => { list().dispatchEvent(new Event("pointerleave")); });
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      act(() => { labDrift.value = false; });
      expect(names()).toEqual(RECENCY);
      expect(vi.getTimerCount()).toBe(0);
      expect(env.root.querySelector('[aria-label="Order rooms by"]')).toBeNull();
    });

    it("a drag of a sidebar row over the list counts as the pointer being on it: no row moves under it", () => {
      fakeAll();
      labDrift.value = true;
      driftSortPref.value = "pull";
      draw();
      act(() => { vi.advanceTimersByTime(AWAY_MS * 2); });
      act(() => { sbDrag.value = { appId: "term", id: "t1", kind: "tab", title: "t" } as never; });
      act(() => { pendingRequests.value = [ask("q1")]; });
      act(() => { vi.advanceTimersByTime(AWAY_MS * 2); });
      expect(names()).toEqual(RECENCY);
      act(() => { sbDrag.value = null; });
      act(() => { vi.advanceTimersByTime(AWAY_MS + 1_000); });
      expect(names()[0]).toBe("Mail triage");
    });

    it("a hidden window settles the order even with the pointer or focus left on the list", () => {
      fakeAll();
      labDrift.value = true;
      driftSortPref.value = "pull";
      draw();
      act(() => { list().dispatchEvent(new Event("pointerenter")); });
      act(() => { pendingRequests.value = [ask("q1")]; });
      expect(names()).toEqual(RECENCY);
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      try {
        act(() => { document.dispatchEvent(new Event("visibilitychange")); });
        expect(names()[0]).toBe("Mail triage");
      } finally {
        Reflect.deleteProperty(document, "visibilityState");
      }
    });

    it("in forced colours the pressed choice and its focus ring are drawn in system colours", () => {
      const css = readFileSync("src/frame/sidebar/rooms.css", "utf8");
      const forced = css.slice(css.indexOf("@media (forced-colors: active)"));
      expect(forced).toContain('.rm-order-b[aria-pressed="true"]');
      expect(forced).toContain(".rm-order-b:focus-visible");
    });

    it("placed rooms stay where they are", () => {
      labDrift.value = true;
      driftSortPref.value = "pull";
      roomsState.value = { v: 1, rooms: [{ ...docs, pinned: true, order: 0 }, run, mail, plan], seen: {}, dismissed: [] };
      pendingRequests.value = [ask("q1")];
      draw();
      expect(names()).toEqual(["Docs and review", "Mail triage", "Run and watch", "Planning"]);
    });

    it("the arrow keys walk the drawn order, and Alt+Up places a room as it shows", () => {
      labDrift.value = true;
      driftSortPref.value = "pull";
      pendingRequests.value = [ask("q1")];
      draw();
      const first = must(env.root.querySelector<HTMLElement>('[data-room-row="rm_mail0000"]'), '[data-room-row="rm_mail0000"]');
      expect(first.tabIndex).toBe(0);
      act(() => { first.focus(); first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
      return new Promise<void>((done) => requestAnimationFrame(() => {
        expect((document.activeElement as HTMLElement).dataset.roomRow).toBe("rm_docs0000");
        // Alt+Up on Run and watch (third as drawn): Mail and Run are placed in that order, and stay put.
        const runRow = must(env.root.querySelector<HTMLElement>('[data-room-row="rm_runn0000"]'), '[data-room-row="rm_runn0000"]');
        act(() => { runRow.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true })); });
        expect(names()).toEqual(["Mail triage", "Run and watch", "Docs and review", "Planning"]);
        const placed = roomsState.value.rooms.filter((r) => r.pinned).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((r) => r.id);
        expect(placed).toEqual(["rm_mail0000", "rm_runn0000"]);
        done();
      }));
    });

    it("the palette offers the order you are not in, only with the lab on and Rooms in the sidebar", () => {
      const cmd = (n: string) => must(ROOMS_PALETTE_COMMANDS.find((c) => c.name === n), n);
      const was = sidebarLayout.value;
      sidebarLayout.value = "rooms";
      expect(cmd("rooms.orderPull").available()).toBe(false);
      labDrift.value = true;
      expect(cmd("rooms.orderPull").available()).toBe(true);
      expect(cmd("rooms.orderRecent").available()).toBe(false);
      act(() => must(ROOMS_COMMANDS["rooms.orderPull"], "rooms.orderPull")());
      expect(driftSort.value).toBe("pull");
      expect(cmd("rooms.orderPull").available()).toBe(false);
      expect(cmd("rooms.orderRecent").available()).toBe(true);
      act(() => must(ROOMS_COMMANDS["rooms.orderRecent"], "rooms.orderRecent")());
      expect(driftSort.value).toBe("recent");
      sidebarLayout.value = was;
      labDrift.value = false;
    });
  });

  describe("Rooms that drift: rows that move, move", () => {
    const ROW = 56;
    let frames: FrameRequestCallback[];
    const row = (id: string) => must(env.root.querySelector<HTMLElement>(`[data-room-row="${id}"]`), id);
    const runFrames = () => act(() => { for (const f of frames.splice(0)) f(0); });
    beforeEach(() => {
      frames = [];
      vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
      vi.stubGlobal("cancelAnimationFrame", () => {});
      // Layout stand-in: each room row is one 56 px row at its place in the list; everything else sits at the origin.
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        const rows = this.classList.contains("rm-row") && this.parentElement ? [...this.parentElement.querySelectorAll(":scope > .rm-row")] : [];
        const top = rows.indexOf(this) * ROW;
        return { left: 0, top: Math.max(0, top), right: 200, bottom: Math.max(0, top) + ROW, width: 200, height: ROW, x: 0, y: Math.max(0, top), toJSON: () => ({}) } as DOMRect;
      });
    });
    afterEach(() => {
      document.documentElement.removeAttribute("data-motion");
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("picking Pull slides each moved row from its old place to its new one, briefly", () => {
      labDrift.value = true;
      pendingRequests.value = [ask("q1")];
      draw();
      expect(row("rm_mail0000").dataset.flipKey).toBe("rm_mail0000");
      act(() => toggle("Pull").click());
      expect(names()).toEqual(["Mail triage", "Docs and review", "Run and watch", "Planning"]);
      // Mail went from the third row to the first: it starts two rows lower. Docs and Run each went down one row.
      expect(row("rm_mail0000").style.transform).toBe(`translate(0px, ${2 * ROW}px)`);
      expect(row("rm_docs0000").style.transform).toBe(`translate(0px, ${-ROW}px)`);
      expect(row("rm_runn0000").style.transform).toBe(`translate(0px, ${-ROW}px)`);
      expect(row("rm_plan0000").style.transform).toBe("");
      runFrames();
      expect(row("rm_mail0000").style.transform).toBe("");
      expect(row("rm_mail0000").style.transition).toContain("--dur-layout");
      act(() => { row("rm_mail0000").dispatchEvent(new Event("transitionend")); });
      expect(row("rm_mail0000").style.transition).toBe("");
    });

    it("with Mini's own reduced motion, or the system's, the rows are simply in place", () => {
      labDrift.value = true;
      pendingRequests.value = [ask("q1")];
      applyMotion("reduced");
      draw();
      act(() => toggle("Pull").click());
      expect(names()[0]).toBe("Mail triage");
      expect(env.root.querySelectorAll<HTMLElement>(".rm-row[style*=translate]")).toHaveLength(0);
      expect(frames).toHaveLength(0);
      act(() => toggle("Recency").click());

      applyMotion("system");
      vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("prefers-reduced-motion"), media: q, addEventListener() {}, removeEventListener() {} }));
      act(() => toggle("Pull").click());
      expect(names()[0]).toBe("Mail triage");
      expect(env.root.querySelectorAll<HTMLElement>(".rm-row[style*=translate]")).toHaveLength(0);
    });

    it("with the lab off rows take no part and nothing slides", () => {
      draw();
      expect(row("rm_mail0000").hasAttribute("data-flip-key")).toBe(false);
      // Alt+Up places a room in Recency order: it moves, without a slide.
      act(() => { row("rm_mail0000").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true })); });
      expect(names()).toEqual(["Docs and review", "Mail triage", "Run and watch", "Planning"]);
      expect(env.root.querySelectorAll<HTMLElement>(".rm-row[style*=translate]")).toHaveLength(0);
    });

    it("the keyboard focus stays on the same room while it moves", () => {
      labDrift.value = true;
      driftSortPref.value = "pull";
      pendingRequests.value = [ask("q1")];
      draw();
      expect(names()).toEqual(["Mail triage", "Docs and review", "Run and watch", "Planning"]);
      const mailRow = row("rm_mail0000");
      act(() => { mailRow.focus(); });
      // Alt+Down twice: Mail triage steps below Docs, then below Run, sliding each time, and the focus never leaves it (no frame
      // has run yet, so it is not the arrow key's own refocus that keeps it; moving a focused row in the page drops its focus).
      act(() => { mailRow.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true })); });
      expect(names()).toEqual(["Docs and review", "Mail triage", "Run and watch", "Planning"]);
      expect(document.activeElement).toBe(mailRow);
      expect(mailRow.style.transform).toBe(`translate(0px, ${-ROW}px)`);
      act(() => { mailRow.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true })); });
      expect(names()).toEqual(["Docs and review", "Run and watch", "Mail triage", "Planning"]);
      expect(document.activeElement).toBe(mailRow);
    });

    describe("deferred Room keyboard focus", () => {
      const press = (from: HTMLElement, key: string) => {
        const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
        act(() => { from.dispatchEvent(ev); });
        expect(ev.defaultPrevented).toBe(true);
      };

      beforeEach(() => {
        labDrift.value = true;
        driftSortPref.value = "pull";
        draw();
        runFrames();
        expect(pendingRequests.value).toEqual([]);
        expect(names()).toEqual(["Docs and review", "Run and watch", "Mail triage", "Planning"]);
      });

      it.each(["outside the list", "on another Room row"])("keeps a newer focus move %s", (where) => {
        const before = layout.value;
        const savedRooms = roomsState.value;
        const docsRow = row(docs.id);
        const runRow = row(run.id);
        const mailRow = row(mail.id);
        const outside = document.createElement("button");
        document.body.appendChild(outside);
        try {
          act(() => docsRow.focus());
          press(docsRow, "ArrowDown");
          runFrames();
          expect(document.activeElement).toBe(runRow);
          expect(runRow.tabIndex).toBe(0);

          press(runRow, "ArrowDown");
          const newer = where === "outside the list" ? outside : row(plan.id);
          act(() => newer.focus());
          expect(document.activeElement).toBe(newer);
          runFrames();
          expect.soft(document.activeElement).toBe(newer);
          expect.soft(mailRow.tabIndex).toBe(-1);
          expect(layout.value).toBe(before);
          expect(roomsState.value).toBe(savedRooms);
        } finally {
          outside.remove();
        }
      });

      it("lands only the newest queued Room key command", () => {
        const origin = row(docs.id);
        const older = row(run.id);
        const newest = row(plan.id);
        let olderLandings = 0;
        older.addEventListener("focus", () => { olderLandings += 1; });
        act(() => origin.focus());
        press(origin, "ArrowDown");
        press(origin, "End");
        runFrames();
        expect(document.activeElement).toBe(newest);
        expect(newest.tabIndex).toBe(0);
        expect(olderLandings).toBe(0);
      });

      it("moves one row for two ArrowDowns before a frame, then one more on the next frame", () => {
        const first = row(docs.id);
        const second = row(run.id);
        const third = row(mail.id);
        act(() => first.focus());
        press(first, "ArrowDown");
        press(first, "ArrowDown");
        runFrames();
        expect(document.activeElement).toBe(second);
        expect(second.tabIndex).toBe(0);

        press(second, "ArrowDown");
        runFrames();
        expect(document.activeElement).toBe(third);
        expect(third.tabIndex).toBe(0);
      });

      it("keeps the focused tab stop when the queued target vanishes during a synthetic drag", () => {
        const wasDragging = sbDrag.value;
        const first = row(docs.id);
        const staying = row(run.id);
        const target = row(mail.id);
        const savedRooms = roomsState.value;
        act(() => first.focus());
        press(first, "ArrowDown");
        runFrames();
        expect(document.activeElement).toBe(staying);
        try {
          // Only the drag-presence signal is simulated; no drop or move operation.
          act(() => { sbDrag.value = { appId: "term", id: "test-drag", kind: "tab", title: "Fictional" } as never; });
          press(staying, "ArrowDown");
          act(() => { roomsState.value = { ...savedRooms, rooms: savedRooms.rooms.filter((room) => room.id !== mail.id) }; });
          expect(target.isConnected).toBe(false);
          runFrames();
          expect(document.activeElement).toBe(staying);
          expect(staying.tabIndex).toBe(0);
          expect(first.tabIndex).toBe(-1);
        } finally {
          act(() => { sbDrag.value = wasDragging; });
        }
      });

      it("recovers on the intended row when the origin was removed and nothing took focus", () => {
        const origin = row(docs.id);
        const next = row(run.id);
        const savedRooms = roomsState.value;
        act(() => origin.focus());
        press(origin, "ArrowDown");
        // Simulate another render removing this fictional row, not a Delete command or a persisted change.
        act(() => { roomsState.value = { ...savedRooms, rooms: savedRooms.rooms.filter((room) => room.id !== docs.id) }; });
        expect(origin.isConnected).toBe(false);
        expect([null, document.body, document.documentElement, origin]).toContain(document.activeElement);
        runFrames();
        expect(document.activeElement).toBe(next);
        expect(next.tabIndex).toBe(0);
      });
    });

    it("the focus is not pulled back when it went somewhere else on purpose", () => {
      labDrift.value = true;
      pendingRequests.value = [ask("q1")];
      draw();
      act(() => { row("rm_runn0000").focus(); });
      const pull = toggle("Pull");
      act(() => { pull.focus(); pull.click(); });
      expect(names()[0]).toBe("Mail triage");
      expect(document.activeElement).toBe(pull);
    });
  });
});

describe("Rooms · kin", () => {
  const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ...extra });
  const THREAD = [
    tab("t1", { title: "Ring buffers", lastActiveAt: 5 }),
    tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], lastActiveAt: 4 }),
    tab("t3", { title: "Back pressure", from: [{ rel: "opened", id: "t2" }], lastActiveAt: 3 }),
    tab("t9", { title: "Lunch menu", lastActiveAt: 2 }),
  ];

  let onMenu: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    apps.value = [app("browser", "Browser"), app("editor", "Editor")];
    sidebarEntries.value = THREAD;
    layout.value = { mode: 2, items: [v("b", "browser"), v("e", "editor")] };
    focusedId.value = "b";
    onMenu = vi.fn();
    vi.mocked(sidebarCommand).mockClear();
  });
  const draw = () => act(() => render(h(RoomsList, { onMenu }), env.root));
  const rowOf = (id: string) => env.root.querySelector<HTMLElement>(`[data-entry="browser\u001f${id}"]`)!;
  const btnOf = (id: string) => rowOf(id).querySelector<HTMLButtonElement>(".sb-r")!;
  const menuOf = (id: string): MenuAt => {
    onMenu.mockClear();
    act(() => { rowOf(id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 })); });
    return onMenu.mock.calls.at(-1)![0] as MenuAt;
  };

  describe("Kin in Rooms, lab off", () => {
    it("changes nothing: no mark, no menu item, K does nothing, nothing stored", () => {
      draw();
      expect(env.root.querySelector(".rm-kin-mark")).toBeNull();
      expect(menuOf("t2").kin).toBeUndefined();
      press(btnOf("t2"), "k");
      expect(kinShown.value).toBeNull();
      expect(env.root.querySelector(".rm-kin")).toBeNull();
      layout.value = { mode: 2, items: [v("b", "browser"), v("e", "editor")] };
      sidebarEntries.value = THREAD.map((e) => ({ ...e, ownerInstance: "b" }));
      saveAsRoom({ name: "Research" });
      expect(JSON.stringify(roomsState.value)).not.toContain("\"from\"");
    });
  });

  describe("Kin in Rooms, lab on", () => {
    beforeEach(() => { labKin.value = true; });

    it("marks rows that have kin, and only those, with words in plain language", () => {
      draw();
      const marked = ["t1", "t2", "t3", "t9"].filter((id) => rowOf(id).querySelector(".rm-kin-mark"));
      expect(marked).toEqual(["t1", "t2", "t3"]);
      expect(rowOf("t2").querySelector(".rm-kin-mark")!.getAttribute("title")).toBe("Opened from Ring buffers, 2 related");
      expect(btnOf("t2").getAttribute("aria-label")).toContain("Opened from Ring buffers");
      expect(btnOf("t9").getAttribute("aria-label")).not.toContain("related");
    });

    it("offers Show kin in the row menu, and the menu draws it", () => {
      draw();
      expect(menuOf("t9").kin).toBeUndefined();
      const m = menuOf("t2");
      expect(m.kin).toMatchObject({ shown: false });
      const host = document.createElement("div");
      document.body.appendChild(host);
      act(() => render(h(EntryMenu, { m, onClose: () => {}, onSnooze: () => {} }), host));
      const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("Show related"));
      expect(item).toBeTruthy();
      act(() => item!.click());
      expect(kinShown.value).toBe("browser\u001ft2");
      act(() => render(null, host));
      host.remove();
    });

    it("Show kin lists the thread under the row, labels relatives, dims the rest, and Escape puts it back", async () => {
      draw();
      act(() => { menuOf("t2").kin!.run(); });
      await Promise.resolve();
      expect(politeText.value).toBe("Showing 2 related: 1 opened it, 1 opened from it");
      const panel = env.root.querySelector<HTMLElement>("section.rm-kin")!;
      expect(panel.getAttribute("aria-label")).toBe("Related to Durable queues");
      expect(rowOf("t2").nextElementSibling).toBe(panel); // inline, right under its row
      expect(panel.querySelector(".rm-kin-head")!.textContent).toContain("Opened from Ring buffers");
      const items = [...panel.querySelectorAll<HTMLButtonElement>(".rm-kin-item")];
      expect(items.map((b) => b.getAttribute("aria-label"))).toEqual(["Ring buffers, opened it", "Back pressure, opened from it"]);
      expect(rowOf("t1").querySelector(".rm-kin-rel")!.textContent).toBe("opened it");
      expect(rowOf("t3").querySelector(".rm-kin-rel")!.textContent).toBe("opened from it");
      expect(rowOf("t9").classList.contains("dim")).toBe(true);
      expect(rowOf("t1").classList.contains("dim")).toBe(false);
      expect(rowOf("t2").classList.contains("dim")).toBe(false);
      expect(env.root.querySelector(".rm-body")!.hasAttribute("data-kin")).toBe(true);
      // Arrow keys move through the thread; pressing one opens it; looking changed nothing.
      items[0].focus();
      press(items[0], "ArrowDown");
      expect(document.activeElement).toBe(items[1]);
      act(() => items[1].click());
      expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(expect.objectContaining({ id: "t3" }), "activate");
      press(items[1], "Escape");
      expect(kinShown.value).toBeNull();
      expect(env.root.querySelector(".rm-kin")).toBeNull();
      expect(env.root.querySelector(".sb-item.dim")).toBeNull();
      expect(sidebarEntries.value).toBe(THREAD);
    });

    it("K on a focused row shows its kin and K again hides it; a row with none says so", async () => {
      draw();
      press(btnOf("t3"), "k");
      expect(kinShown.value).toBe("browser\u001ft3");
      expect(env.root.querySelectorAll(".rm-kin-item")).toHaveLength(2); // its opener, and where that came from
      press(btnOf("t3"), "K");
      expect(kinShown.value).toBeNull();
      press(btnOf("t9"), "k");
      expect(kinShown.value).toBeNull();
      await Promise.resolve();
      expect(politeText.value).toBe("No related tabs");
    });

    it("pulling the last tab's thread lights the whole chain back to where it started, keyboard first, with a way back", async () => {
      draw();
      btnOf("t3").focus();
      press(btnOf("t3"), "k");
      await Promise.resolve();
      expect(politeText.value).toBe("Showing 2 related: 1 further back, 1 opened it");
      const panel = env.root.querySelector<HTMLElement>("section.rm-kin")!;
      expect(rowOf("t3").nextElementSibling).toBe(panel);
      expect(panel.querySelector(".rm-kin-head")!.textContent).toContain("Opened from Durable queues");
      const items = [...panel.querySelectorAll<HTMLButtonElement>(".rm-kin-item")];
      // The thread reads from where it started: Ring buffers opened Durable queues, which opened this tab.
      expect(items.map((b) => b.getAttribute("aria-label"))).toEqual(["Ring buffers, opened Durable queues", "Durable queues, opened it"]);
      const here = panel.querySelector<HTMLElement>(".rm-kin-here")!;
      expect(here.getAttribute("aria-current")).toBe("true");
      expect(here.textContent).toBe("Back pressurethis tab");
      expect(here.compareDocumentPosition(items[1]) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy(); // after the steps back
      expect([...panel.querySelectorAll("li")].map((li) => (li as HTMLElement).style.getPropertyValue("--rm-kin-d"))).toEqual(["0", "1", "2"]);
      // Every row on the thread is lit and says which way it is; the rest step back.
      expect(rowOf("t1").querySelector(".rm-kin-rel")!.textContent).toBe("further back");
      expect(rowOf("t2").querySelector(".rm-kin-rel")!.textContent).toBe("opened it");
      expect(btnOf("t1").getAttribute("aria-label")).toContain("opened Durable queues");
      expect(["t1", "t2", "t3", "t9"].filter((id) => rowOf(id).classList.contains("dim"))).toEqual(["t9"]);
      // Focus lands in the thread; arrows move over the steps only (not the row itself); Done puts everything back.
      expect(document.activeElement).toBe(items[0]);
      press(items[0], "ArrowDown");
      expect(document.activeElement).toBe(items[1]);
      press(items[1], "ArrowDown");
      expect(document.activeElement).toBe(items[1]);
      press(items[1], "Home");
      expect(document.activeElement).toBe(items[0]);
      act(() => panel.querySelector<HTMLButtonElement>(".rm-kin-head button")!.click());
      await new Promise((r) => requestAnimationFrame(r));
      expect(kinShown.value).toBeNull();
      expect(env.root.querySelector(".rm-kin")).toBeNull();
      expect(env.root.querySelector(".rm-kin-rel")).toBeNull();
      expect(env.root.querySelector(".sb-item.dim")).toBeNull();
      expect(document.activeElement).toBe(btnOf("t3"));
      await Promise.resolve();
      expect(politeText.value).toBe("Showing all tabs");
    });

    it("from the middle of the chain the thread goes both ways, and Escape on a row puts it back", async () => {
      sidebarEntries.value = [...THREAD, tab("t4", { title: "Credit flow", from: [{ rel: "opened", id: "t3" }], lastActiveAt: 1 })];
      draw();
      press(btnOf("t2"), "k");
      const items = [...env.root.querySelectorAll<HTMLButtonElement>(".rm-kin-item")];
      expect(items.map((b) => b.getAttribute("aria-label"))).toEqual(["Ring buffers, opened it", "Back pressure, opened from it", "Credit flow, opened from Back pressure"]);
      expect(rowOf("t4").querySelector(".rm-kin-rel")!.textContent).toBe("further on");
      expect(rowOf("t4").classList.contains("dim")).toBe(false);
      btnOf("t9").focus();
      press(btnOf("t9"), "Escape");
      await new Promise((r) => requestAnimationFrame(r));
      expect(kinShown.value).toBeNull();
      expect(document.activeElement).toBe(btnOf("t2"));
    });

    it("a short thread draws as before: no row of its own, no indent", () => {
      draw();
      press(btnOf("t2"), "k");
      expect(env.root.querySelector(".rm-kin-here")).toBeNull();
      expect(env.root.querySelector(".rm-kin-list")!.hasAttribute("data-long")).toBe(false);
    });

    it("the mark on a row that opened 15 tabs counts them all: 15 related", () => {
      sidebarEntries.value = [tab("t1", { title: "Ring buffers", lastActiveAt: 100 }), ...Array.from({ length: 15 }, (_, i) => tab(`k${i}`, { title: `Queue ${i}`, openedAt: 2000 + i, from: [{ rel: "opened", id: "t1" }], lastActiveAt: 50 - i }))];
      folded.value = new Set(["open:rooms:hall"]); // a hallway of more than 12 starts folded
      draw();
      expect(rowOf("t1").querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("15 related");
      expect(btnOf("t1").getAttribute("aria-label")).toContain("15 related");
    });

    it("a thread longer than what is listed says so: 12 of 15 related, and a line for the rest that is not an item", async () => {
      sidebarEntries.value = [tab("t1", { title: "Ring buffers", lastActiveAt: 100 }), ...Array.from({ length: 15 }, (_, i) => tab(`k${i}`, { title: `Queue ${i}`, openedAt: 2000 + i, from: [{ rel: "opened", id: "t1" }], lastActiveAt: 50 - i }))];
      folded.value = new Set(["open:rooms:hall"]); // a hallway of more than 12 starts folded
      draw();
      btnOf("t1").focus();
      press(btnOf("t1"), "k");
      await Promise.resolve();
      expect(politeText.value).toBe("Showing 12 of 15 related: 12 opened from it");
      const panel = env.root.querySelector<HTMLElement>("section.rm-kin");
      expect(panel?.querySelector(".rm-kin-head .t")?.textContent).toBe("12 of 15 related");
      expect(panel?.querySelector(".rm-kin-list")?.getAttribute("aria-label")).toBe("12 of 15 related");
      const items = [...(panel?.querySelectorAll<HTMLButtonElement>(".rm-kin-item") ?? [])];
      expect(items).toHaveLength(12);
      const more = panel?.querySelector<HTMLElement>(".rm-kin-more");
      expect(more?.textContent).toBe("And 3 more on this thread, not listed.");
      expect(more?.tagName).toBe("P");
      expect(more?.hasAttribute("tabindex")).toBe(false);
      // The keys move over the listed relatives only: End goes to the last of them, not to the line.
      const first = items[0];
      if (!first) throw new Error("no items");
      press(first, "End");
      expect(document.activeElement).toBe(items[11]);
      press(first, "Home");
      expect(document.activeElement).toBe(first);
    });

    it("says 1 more in the singular", () => {
      sidebarEntries.value = [tab("t1", { title: "Ring buffers", lastActiveAt: 100 }), ...Array.from({ length: 13 }, (_, i) => tab(`k${i}`, { openedAt: 2000 + i, from: [{ rel: "opened", id: "t1" }], lastActiveAt: 50 - i }))];
      folded.value = new Set(["open:rooms:hall"]); // a hallway of more than 12 starts folded
      draw();
      press(btnOf("t1"), "k");
      expect(env.root.querySelector(".rm-kin-more")?.textContent).toBe("And 1 more on this thread, not listed.");
      expect(env.root.querySelector(".rm-kin-head .t")?.textContent).toBe("12 of 13 related");
    });

    it("a thread that lists every relative has no line for the rest", () => {
      draw();
      press(btnOf("t1"), "k");
      expect(env.root.querySelectorAll(".rm-kin-item")).toHaveLength(2);
      expect(env.root.querySelector(".rm-kin-head .t")?.textContent).toBe("2 related");
      expect(env.root.querySelector(".rm-kin-more")).toBeNull();
    });

    it("Show all 15 lists the rest of a long thread, and Show fewer lists 12 again; the button keeps the keyboard", async () => {
      sidebarEntries.value = [tab("t1", { title: "Ring buffers", lastActiveAt: 100 }), ...Array.from({ length: 15 }, (_, i) => tab(`k${i}`, { title: `Queue ${i}`, openedAt: 2000 + i, from: [{ rel: "opened", id: "t1" }], lastActiveAt: 50 - i }))];
      folded.value = new Set(["open:rooms:hall"]); // a hallway of more than 12 starts folded
      draw();
      btnOf("t1").focus();
      press(btnOf("t1"), "k");
      const panel = env.root.querySelector<HTMLElement>("section.rm-kin");
      const all = panel?.querySelector<HTMLButtonElement>("button.rm-kin-all");
      if (!panel || !all) throw new Error("no Show all");
      expect(all.textContent).toBe("Show all 15");
      expect(all.getAttribute("aria-label")).toBe("Show all 15 related on this thread");
      expect(all.getAttribute("aria-expanded")).toBe("false");
      expect(all.type).toBe("button");
      expect(all.classList.contains("rm-kin-item")).toBe(false); // reached by Tab, not by the arrow keys
      expect(all.hasAttribute("tabindex")).toBe(false);
      // Pressed: the whole thread is listed, the head and the list say so, the line goes, and the keyboard stays on the button.
      act(() => { all.focus(); all.click(); });
      await Promise.resolve();
      expect(kinAllFor.value).toBe("browser\u001ft1");
      expect(panel.querySelector("button.rm-kin-all")).toBe(all);
      expect(document.activeElement).toBe(all);
      expect(all.textContent).toBe("Show fewer");
      expect(all.getAttribute("aria-expanded")).toBe("true");
      expect(all.getAttribute("aria-label")).toContain("Show fewer");
      const items = [...panel.querySelectorAll<HTMLButtonElement>(".rm-kin-item")];
      expect(items).toHaveLength(15);
      expect(items.at(-1)?.getAttribute("aria-label")).toBe("Queue 0, opened from it");
      expect(panel.querySelector(".rm-kin-head .t")?.textContent).toBe("15 related");
      expect(panel.querySelector(".rm-kin-list")?.getAttribute("aria-label")).toBe("15 related");
      expect(panel.querySelector(".rm-kin-more")).toBeNull();
      expect(politeText.value).toBe("Showing 15 related: 15 opened from it");
      // The keys move over every listed relative, and only those: End reaches the 15th, never the button.
      const first = items[0];
      if (!first) throw new Error("no items");
      press(first, "End");
      expect(document.activeElement).toBe(items[14]);
      press(first, "Home");
      expect(document.activeElement).toBe(first);
      // Show fewer: 12 again, with the line, and the keyboard still on the button.
      act(() => { all.focus(); all.click(); });
      await Promise.resolve();
      expect(kinAllFor.value).toBeNull();
      expect(panel.querySelector("button.rm-kin-all")).toBe(all);
      expect(document.activeElement).toBe(all);
      expect(all.textContent).toBe("Show all 15");
      expect(all.getAttribute("aria-expanded")).toBe("false");
      expect(panel.querySelectorAll(".rm-kin-item")).toHaveLength(12);
      expect(panel.querySelector(".rm-kin-head .t")?.textContent).toBe("12 of 15 related");
      expect(panel.querySelector(".rm-kin-more")?.textContent).toBe("And 3 more on this thread, not listed.");
      expect(politeText.value).toBe("Showing 12 of 15 related: 12 opened from it");
      // Nothing is stored.
      expect(JSON.stringify({ ...localStorage })).not.toMatch(/kinAll|Show all/);
    });

    it("Show all is let go when kin is hidden or another row's kin is shown", () => {
      sidebarEntries.value = [tab("t1", { title: "Ring buffers", lastActiveAt: 100 }), ...Array.from({ length: 15 }, (_, i) => tab(`k${i}`, { title: `Queue ${i}`, openedAt: 2000 + i, from: [{ rel: "opened", id: "t1" }], lastActiveAt: 50 - i }))];
      folded.value = new Set(["open:rooms:hall"]); // a hallway of more than 12 starts folded
      draw();
      const showAll = () => act(() => env.root.querySelector<HTMLButtonElement>("button.rm-kin-all")?.click());
      press(btnOf("t1"), "k");
      showAll();
      expect(env.root.querySelectorAll(".rm-kin-item")).toHaveLength(15);
      press(btnOf("t1"), "K"); // hidden
      expect(kinAllFor.value).toBeNull();
      press(btnOf("t1"), "k"); // shown again: the capped thread
      expect(env.root.querySelectorAll(".rm-kin-item")).toHaveLength(12);
      expect(env.root.querySelector("button.rm-kin-all")?.getAttribute("aria-expanded")).toBe("false");
      showAll();
      expect(env.root.querySelectorAll(".rm-kin-item")).toHaveLength(15);
      act(() => { toggleKin("browser\u001fk3"); }); // another row's kin
      expect(kinShown.value).toBe("browser\u001fk3");
      expect(kinAllFor.value).toBeNull();
      press(btnOf("t1"), "k");
      expect(env.root.querySelectorAll(".rm-kin-item")).toHaveLength(12);
      showAll();
      labKin.value = false;
      expect(kinAllFor.value).toBeNull();
    });

    it("a thread that lists everything has no Show all", () => {
      draw();
      press(btnOf("t2"), "k");
      expect(env.root.querySelector(".rm-kin")).not.toBeNull();
      expect(env.root.querySelector(".rm-kin-all")).toBeNull();
    });

    it("a closed opener stays in the thread, and a private one is never named", () => {
      sidebarEntries.value = [tab("t2", { from: [{ rel: "opened", id: "gone" }] }), tab("p", { private: true, title: "Private tab" }), tab("t4", { from: [{ rel: "opened", id: "p" }] })];
      draw();
      act(() => { menuOf("t2").kin!.run(); });
      expect(env.root.querySelector(".rm-kin-item")!.getAttribute("aria-label")).toBe("A closed tab, opened it, closed");
      expect(env.root.querySelector(".rm-kin-item")!.getAttribute("aria-disabled")).toBe("true");
      // The link towards a private row is dropped before it reaches Rooms.
      expect(rowOf("t4").querySelector(".rm-kin-mark")).toBeNull();
      expect(menuOf("t4").kin).toBeUndefined();
    });

    it("turning the lab off takes the thread and the marks away", () => {
      draw();
      act(() => { menuOf("t2").kin!.run(); });
      expect(env.root.querySelector(".rm-kin")).not.toBeNull();
      act(() => { labKin.value = false; });
      draw();
      expect(kinShown.value).toBeNull();
      expect(env.root.querySelector(".rm-kin")).toBeNull();
      expect(env.root.querySelector(".rm-kin-mark")).toBeNull();
    });

    it("stores the opener on the room's copy of a tab", () => {
      sidebarEntries.value = THREAD.map((e) => ({ ...e, ownerInstance: "b" }));
      saveAsRoom({ name: "Research" });
      const refs = Object.values(roomsState.value.rooms[0].tabs).flatMap((t) => [t.active, ...t.recent]);
      expect(refs.find((r) => r?.id === "t2")?.from?.[0]).toMatchObject({ rel: "opened", from: { appId: "browser", id: "t1" } });
    });
  });

  describe("Kin in Rooms: found by the Agent, cited by Notes", () => {
    beforeEach(() => { labKin.value = true; });
    const rowIn = (appId: string, id: string) => env.root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`)!;

    it("marks a found row and a citing note, and lights each relative with how it is related", () => {
      apps.value = [app("browser", "Browser"), app("editor", "Editor"), app("agent", "Agent"), app("notes", "Notes")];
      sidebarEntries.value = [
        { appId: "agent", id: "c1", kind: "chat", title: "Queues chat", lastActiveAt: 9 },
        { appId: "agent", id: "found:r1:p0", kind: "item", title: "Durable queues", parentId: "c1", lastActiveAt: 8, from: [{ rel: "found", id: "c1" }] },
        { appId: "notes", id: "plan", kind: "item", title: "Plan", lastActiveAt: 7, from: [{ rel: "cites", id: "dq" }] },
        { appId: "notes", id: "dq", kind: "item", title: "Queue notes", lastActiveAt: 6 },
      ];
      // Chats and notes sit in piles in the hallway; they are rows in a room that has their app's pane.
      layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
      focusedId.value = "a";
      saveAsRoom({ name: "Research" });
      draw();
      expect(rowIn("agent", "found:r1:p0").querySelector(".rm-kin-mark")!.getAttribute("title")).toBe("Found by Queues chat");
      expect(rowIn("notes", "plan").querySelector(".rm-kin-mark")!.getAttribute("title")).toBe("Cites Queue notes");
      act(() => { kinShown.value = "agent\u001fc1"; });
      expect(rowIn("agent", "found:r1:p0").querySelector(".rm-kin-rel")!.textContent).toBe("found by it");
      act(() => { kinShown.value = "notes\u001fplan"; });
      expect(rowIn("notes", "dq").querySelector(".rm-kin-rel")!.textContent).toBe("cited by it");
    });

    it("marks a row a run made as made by its chat, and pulling either end lights the other with how it is related", () => {
      apps.value = [app("browser", "Browser"), app("editor", "Editor"), app("agent", "Agent"), app("notes", "Notes")];
      sidebarEntries.value = [
        { appId: "agent", id: "c1", kind: "chat", title: "Queues chat", lastActiveAt: 9 },
        { appId: "agent", id: "found:r1:f0", kind: "item", title: "queue.ts", parentId: "c1", lastActiveAt: 8, from: [{ rel: "made", id: "c1" }] },
        { appId: "notes", id: "n_1", kind: "item", title: "Queue plan", lastActiveAt: 7, from: [{ rel: "made", id: "c1", appId: "agent" }] },
      ];
      layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
      focusedId.value = "a";
      saveAsRoom({ name: "Research" });
      draw();
      expect(rowIn("agent", "found:r1:f0").querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("Made by Queues chat");
      expect(rowIn("notes", "n_1").querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("Made by Queues chat");
      act(() => { kinShown.value = "agent\u001fc1"; });
      expect(rowIn("agent", "found:r1:f0").querySelector(".rm-kin-rel")?.textContent).toBe("made by it");
      expect(rowIn("notes", "n_1").querySelector(".rm-kin-rel")?.textContent).toBe("made by it");
      act(() => { kinShown.value = "agent\u001ffound:r1:f0"; });
      expect(rowIn("agent", "c1").querySelector(".rm-kin-rel")?.textContent).toBe("made it");
    });
  });

  describe("Kin in Rooms: a page saved to Notes", () => {
    beforeEach(() => { labKin.value = true; });
    const rowIn = (appId: string, id: string) => env.root.querySelector(`[data-entry="${appId}\u001f${id}"]`) as HTMLElement;
    // apps/notes `sourceLinks`: a pinned note saved from a Browser tab cites that tab, naming the Browser.
    const saved: SbEntry = { appId: "notes", id: "n1", kind: "item", title: "Ring buffer notes", lastActiveAt: 9, from: [{ rel: "cites", id: "t1", appId: "browser" }] };

    const horizontalToolbar = () => {
      const b = parseToolbarState({ v: 1, tabStrip: "always" });
      if (!b) throw new Error("Invalid horizontal tab toolbar fixture");
      return { b };
    };

    it("counts only sidebar relatives in Show all while the source tab is horizontal", () => {
      apps.value = [app("browser", "Browser"), app("notes", "Notes")];
      layout.value = { mode: 2, items: [v("b", "browser"), v("n", "notes")] };
      const replies = Array.from({ length: 13 }, (_, i): SbEntry => ({
        ...saved, id: `reply${i}`, title: `Note ${i}`, from: [{ rel: "cites", id: saved.id }],
      }));
      sidebarEntries.value = [tab("t1"), saved, ...replies];
      folded.value = new Set(["open:rooms:hall"]);
      const previous = toolbarStates.value;
      try {
        toolbarStates.value = horizontalToolbar();
        draw();
        act(() => { toggleKin("notes\u001fn1"); });
        const all = env.root.querySelector<HTMLButtonElement>(".rm-kin-all");
        expect(all?.textContent).toBe("Show all 13");
        act(() => { all?.click(); });
        expect(env.root.querySelectorAll(".rm-kin-item")).toHaveLength(13);
        expect(env.root.querySelector(".rm-kin-head .t")?.textContent).toBe("13 related");
      } finally {
        act(() => { toolbarStates.value = previous; });
      }
    });

    it("hides horizontal tabs without treating the note's open source as closed", () => {
      apps.value = [app("browser", "Browser"), app("notes", "Notes")];
      sidebarEntries.value = [...THREAD, saved];
      layout.value = { mode: 2, items: [v("b", "browser"), v("n", "notes")] };
      saveAsRoom({ name: "Research" });
      draw();
      act(() => { kinShown.value = "notes\u001fn1"; });
      expect(env.root.querySelector(".rm-kin-item")?.textContent).toContain("Ring buffers");
      const previous = toolbarStates.value;
      try {
        act(() => { toolbarStates.value = horizontalToolbar(); });
        expect(rowOf("t1")).toBeNull();
        expect(rowIn("notes", "n1")).toBeTruthy();
        expect(env.root.querySelector(".rm-kin")).toBeNull();
        expect(rowIn("notes", "n1").querySelector(".rm-kin-mark")).toBeNull();
      } finally {
        act(() => { toolbarStates.value = previous; });
      }
      expect(rowOf("t1")).toBeTruthy();
      expect(env.root.querySelector(".rm-kin-item")?.textContent).toContain("Ring buffers");
      expect(sidebarCommand).not.toHaveBeenCalled();
    });

    it("marks the tab as cited in the note, and pulling its thread lights the note with how it is related; nothing moves", () => {
      apps.value = [app("browser", "Browser"), app("notes", "Notes")];
      sidebarEntries.value = [...THREAD, saved];
      layout.value = { mode: 2, items: [v("b", "browser"), v("n", "notes")] };
      focusedId.value = "b";
      saveAsRoom({ name: "Research" });
      draw();
      expect(rowOf("t1").querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("Cited in Ring buffer notes, 2 related");
      expect(rowIn("notes", "n1").querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("Cites Ring buffers");
      const before = JSON.stringify(layout.value);
      act(() => { kinShown.value = "browser\u001ft1"; });
      expect(rowIn("notes", "n1").querySelector(".rm-kin-rel")?.textContent).toBe("cites it");
      const item = [...env.root.querySelectorAll<HTMLElement>(".rm-kin-item")].find((b) => b.getAttribute("aria-label")?.startsWith("Ring buffer notes"));
      expect(item?.getAttribute("aria-label")).toBe("Ring buffer notes, cites it");
      expect(JSON.stringify(layout.value)).toBe(before);
      expect(sidebarCommand).not.toHaveBeenCalled();
    });

    it("with the lab off the tab carries no mark, and neither does the note", () => {
      labKin.value = false;
      apps.value = [app("browser", "Browser"), app("notes", "Notes")];
      sidebarEntries.value = [...THREAD, saved];
      layout.value = { mode: 2, items: [v("b", "browser"), v("n", "notes")] };
      focusedId.value = "b";
      saveAsRoom({ name: "Research" });
      draw();
      expect(rowOf("t1").querySelector(".rm-kin-mark")).toBeNull();
      expect(rowIn("notes", "n1")).not.toBeNull();
      expect(rowIn("notes", "n1").querySelector(".rm-kin-mark")).toBeNull();
      expect(JSON.stringify(roomsState.value)).not.toContain("\"from\"");
    });
  });

  describe("Kin in Rooms: a tab opened from a Terminal session that has ended", () => {
    beforeEach(() => { labKin.value = true; });

    it("names the ended session in the thread and the mark, with no Reopen or Open beside it", () => {
      sidebarEntries.value = [...THREAD, tab("t5", { title: "Backpressure", from: [{ rel: "opened", id: "z9", appId: "dev.mini.terminal" }], lastActiveAt: 1 })];
      draw();
      expect(rowOf("t5").querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("Opened from a Terminal session that ended");
      press(btnOf("t5"), "k");
      const panel = env.root.querySelector<HTMLElement>("section.rm-kin");
      if (!panel) throw new Error("no thread panel");
      const items = [...panel.querySelectorAll<HTMLButtonElement>(".rm-kin-item")];
      expect(items.map((b) => b.querySelector(".t")?.textContent)).toEqual(["A Terminal session that ended"]);
      expect(items[0]?.getAttribute("aria-label")).toContain("A Terminal session that ended");
      expect(panel.textContent).not.toContain("Something now closed");
      expect(panel.querySelector(".rm-kin-reopen, .rm-kin-open, .rm-kin-beside")).toBeNull();
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    });
  });
});

describe("Rooms · kin beside", () => {
  const B = "dev.mini.browser";
  const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ownerInstance: "b", ...extra });
  const K = (id: string, appId = B) => keyOf({ appId, id });
  const ROWS: SbEntry[] = [
    tab("t1", { title: "Ring buffers", state: { active: true }, lastActiveAt: 5 }),
    tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], lastActiveAt: 4 }),
    { appId: "notes", id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "opened", id: "t2", appId: B }], lastActiveAt: 3 },
    tab("t9", { title: "Lunch menu", lastActiveAt: 2 }),
  ];
  const START = { mode: 2 as const, items: [v("b", B), v("e", "editor")] };

  beforeEach(() => {
    apps.value = [app(B, "Browser"), app("editor", "Editor"), app("notes", "Notes")];
    sidebarEntries.value = ROWS;
    layout.value = START;
    focusedId.value = "b";
    labKin.value = true;
    vi.mocked(sidebarCommand).mockClear();
  });
  const rowOf = (id: string, appId = B) => env.root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`)!;
  const lastToast = () => toasts.value.at(-1)!;

  describe("Open beside, from a pulled thread", () => {
    it("is offered on open relatives, named for both", () => {
      draw();
      press(rowOf("t2").querySelector(".sb-r")!, "k");
      const items = [...env.root.querySelectorAll<HTMLButtonElement>(".rm-kin-item")].map((b) => b.getAttribute("aria-label"));
      expect(items).toEqual(["Ring buffers, opened it", "Queue notes, opened from it"]);
      // The note is kin in another app: it can go beside the tab too (rooms.kinBesideApps.ui.test.ts).
      expect(beside().map((b) => b.getAttribute("aria-label"))).toEqual(["Open Ring buffers beside this", "Open Queue notes beside this"]);
      expect(beside()[0].closest("li")!.querySelector(".rm-kin-item")!.getAttribute("aria-label")).toBe("Ring buffers, opened it");
      // From the button, the arrows move on through the thread.
      beside()[0].focus();
      press(beside()[0], "ArrowDown");
      expect(document.activeElement!.getAttribute("aria-label")).toBe("Queue notes, opened from it");
    });

    it("puts the one further back on the left, moves nothing out of a pane for good, and Undo puts the panes back", async () => {
      draw();
      press(rowOf("t2").querySelector(".sb-r")!, "k");
      act(() => beside()[0].click());
      // Both tabs were in one Browser view: the opener moves to a new view on the left, the row stays in its view on the right.
      const cols = shown();
      expect(cols).toHaveLength(2);
      expect(cols[0].appId).toBe(B);
      expect(cols[0].params).toEqual({ tabId: "t1", adoptFrom: "b", moveTab: true });
      expect(cols[1].id).toBe("b");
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
      sidebarEntries.value = [ROWS[0], { ...ROWS[1], ownerInstance: "b2" }];
      layout.value = { mode: 2, items: [v("b", B), v("e", "editor"), { ...v("b2", B), slot: "pane" }] };
      draw();
      press(rowOf("t1").querySelector(".sb-r")!, "k");
      expect(beside().map((b) => b.getAttribute("aria-label"))).toEqual(["Open Durable queues beside this"]);
      act(() => beside()[0].click());
      expect(shownCols()).toEqual(["b", "b2"]);
      expect(focusedId.value).toBe("b");
      expect(vi.mocked(sidebarCommand).mock.calls.map(([e, c]) => `${e.id}:${c}`)).toEqual(["t2:activate", "t1:activate"]);
    });

    it("Undo never steps back a change made after the press", async () => {
      draw();
      press(rowOf("t2").querySelector(".sb-r")!, "k");
      act(() => beside()[0].click());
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
      act(() => beside()[0].click());
      // The Browser now says which view shows which tab, as it does after a move.
      const left = shown()[0].id;
      sidebarEntries.value = [{ ...ROWS[0], ownerInstance: left }, { ...ROWS[1], state: { active: true } }];
      const before = layout.value;
      const n = toasts.value.length;
      const t2 = sidebarEntries.value[1];
      expect(openKinBeside(t2, { key: K("t1"), rel: "opened", dir: "from", entry: sidebarEntries.value[0], title: "Ring buffers", private: false, room: null })).toBe(false);
      expect(layout.value).toBe(before);
      expect(toasts.value).toHaveLength(n);
    });

    it("is not offered with the lab off, in a window too narrow for two panes, or for a private or closed relative", () => {
      const row = ROWS[1];
      const rel = { entry: ROWS[0], private: false };
      expect(canOpenBeside(row, rel)).toBe(true);
      expect(canOpenBeside(row, { entry: null, private: false })).toBe(false);
      expect(canOpenBeside(row, { entry: { ...ROWS[0], private: true }, private: true })).toBe(false);
      expect(canOpenBeside({ ...row, private: true }, rel)).toBe(false);
      expect(canOpenBeside(row, { entry: row, private: false })).toBe(false);
      winW.value = 900;
      expect(canOpenBeside(row, rel)).toBe(false);
      winW.value = 1400;
      labKin.value = false;
      expect(canOpenBeside(row, rel)).toBe(false);
      expect(openKinBeside(row, { key: K("t1"), rel: "opened", dir: "from", entry: ROWS[0], title: "Ring buffers", private: false, room: null })).toBe(false);
      expect(layout.value).toBe(START);
    });
  });

  describe("the ring on the miniature", () => {
    it("rings the cell of a pane showing a relative while the thread is shown, and says how many are on screen", async () => {
      draw();
      const cell = () => env.root.querySelector<HTMLElement>('[data-key="cell:rm_loose000:c0"]')!;
      expect(cell().hasAttribute("data-kin")).toBe(false);
      press(rowOf("t2").querySelector(".sb-r")!, "k");
      expect(cell().hasAttribute("data-kin")).toBe(true);
      expect(cell().getAttribute("aria-label")).toContain("shows a related tab");
      expect(env.root.querySelector<HTMLElement>('[data-key="cell:rm_loose000:c1"]')!.hasAttribute("data-kin")).toBe(false);
      await Promise.resolve();
      expect(politeText.value).toBe("Showing 2 related: 1 opened it, 1 opened from it. 1 on screen");
      press(env.root.querySelector(".rm-kin-item")!, "Escape");
      expect(cell().hasAttribute("data-kin")).toBe(false);
    });

    it("does not ring the pane of the row itself, only its relatives", () => {
      draw();
      press(rowOf("t1").querySelector(".sb-r")!, "k");
      expect(env.root.querySelector("[data-kin].rm-cell")).toBeNull();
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
      act(() => ROOMS_COMMANDS["rooms.kin"]());
      expect(sidebarSheet.value).toBe(true);
      expect(kinShown.value).toBe(K("t1"));
      expect(env.root.querySelector("section.rm-kin")!.getAttribute("aria-label")).toBe("Related to Ring buffers");
      expect(cmd("rooms.kin").available()).toBe(false);
      expect(cmd("rooms.kinHide").available()).toBe(true);
      act(() => ROOMS_COMMANDS["rooms.kinHide"]());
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
      act(() => ROOMS_COMMANDS["rooms.kin"]());
      expect(kinShown.value).toBeNull();
    });
  });
});

describe("Rooms · kin stack", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const B = "dev.mini.browser";
  const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ownerInstance: "b", ...extra });
  const ROWS: SbEntry[] = [
    tab("t1", { title: "Ring buffers", state: { active: true }, lastActiveAt: 5 }),
    tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], lastActiveAt: 4 }),
    tab("t3", { title: "Backpressure", from: [{ rel: "opened", id: "t2" }], lastActiveAt: 3 }),
    { appId: "notes", id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "cites", id: "t2", appId: B }], lastActiveAt: 2 },
    tab("t9", { title: "Lunch menu", lastActiveAt: 1 }),
  ];

  beforeEach(() => {
    apps.value = [app(B, "Browser"), app("notes", "Notes")];
    sidebarEntries.value = ROWS;
    layout.value = { mode: 1, items: [v("b", B)] };
    focusedId.value = "b";
    labKin.value = true;
    vi.mocked(sidebarCommand).mockReset();
  });
  const rowOf = (id: string, appId = B) => must(env.root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`), `row ${id}`);
  const stackBtn = () => env.root.querySelector<HTMLButtonElement>(".rm-kin-stack");
  const lastToast = () => must(toasts.value.at(-1), "toast");
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };

  describe("Make a stack, from a pulled thread", () => {
    it("offers the thread's Browser tabs as one stack, and nothing is sent before the press", () => {
      draw();
      expect(stackBtn()).toBeNull();
      press(must(rowOf("t2").querySelector(".sb-r"), "row button"), "k");
      expect(must(stackBtn(), "group button").textContent).toBe("Group 3 tabs");
      expect(must(stackBtn(), "group button").getAttribute("aria-label")).toBe("Group 3 tabs from this thread");
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    });

    it("sends tab ids only, through the tab the thread starts from, makes no room, and Undo asks for exactly those tabs back", async () => {
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_k", ids: ["t1", "t2", "t3"] });
      draw();
      press(must(rowOf("t2").querySelector(".sb-r"), "row button"), "k");
      act(() => must(stackBtn(), "group button").click());
      await flush();
      const [e, cmd, extra] = must(vi.mocked(sidebarCommand).mock.calls[0], "group call");
      expect([e.id, cmd]).toEqual(["t1", "action"]);
      expect(extra).toEqual({ action: KIN_STACK_ACTION, with: ["t2", "t3"] });
      // Ids only: no title or address goes to the Browser.
      expect(JSON.stringify(extra)).not.toMatch(/Ring|Durable|http/);
      expect(rooms.value).toEqual([]);
      expect(politeText.value).toBe("Grouped 3 tabs from this thread. 1 related stays where it is.");
      expect(lastToast()).toMatchObject({ action: "Undo", icon: "layers" });
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true });
      act(() => must(lastToast().onAction, "undo action")());
      await flush();
      const [ue, ucmd, uextra] = must(vi.mocked(sidebarCommand).mock.calls[1], "undo call");
      expect([ue.appId, ucmd]).toEqual([B, "action"]);
      expect(uextra).toEqual({ action: `${KIN_UNSTACK_ACTION}g_k`, expect: ["t1", "t2", "t3"] });
      expect(politeText.value).toBe("The tabs are ungrouped.");
    });

    it("says so when the Browser made no stack, and offers nothing with the lab off or for tabs already grouped", async () => {
      vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
      draw();
      press(must(rowOf("t2").querySelector(".sb-r"), "row button"), "k");
      act(() => must(stackBtn(), "group button").click());
      await flush();
      expect(politeText.value).toBe("No group was made.");
      expect(toasts.value.some((t) => t.action === "Undo")).toBe(false);

      // Two of the three already in a group of the person's own: one tab left, so no stack is offered.
      const g = { id: "g1", title: "Mine" };
      sidebarEntries.value = ROWS.map((r) => (r.id === "t1" || r.id === "t3" ? { ...r, group: g } : r));
      draw();
      expect(stackBtn()).toBeNull();

      labKin.value = false;
      expect(await makeKinStack(must(ROWS[1], "row"), [])).toBe(false);
      expect(kinShown.value).toBeNull();
    });

    it("after a stack that worked, its button goes and the keyboard is on the thread's first relative; after a refusal it stays on the button", async () => {
      const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_k", ids: ["t1", "t2", "t3"] });
      draw();
      press(must(rowOf("t2").querySelector(".sb-r"), "row button"), "k");
      const btn = must(stackBtn(), "group button");
      act(() => { btn.focus(); btn.click(); });
      await flush();
      await frame();
      const g = { id: "g_k", title: "Ring buffers" };
      sidebarEntries.value = ROWS.map((r) => (r.appId === B && r.id !== "t9" ? { ...r, group: g } : r));
      draw();
      await frame();
      expect(stackBtn()).toBeNull();
      const first = must(env.root.querySelector(".rm-kin")?.querySelector<HTMLElement>(".rm-kin-item"), "first relative");
      expect(document.activeElement).toBe(first);

      // Back as they were, with the thread still pulled: this time the Browser makes no stack.
      sidebarEntries.value = ROWS;
      vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
      draw();
      const again = must(stackBtn(), "group button");
      act(() => { again.focus(); again.click(); });
      await flush();
      await frame();
      expect(stackBtn()).toBe(again);
      expect(document.activeElement).toBe(again);
    });
  });

  describe("Stack from the palette", () => {
    // The tab in front is "Durable queues" (t2): its thread reaches back to t1 and on to t3, as the pulled thread's button does.
    const FRONT_T2: SbEntry[] = ROWS.map((r) => (r.id === "t1" ? { ...r, state: {} } : r.id === "t2" ? { ...r, state: { active: true }, lastActiveAt: 6 } : r));
    const cmd = () => must(ROOMS_PALETTE_COMMANDS.find((c) => c.name === "rooms.kinStack"), "rooms.kinStack");
    const run = () => act(() => must(ROOMS_COMMANDS["rooms.kinStack"], "rooms.kinStack handler")());
    beforeEach(() => { sidebarEntries.value = FRONT_T2; });

    it("is offered for the tab in front with the button's count, with no thread pulled, and kinTarget is unchanged", () => {
      expect(kinShown.value).toBeNull();
      expect(cmd().available()).toBe(true);
      expect(cmd().title).toBe("Group 3 tabs from this thread");
      expect(cmd().icon).toBe("layers");
      expect(kinTarget()).toBe(keyOf({ appId: B, id: "t2" }));
      expect(must(kinStackTarget(), "plan").tabs.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    });

    it("closes the palette and sends what the button sends, ids only, with the same words, toast and Undo, and makes no room", async () => {
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_p", ids: ["t1", "t2", "t3"] });
      paletteOpen.value = true;
      run();
      expect(paletteOpen.value).toBe(false);
      await flush();
      const [e, c, extra] = must(vi.mocked(sidebarCommand).mock.calls[0], "group call");
      expect([e.id, c, extra]).toEqual(["t1", "action", { action: KIN_STACK_ACTION, with: ["t2", "t3"] }]);
      expect(JSON.stringify(extra)).not.toMatch(/Ring|Durable|Backpressure|http/);
      expect(rooms.value).toEqual([]);
      expect(kinShown.value).toBeNull();
      expect(politeText.value).toBe("Grouped 3 tabs from this thread. 1 related stays where it is.");
      expect(lastToast()).toMatchObject({ action: "Undo", icon: "layers", ttl: 10_000 });
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true });
      act(() => must(lastToast().onAction, "undo action")());
      await flush();
      const [, uc, uextra] = must(vi.mocked(sidebarCommand).mock.calls[1], "undo call");
      expect([uc, uextra]).toEqual(["action", { action: `${KIN_UNSTACK_ACTION}g_p`, expect: ["t1", "t2", "t3"] }]);
    });

    it("says no stack was made, with no Undo, when the Browser answers nothing", async () => {
      vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
      run();
      await flush();
      expect(politeText.value).toBe("No group was made.");
      expect(toasts.value.some((t) => t.action === "Undo")).toBe(false);
    });

    it("is not offered, and sends nothing, with the lab off, a private tab in front, no kin, too few tabs or another layout", () => {
      const off = () => {
        expect(kinStackTarget()).toBeNull();
        expect(cmd().available()).toBe(false);
        expect(cmd().title).toBe("Group tabs from this thread");
        run();
        expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
      };
      labKin.value = false;
      off();
      labKin.value = true;

      sidebarEntries.value = FRONT_T2.map((r) => (r.id === "t2" ? { ...r, private: true } : r));
      off();

      sidebarEntries.value = ROWS.map((r) => (r.id === "t9" ? { ...r, state: { active: true }, lastActiveAt: 9 } : r.id === "t1" ? { ...r, state: {} } : r));
      expect(kinTarget()).toBeNull();
      off();

      const g = { id: "g1", title: "Mine" };
      sidebarEntries.value = FRONT_T2.map((r) => (r.id === "t1" || r.id === "t3" ? { ...r, group: g } : r));
      expect(kinTarget()).not.toBeNull();
      off();

      sidebarEntries.value = FRONT_T2;
      setSidebarLayout("browser", "window");
      off();
    });
  });
});
