// @vitest-environment happy-dom
// Kin in the Rooms sidebar (Rooms.tsx, ROOMS-SPEC.md 3.8): the kin mark, "Show kin" in the row menu and on K, the thread
// listed under the row, and nothing at all while the Kin lab is off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseToolbarState } from "@mini/types/toolbar";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, kinAllFor, kinShown, roomsState, saveAsRoom, toggleKin } from "../../state/roomsStore";
import { folded, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, winW } from "../../state/store";
import { toolbarStates } from "../../state/toolbar";
import { sidebarCommand } from "./commands";
import { RoomsList } from "./Rooms";
import { EntryMenu, type MenuAt } from "./rows";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ...extra });
const THREAD = [
  tab("t1", { title: "Ring buffers", lastActiveAt: 5 }),
  tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], lastActiveAt: 4 }),
  tab("t3", { title: "Back pressure", from: [{ rel: "opened", id: "t2" }], lastActiveAt: 3 }),
  tab("t9", { title: "Lunch menu", lastActiveAt: 2 }),
];

let root: HTMLElement;
let onMenu: ReturnType<typeof vi.fn>;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app("browser", "Browser"), app("editor", "Editor")];
  sidebarEntries.value = THREAD;
  folded.value = new Set();
  layout.value = { mode: 2, items: [v("b", "browser"), v("e", "editor")] };
  focusedId.value = "b";
  resetLabsForTest();
  __resetRoomsForTests("");
  onMenu = vi.fn();
  vi.mocked(sidebarCommand).mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); });
const draw = () => act(() => render(h(RoomsList, { onMenu }), root));
const rowOf = (id: string) => root.querySelector<HTMLElement>(`[data-entry="browser\u001f${id}"]`)!;
const btnOf = (id: string) => rowOf(id).querySelector<HTMLButtonElement>(".sb-r")!;
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const menuOf = (id: string): MenuAt => {
  onMenu.mockClear();
  act(() => { rowOf(id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 })); });
  return onMenu.mock.calls.at(-1)![0] as MenuAt;
};

