// @vitest-environment happy-dom
// Rooms in the sidebar (Rooms.tsx, Miniature.tsx): states, roles and names (ROOMS-SPEC.md 4.9 and 5), and the miniature.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ViewItem } from "../../state/layout";
import { roomFromArrangement } from "../../state/rooms";
import { __resetRoomsForTests, currentRoomId, leaveRoom, rooms, saveAsRoom } from "../../state/roomsStore";
import { folded, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, winW } from "../../state/store";
import { Miniature } from "./Miniature";
import { RoomsList } from "./Rooms";
import { sidebarCommand } from "./commands";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
const v = (id: string, appId = id, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const entry = (appId: string, id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "tab", title: id, ...extra });

let root: HTMLElement;
beforeEach(() => {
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
afterEach(() => { act(() => render(null, root)); root.remove(); __resetRoomsForTests(""); });
const draw = () => act(() => render(h(RoomsList, { onMenu: vi.fn() }), root));

describe("the Rooms sidebar", () => {
  it("a tab in a group can be opened from here: the group's line opens in place, and stays open", () => {
    const group = { id: "g1", title: "Trip" };
    sidebarEntries.value = [entry("browser", "alone"), entry("browser", "flights", { group }), entry("browser", "hotel", { group })];
    draw();
    const line = () => root.querySelector<HTMLButtonElement>('button[aria-label="Trip, 2 items"]')!;
    expect(line().getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector('[data-entry$="flights"]')).toBeNull();
    act(() => line().click());
    expect(line().getAttribute("aria-expanded")).toBe("true");
    act(() => root.querySelector<HTMLButtonElement>('[data-entry$="flights"] .sb-r')!.click());
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "flights" }), "activate");
    expect(root.querySelector('button[aria-label="Make a room from Trip"]')).not.toBeNull();
  });

  it("leaves pinned tabs out of the rows in no room: they stand in the strip above, as in the other layouts", () => {
    sidebarEntries.value = [entry("browser", "alone"), entry("browser", "mail", { pinned: true })];
    draw();
    expect(root.querySelector('[data-entry$="alone"]')).not.toBeNull();
    expect(root.querySelector('[data-entry$="mail"]')).toBeNull();
  });

  it("first run: the panes on screen, one sentence and one button", () => {
    draw();
    expect(root.querySelector(".rm-here.loose .rm-name")?.textContent).toBe("On screen now");
    expect(root.querySelector('[role="group"][aria-label="Panes on screen, not saved as a room"]')).not.toBeNull();
    expect(root.textContent).toContain("Rooms remember how you arrange your panes.");
    const save = root.querySelector<HTMLButtonElement>(".rm-here.loose .rm-save")!;
    expect(save.textContent).toBe("Save as room");
    act(() => save.click());
    expect(rooms.value).toHaveLength(1);
    expect(root.querySelector('[role="group"][aria-label^="Current room: "]')).not.toBeNull();
  });

  it("Save as room opens the suggested name in edit; Enter keeps the typed name, Escape keeps the old one", () => {
    draw();
    act(() => root.querySelector<HTMLButtonElement>(".rm-here.loose .rm-save")!.click());
    const field = root.querySelector<HTMLInputElement>(".rm-rename")!;
    expect(field).not.toBeNull();
    expect(document.activeElement).toBe(field);
    act(() => { field.value = "Writing"; field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(rooms.value[0]!.name).toBe("Writing");
    expect(root.querySelector(".rm-rename")).toBeNull();
    // A click on the name renames too; Escape after typing keeps the old name even though the field then blurs.
    act(() => root.querySelector<HTMLButtonElement>(".rm-name")!.click());
    const again = root.querySelector<HTMLInputElement>(".rm-rename")!;
    act(() => { again.value = "Scratch"; again.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    act(() => { again.dispatchEvent(new FocusEvent("blur")); });
    expect(rooms.value[0]!.name).toBe("Writing");
  });

  it("names the cells by app and active tab, and only the focused one is pressed", () => {
    sidebarEntries.value = [entry("browser", "Ring buffer vs durable queue", { ownerInstance: "b", state: { active: true } })];
    saveAsRoom({ name: "Research" });
    draw();
    const cells = [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Current room: Research"] .rm-cell')];
    expect(cells.map((c) => c.getAttribute("aria-label"))).toEqual(["Browser pane: Ring buffer vs durable queue", "Editor pane"]);
    expect(cells.map((c) => c.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    expect(cells.map((c) => c.tabIndex)).toEqual([0, -1]);
    act(() => cells[1]!.click());
    expect(focusedId.value).toBe("e");
  });

  it("marks a page of Mini with the page's own icon, not an app picture it does not have", () => {
    layout.value = { mode: 2, items: [{ ...v("r", "core"), viewId: "reminders" }, v("e", "editor")] } as typeof layout.value;
    draw();
    const [page, app] = [...root.querySelectorAll<HTMLElement>(".rm-cell")];
    expect(page!.querySelector("img")).toBeNull();
    expect(page!.querySelector("svg")).not.toBeNull();
    expect(page!.querySelector("svg")!.innerHTML).not.toBe(app!.querySelector("svg")?.innerHTML);
  });

  it("lists the other rooms as options with what they hold, and enters one on Enter", () => {
    saveAsRoom({ name: "Write" });
    leaveRoom();
    layout.value = { mode: 1, items: [v("t", "term")] };
    saveAsRoom({ name: "Run" });
    draw();
    const opts = [...root.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="Rooms"] [role="option"]')];
    expect(opts).toHaveLength(1);
    expect(opts[0]!.getAttribute("aria-label")).toMatch(/^Write, 2 panes: Browser, Editor\. Last here /);
    expect(opts[0]!.querySelector(".rm-mini.small")?.getAttribute("aria-hidden")).toBe("true");
    act(() => { opts[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(rooms.value.find((r) => r.id === currentRoomId.value)?.name).toBe("Write");
  });

  it("Delete on a row moves focus to the row that takes its place, then to Save when none is left", async () => {
    saveAsRoom({ name: "A" }); leaveRoom();
    layout.value = { mode: 1, items: [v("t", "term")] };
    saveAsRoom({ name: "B" }); leaveRoom();
    layout.value = { mode: 1, items: [v("e", "editor")] };
    saveAsRoom({ name: "C" });
    draw();
    const opts = () => [...root.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="Rooms"] [role="option"]')];
    expect(opts()).toHaveLength(2);
    const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
    const first = opts()[0]!;
    const survivor = opts()[1]!.getAttribute("data-room-row");
    first.focus();
    act(() => { first.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
    await act(frame);
    expect(opts()).toHaveLength(1);
    expect(document.activeElement?.getAttribute("data-room-row")).toBe(survivor);
    act(() => { opts()[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
    await act(frame);
    expect(opts()).toHaveLength(0);
    expect(document.activeElement?.classList.contains("rm-add") || document.activeElement?.classList.contains("rm-name")).toBe(true);
  });

  it("lists tabs in no room under those words, never the spec's names for them", () => {
    sidebarEntries.value = [entry("term", "build log")];
    draw();
    const head = root.querySelector<HTMLButtonElement>(".rm-hall-head .t")!;
    expect(head.textContent).toContain("Not in a room");
    expect(root.querySelector('[aria-label^="build log"]')).not.toBeNull();
    const heard = [...root.querySelectorAll("[aria-label], [title]")].map((el) => `${el.getAttribute("aria-label") ?? ""} ${el.getAttribute("title") ?? ""}`).join(" ");
    expect(`${root.textContent} ${heard}`).not.toMatch(/hallway|loose/i);
  });
});

describe("snoozed tabs in Rooms", () => {
  const titles = (sel: string) => [...root.querySelectorAll(`${sel} .sb-r .t`)].map((x) => x.textContent);
  const lunch = () => entry("term", "Lunch menu", { snoozedUntil: Date.now() + 3_600_000 });

  it("wait under Later, folded, and are in no other list", () => {
    sidebarEntries.value = [entry("term", "build log"), lunch()];
    draw();
    expect(titles(".rm-hall")).toEqual(["build log"]);
    expect(root.querySelector(".rm-hall-head .num")?.textContent).toBe("1");
    const pill = root.querySelector<HTMLButtonElement>('.th-later button[aria-label="Later, 1 snoozed"]');
    expect(pill?.getAttribute("aria-expanded")).toBe("false");
    expect(titles(".th-later")).toEqual([]);
    act(() => pill?.click());
    expect(titles(".th-later")).toEqual(["Lunch menu"]);
    expect(root.querySelector(".th-later .sb-item .sb-r")?.getAttribute("aria-label")).toContain("Snoozed until");
  });

  it("leave the room they were in, and come back to it when their time comes", () => {
    const inRoom = entry("browser", "Notes on tides", { ownerInstance: "b", state: { active: true } });
    sidebarEntries.value = [inRoom];
    act(() => { saveAsRoom({ name: "Writing" }); });
    draw();
    expect(titles(".rm-tabs")).toEqual(["Notes on tides"]);
    act(() => { sidebarEntries.value = [{ ...inRoom, snoozedUntil: Date.now() + 3_600_000 }]; });
    expect(titles(".rm-tabs")).toEqual([]);
    expect(root.querySelector('[aria-label="Later, 1 snoozed"]')).not.toBeNull();
    act(() => { sidebarEntries.value = [{ ...inRoom, snoozedUntil: Date.now() - 1 }]; });
    expect(titles(".rm-tabs")).toEqual(["Notes on tides"]);
    expect(root.querySelector(".th-later")).toBeNull();
  });

  it("draws no Later when nothing is snoozed", () => {
    sidebarEntries.value = [entry("term", "build log")];
    draw();
    expect(root.querySelector(".th-later")).toBeNull();
  });
});

describe("the miniature", () => {
  const roomOf = (items: ViewItem[], mode: 1 | 2 | 3 = 2, dockSpan?: "first" | "all") =>
    roomFromArrangement({ mode, items, ...(dockSpan ? { dockSpan } : {}) }, [], { maxCols: 3, now: 0 }, { id: "rm_test0001", name: "T", origin: "save" });

  it("draws a cell per column, the dock as a band and the side panel as a notch", () => {
    const r = roomOf([v("a", "browser"), v("b", "editor"), v("c", "term"), v("d", "term", "dock"), v("s", "editor", "sidebar-panel")], 3, "all");
    act(() => render(h(Miniature, { room: r, size: "small" }), root));
    const box = root.querySelector(".rm-mini")!;
    expect(box.getAttribute("aria-hidden")).toBe("true");
    expect(box.querySelectorAll(".rm-cell:not([data-dock])")).toHaveLength(3);
    expect(box.querySelector<HTMLElement>(".rm-cell[data-dock]")!.style.gridColumn).toBe("1 / -1");
    expect(box.querySelector(".rm-notch")).not.toBeNull();
    expect(box.querySelector("button")).toBeNull();
  });

  it("gives the big one grips as separators, and none when the window is too narrow", () => {
    const r = roomOf([v("a", "browser"), v("b", "editor")]);
    act(() => render(h(Miniature, { room: r, size: "big", focusKey: "c0" }), root));
    const grip = root.querySelector('[role="separator"]')!;
    expect(grip.getAttribute("aria-label")).toBe("Resize panes 1 and 2");
    expect(grip.getAttribute("aria-valuetext")).toMatch(/percent, \d+ percent$/);
    act(() => { winW.value = 900; });
    expect(root.querySelector('[role="separator"]')).toBeNull();
    expect(root.querySelector(".rm-cell[data-hidden]")?.getAttribute("aria-label")).toBe("Editor pane, hidden, window too narrow");
  });

  it("marks an app that is not installed", () => {
    const r = roomOf([v("a", "browser"), v("b", "linear")]);
    act(() => render(h(Miniature, { room: r, size: "big" }), root));
    expect(root.querySelector(".rm-cell[data-missing]")?.getAttribute("aria-label")).toBe("linear pane, app not installed");
  });

  it("turns its motion off under reduced motion unless the person chose full motion", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "rooms.css"), "utf8");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion="full"\]\) \.rm-here \.rm-mini\.big \{ animation: none; \}/);
  });
});