describe("Kin in Rooms, lab off", () => {
  it("changes nothing: no mark, no menu item, K does nothing, nothing stored", () => {
    draw();
    expect(root.querySelector(".rm-kin-mark")).toBeNull();
    expect(menuOf("t2").kin).toBeUndefined();
    press(btnOf("t2"), "k");
    expect(kinShown.value).toBeNull();
    expect(root.querySelector(".rm-kin")).toBeNull();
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
    const panel = root.querySelector<HTMLElement>("section.rm-kin")!;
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
    expect(root.querySelector(".rm-body")!.hasAttribute("data-kin")).toBe(true);
    // Arrow keys move through the thread; pressing one opens it; looking changed nothing.
    items[0]!.focus();
    press(items[0]!, "ArrowDown");
    expect(document.activeElement).toBe(items[1]);
    act(() => items[1]!.click());
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(expect.objectContaining({ id: "t3" }), "activate");
    press(items[1]!, "Escape");
    expect(kinShown.value).toBeNull();
    expect(root.querySelector(".rm-kin")).toBeNull();
    expect(root.querySelector(".sb-item.dim")).toBeNull();
    expect(sidebarEntries.value).toBe(THREAD);
  });

  it("K on a focused row shows its kin and K again hides it; a row with none says so", async () => {
    draw();
    press(btnOf("t3"), "k");
    expect(kinShown.value).toBe("browser\u001ft3");
    expect(root.querySelectorAll(".rm-kin-item")).toHaveLength(2); // its opener, and where that came from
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
    const panel = root.querySelector<HTMLElement>("section.rm-kin")!;
    expect(rowOf("t3").nextElementSibling).toBe(panel);
    expect(panel.querySelector(".rm-kin-head")!.textContent).toContain("Opened from Durable queues");
    const items = [...panel.querySelectorAll<HTMLButtonElement>(".rm-kin-item")];
    // The thread reads from where it started: Ring buffers opened Durable queues, which opened this tab.
    expect(items.map((b) => b.getAttribute("aria-label"))).toEqual(["Ring buffers, opened Durable queues", "Durable queues, opened it"]);
    const here = panel.querySelector<HTMLElement>(".rm-kin-here")!;
    expect(here.getAttribute("aria-current")).toBe("true");
    expect(here.textContent).toBe("Back pressurethis tab");
    expect(here.compareDocumentPosition(items[1]!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy(); // after the steps back
    expect([...panel.querySelectorAll("li")].map((li) => (li as HTMLElement).style.getPropertyValue("--rm-kin-d"))).toEqual(["0", "1", "2"]);
    // Every row on the thread is lit and says which way it is; the rest step back.
    expect(rowOf("t1").querySelector(".rm-kin-rel")!.textContent).toBe("further back");
    expect(rowOf("t2").querySelector(".rm-kin-rel")!.textContent).toBe("opened it");
    expect(btnOf("t1").getAttribute("aria-label")).toContain("opened Durable queues");
    expect(["t1", "t2", "t3", "t9"].filter((id) => rowOf(id).classList.contains("dim"))).toEqual(["t9"]);
    // Focus lands in the thread; arrows move over the steps only (not the row itself); Done puts everything back.
    expect(document.activeElement).toBe(items[0]);
    press(items[0]!, "ArrowDown");
    expect(document.activeElement).toBe(items[1]);
    press(items[1]!, "ArrowDown");
    expect(document.activeElement).toBe(items[1]);
    press(items[1]!, "Home");
    expect(document.activeElement).toBe(items[0]);
    act(() => panel.querySelector<HTMLButtonElement>(".rm-kin-head button")!.click());
    await new Promise((r) => requestAnimationFrame(r));
    expect(kinShown.value).toBeNull();
    expect(root.querySelector(".rm-kin")).toBeNull();
    expect(root.querySelector(".rm-kin-rel")).toBeNull();
    expect(root.querySelector(".sb-item.dim")).toBeNull();
    expect(document.activeElement).toBe(btnOf("t3"));
    await Promise.resolve();
    expect(politeText.value).toBe("Showing all tabs");
  });

  it("from the middle of the chain the thread goes both ways, and Escape on a row puts it back", async () => {
    sidebarEntries.value = [...THREAD, tab("t4", { title: "Credit flow", from: [{ rel: "opened", id: "t3" }], lastActiveAt: 1 })];
    draw();
    press(btnOf("t2"), "k");
    const items = [...root.querySelectorAll<HTMLButtonElement>(".rm-kin-item")];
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
    expect(root.querySelector(".rm-kin-here")).toBeNull();
    expect(root.querySelector(".rm-kin-list")!.hasAttribute("data-long")).toBe(false);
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
    const panel = root.querySelector<HTMLElement>("section.rm-kin");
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
    expect(root.querySelector(".rm-kin-more")?.textContent).toBe("And 1 more on this thread, not listed.");
    expect(root.querySelector(".rm-kin-head .t")?.textContent).toBe("12 of 13 related");
  });

  it("a thread that lists every relative has no line for the rest", () => {
    draw();
    press(btnOf("t1"), "k");
    expect(root.querySelectorAll(".rm-kin-item")).toHaveLength(2);
    expect(root.querySelector(".rm-kin-head .t")?.textContent).toBe("2 related");
    expect(root.querySelector(".rm-kin-more")).toBeNull();
  });

  it("Show all 15 lists the rest of a long thread, and Show fewer lists 12 again; the button keeps the keyboard", async () => {
    sidebarEntries.value = [tab("t1", { title: "Ring buffers", lastActiveAt: 100 }), ...Array.from({ length: 15 }, (_, i) => tab(`k${i}`, { title: `Queue ${i}`, openedAt: 2000 + i, from: [{ rel: "opened", id: "t1" }], lastActiveAt: 50 - i }))];
    folded.value = new Set(["open:rooms:hall"]); // a hallway of more than 12 starts folded
    draw();
    btnOf("t1").focus();
    press(btnOf("t1"), "k");
    const panel = root.querySelector<HTMLElement>("section.rm-kin");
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
    const showAll = () => act(() => root.querySelector<HTMLButtonElement>("button.rm-kin-all")?.click());
    press(btnOf("t1"), "k");
    showAll();
    expect(root.querySelectorAll(".rm-kin-item")).toHaveLength(15);
    press(btnOf("t1"), "K"); // hidden
    expect(kinAllFor.value).toBeNull();
    press(btnOf("t1"), "k"); // shown again: the capped thread
    expect(root.querySelectorAll(".rm-kin-item")).toHaveLength(12);
    expect(root.querySelector("button.rm-kin-all")?.getAttribute("aria-expanded")).toBe("false");
    showAll();
    expect(root.querySelectorAll(".rm-kin-item")).toHaveLength(15);
    act(() => { toggleKin("browser\u001fk3"); }); // another row's kin
    expect(kinShown.value).toBe("browser\u001fk3");
    expect(kinAllFor.value).toBeNull();
    press(btnOf("t1"), "k");
    expect(root.querySelectorAll(".rm-kin-item")).toHaveLength(12);
    showAll();
    labKin.value = false;
    expect(kinAllFor.value).toBeNull();
  });

  it("a thread that lists everything has no Show all", () => {
    draw();
    press(btnOf("t2"), "k");
    expect(root.querySelector(".rm-kin")).not.toBeNull();
    expect(root.querySelector(".rm-kin-all")).toBeNull();
  });

  it("a closed opener stays in the thread, and a private one is never named", () => {
    sidebarEntries.value = [tab("t2", { from: [{ rel: "opened", id: "gone" }] }), tab("p", { private: true, title: "Private tab" }), tab("t4", { from: [{ rel: "opened", id: "p" }] })];
    draw();
    act(() => { menuOf("t2").kin!.run(); });
    expect(root.querySelector(".rm-kin-item")!.getAttribute("aria-label")).toBe("A closed tab, opened it, closed");
    expect(root.querySelector(".rm-kin-item")!.getAttribute("aria-disabled")).toBe("true");
    // The link towards a private row is dropped before it reaches Rooms.
    expect(rowOf("t4").querySelector(".rm-kin-mark")).toBeNull();
    expect(menuOf("t4").kin).toBeUndefined();
  });

  it("turning the lab off takes the thread and the marks away", () => {
    draw();
    act(() => { menuOf("t2").kin!.run(); });
    expect(root.querySelector(".rm-kin")).not.toBeNull();
    act(() => { labKin.value = false; });
    draw();
    expect(kinShown.value).toBeNull();
    expect(root.querySelector(".rm-kin")).toBeNull();
    expect(root.querySelector(".rm-kin-mark")).toBeNull();
  });

  it("stores the opener on the room's copy of a tab", () => {
    sidebarEntries.value = THREAD.map((e) => ({ ...e, ownerInstance: "b" }));
    saveAsRoom({ name: "Research" });
    const refs = Object.values(roomsState.value.rooms[0]!.tabs).flatMap((t) => [t!.active, ...t!.recent]);
    expect(refs.find((r) => r?.id === "t2")?.from?.[0]).toMatchObject({ rel: "opened", from: { appId: "browser", id: "t1" } });
  });
});

describe("Kin in Rooms: found by the Agent, cited by Notes", () => {
  beforeEach(() => { labKin.value = true; });
  const rowIn = (appId: string, id: string) => root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`)!;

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
  const rowIn = (appId: string, id: string) => root.querySelector(`[data-entry="${appId}\u001f${id}"]`) as HTMLElement;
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
      const all = root.querySelector<HTMLButtonElement>(".rm-kin-all");
      expect(all?.textContent).toBe("Show all 13");
      act(() => { all?.click(); });
      expect(root.querySelectorAll(".rm-kin-item")).toHaveLength(13);
      expect(root.querySelector(".rm-kin-head .t")?.textContent).toBe("13 related");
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
    expect(root.querySelector(".rm-kin-item")?.textContent).toContain("Ring buffers");
    const previous = toolbarStates.value;
    try {
      act(() => { toolbarStates.value = horizontalToolbar(); });
      expect(rowOf("t1")).toBeNull();
      expect(rowIn("notes", "n1")).toBeTruthy();
      expect(root.querySelector(".rm-kin")).toBeNull();
      expect(rowIn("notes", "n1").querySelector(".rm-kin-mark")).toBeNull();
    } finally {
      act(() => { toolbarStates.value = previous; });
    }
    expect(rowOf("t1")).toBeTruthy();
    expect(root.querySelector(".rm-kin-item")?.textContent).toContain("Ring buffers");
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
    const item = [...root.querySelectorAll<HTMLElement>(".rm-kin-item")].find((b) => b.getAttribute("aria-label")?.startsWith("Ring buffer notes"));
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
    const panel = root.querySelector<HTMLElement>("section.rm-kin");
    if (!panel) throw new Error("no thread panel");
    const items = [...panel.querySelectorAll<HTMLButtonElement>(".rm-kin-item")];
    expect(items.map((b) => b.querySelector(".t")?.textContent)).toEqual(["A Terminal session that ended"]);
    expect(items[0]?.getAttribute("aria-label")).toContain("A Terminal session that ended");
    expect(panel.textContent).not.toContain("Something now closed");
    expect(panel.querySelector(".rm-kin-reopen, .rm-kin-open, .rm-kin-beside")).toBeNull();
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });
});
