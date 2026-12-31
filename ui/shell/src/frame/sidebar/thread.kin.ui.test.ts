// @vitest-environment happy-dom
// Kin in the default sidebar (Thread.tsx, Thread + Lens), the same pull-a-thread as the Rooms sidebar (rooms.kin.ui.test.ts):
// the kin mark, "Show kin" in the row menu and on K, the thread listed under the row with the rest dimmed, "Open beside"
// on the person's press with Undo, the palette's "Show kin for this tab", and nothing at all while the Kin lab is off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, kinShown } from "../../state/roomsStore";
import { folded, lensByApp, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, sidebarSheet, toasts, winW } from "../../state/store";
import { ROOMS_COMMANDS, ROOMS_PALETTE_COMMANDS, kinTarget } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { EntryMenu, type MenuAt } from "./rows";
import { ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const B = "dev.mini.browser";
const T = new Date(2027, 0, 15, 15, 0).getTime(); // local mid-afternoon, so the fold's part-of-day cutoff never lands on T in any time zone
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: T - 60_000, ownerInstance: "b", ...extra });
const K = (id: string) => keyOf({ appId: B, id });
const ROWS: SbEntry[] = [
  tab("t1", { title: "Ring buffers", state: { active: true }, lastActiveAt: T - 1000 }),
  tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], lastActiveAt: T - 2000 }),
  tab("t3", { title: "Back pressure", from: [{ rel: "opened", id: "t2" }], lastActiveAt: T - 3000 }),
  tab("t9", { title: "Lunch menu", lastActiveAt: T - 4000 }),
];

let root: HTMLElement;
let onMenu: ReturnType<typeof vi.fn>;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor")];
  sidebarEntries.value = ROWS;
  folded.value = new Set();
  lensByApp.value = { [B]: "tabs" };
  now.value = T;
  layout.value = { mode: 2, items: [v("b", B), v("e", "editor")] };
  focusedId.value = "b";
  toasts.value = [];
  sidebarSheet.value = false;
  setSidebarLayout("thread", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  onMenu = vi.fn();
  vi.mocked(sidebarCommand).mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); });
// The list draws itself again for what it reads, not because what is around it is drawn: a change of the entries goes in an `act`.
const draw = () => act(() => render(h(ThreadList, { onMenu }), root));
const findRow = (id: string) => root.querySelector<HTMLElement>(`[data-entry="${B}\u001f${id}"]`);
const rowOf = (id: string) => must(findRow(id), `row ${id}`);
const btnOf = (id: string) => must(rowOf(id).querySelector<HTMLButtonElement>(".sb-r"), `button of ${id}`);
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const menuOf = (id: string): MenuAt => {
  onMenu.mockClear();
  act(() => { rowOf(id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 })); });
  return must(onMenu.mock.calls.at(-1), "row menu call")[0] as MenuAt;
};
const cmd = (name: string) => must(ROOMS_PALETTE_COMMANDS.find((c) => c.name === name), name);

describe("Kin in Thread + Lens, lab off", () => {
  it("changes nothing: no mark, no menu item, K does nothing, no palette command", () => {
    draw();
    expect(root.querySelector(".rm-kin-mark")).toBeNull();
    expect(menuOf("t2").kin).toBeUndefined();
    press(btnOf("t2"), "k");
    expect(kinShown.value).toBeNull();
    expect(root.querySelector(".rm-kin")).toBeNull();
    expect(root.querySelector(".th-list")?.hasAttribute("data-kin")).toBe(false);
    expect(kinTarget()).toBeNull();
    expect(btnOf("t2").getAttribute("aria-keyshortcuts")).toBe("Alt+ArrowUp Alt+ArrowDown Space");
  });
});

describe("Kin in Thread + Lens, lab on", () => {
  beforeEach(() => { labKin.value = true; });

  it("marks rows that have kin, and only those, and keeps the row's other words", () => {
    draw();
    const marked = ["t1", "t2", "t3", "t9"].filter((id) => rowOf(id).querySelector(".rm-kin-mark"));
    expect(marked).toEqual(["t1", "t2", "t3"]);
    expect(rowOf("t2").querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("Opened from Ring buffers, 2 related");
    expect(btnOf("t2").getAttribute("aria-label")).toContain("Opened from Ring buffers");
    expect(btnOf("t9").getAttribute("aria-label")).not.toContain("related");
    // Round two hundred and seventy-three: a row with relatives tells assistive technology that K pulls its thread; others do not.
    expect(btnOf("t2").getAttribute("aria-keyshortcuts")).toBe("Alt+ArrowUp Alt+ArrowDown Space K");
    expect(btnOf("t9").getAttribute("aria-keyshortcuts")).toBe("Alt+ArrowUp Alt+ArrowDown Space");
  });

  it("offers Show kin in the row menu, lists the thread under the row, dims the rest, and Escape puts it back", async () => {
    draw();
    expect(menuOf("t9").kin).toBeUndefined();
    const m = menuOf("t2");
    expect(m.kin).toMatchObject({ shown: false });
    const host = document.createElement("div");
    document.body.appendChild(host);
    act(() => render(h(EntryMenu, { m, onClose: () => {}, onSnooze: () => {} }), host));
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("Show related"));
    act(() => must(item, "Show kin item").click());
    act(() => render(null, host));
    host.remove();
    await Promise.resolve();
    expect(kinShown.value).toBe(K("t2"));
    expect(politeText.value).toBe("Showing 2 related: 1 opened it, 1 opened from it. 1 on screen");
    const panel = must(root.querySelector<HTMLElement>("section.rm-kin"), "kin panel");
    expect(panel.getAttribute("aria-label")).toBe("Related to Durable queues");
    expect(rowOf("t2").nextElementSibling).toBe(panel); // inline, right under its row
    const items = [...panel.querySelectorAll<HTMLButtonElement>(".rm-kin-item")];
    expect(items.map((b) => b.getAttribute("aria-label"))).toEqual(["Ring buffers, opened it", "Back pressure, opened from it"]);
    expect(rowOf("t1").querySelector(".rm-kin-rel")?.textContent).toBe("opened it");
    expect(rowOf("t3").querySelector(".rm-kin-rel")?.textContent).toBe("opened from it");
    expect(rowOf("t9").classList.contains("dim")).toBe(true);
    expect(rowOf("t1").classList.contains("dim")).toBe(false);
    expect(rowOf("t2").classList.contains("dim")).toBe(false);
    expect(root.querySelector(".th-list")?.hasAttribute("data-kin")).toBe(true);
    // Arrow keys move through the thread; pressing one opens it; looking changed nothing.
    const first = must(items[0], "first kin item");
    const second = must(items[1], "second kin item");
    first.focus();
    press(first, "ArrowDown");
    expect(document.activeElement).toBe(items[1]);
    act(() => second.click());
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(expect.objectContaining({ id: "t3" }), "activate");
    press(second, "Escape");
    expect(kinShown.value).toBeNull();
    expect(root.querySelector(".rm-kin")).toBeNull();
    expect(root.querySelector(".sb-item.dim")).toBeNull();
    expect(sidebarEntries.value).toBe(ROWS);
    expect(layout.value.items.map((i) => i.id)).toEqual(["b", "e"]);
  });

  it("K on a focused row shows its kin and K again hides it; a row with none shows nothing", () => {
    draw();
    press(btnOf("t3"), "k");
    expect(kinShown.value).toBe(K("t3"));
    expect(root.querySelectorAll(".rm-kin-item")).toHaveLength(2); // its opener, and where that came from
    expect(root.querySelector(".rm-kin-stack")?.textContent).toBe("Group 3 tabs"); // offered; nothing is grouped until pressed
    press(btnOf("t3"), "K");
    expect(kinShown.value).toBeNull();
    press(btnOf("t9"), "k");
    expect(kinShown.value).toBeNull();
    expect(root.querySelector(".rm-kin")).toBeNull();
  });

  it("the mark on a row that opened 15 tabs counts them all: 15 related", () => {
    act(() => { sidebarEntries.value = [ROWS[0] ?? tab("t1"), ...Array.from({ length: 15 }, (_, i) => tab(`k${i}`, { title: `Queue ${i}`, openedAt: T - 50_000 + i, from: [{ rel: "opened", id: "t1" }], lastActiveAt: T - 5000 - i }))]; });
    draw();
    expect(rowOf("t1").querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("15 related");
    expect(btnOf("t1").getAttribute("aria-label")).toContain("15 related");
  });

  it("a thread longer than what is listed says 12 of 15 related, and a line for the rest; a short one has no such line", async () => {
    act(() => { sidebarEntries.value = [ROWS[0] ?? tab("t1"), ...Array.from({ length: 15 }, (_, i) => tab(`k${i}`, { title: `Queue ${i}`, openedAt: T - 50_000 + i, from: [{ rel: "opened", id: "t1" }], lastActiveAt: T - 5000 - i }))]; });
    draw();
    press(btnOf("t1"), "k");
    await Promise.resolve();
    expect(politeText.value).toBe("Showing 12 of 15 related: 12 opened from it");
    const panel = must(root.querySelector<HTMLElement>("section.rm-kin"), "kin panel");
    expect(panel.querySelector(".rm-kin-head .t")?.textContent).toBe("12 of 15 related");
    expect(panel.querySelector(".rm-kin-list")?.getAttribute("aria-label")).toBe("12 of 15 related");
    expect(panel.querySelectorAll(".rm-kin-item")).toHaveLength(12);
    expect(panel.querySelector(".rm-kin-more")?.textContent).toBe("And 3 more on this thread, not listed.");
    press(btnOf("t1"), "K");
    act(() => { sidebarEntries.value = ROWS; });
    draw();
    press(btnOf("t2"), "k");
    expect(root.querySelector(".rm-kin")).not.toBeNull();
    expect(root.querySelector(".rm-kin-more")).toBeNull();
  });

  it("Show all 15 lists the whole thread and lights its rows; Show fewer lists 12 again; the keyboard stays on the button", async () => {
    act(() => { sidebarEntries.value = [ROWS[0] ?? tab("t1"), ...Array.from({ length: 15 }, (_, i) => tab(`k${i}`, { title: `Queue ${i}`, openedAt: T - 50_000 + i, from: [{ rel: "opened", id: "t1" }], lastActiveAt: T - 5000 - i }))]; });
    draw();
    press(btnOf("t1"), "k");
    const panel = must(root.querySelector<HTMLElement>("section.rm-kin"), "kin panel");
    const all = must(panel.querySelector<HTMLButtonElement>("button.rm-kin-all"), "Show all");
    expect([all.textContent, all.getAttribute("aria-label"), all.getAttribute("aria-expanded")]).toEqual(["Show all 15", "Show all 15 related on this thread", "false"]);
    expect(rowOf("k0").classList.contains("dim")).toBe(true); // not listed, so not lit
    expect(must(panel.querySelector(".rm-kin-stack"), "stack").textContent).toBe("Group 13 tabs");
    act(() => { all.focus(); all.click(); });
    await Promise.resolve();
    expect(document.activeElement).toBe(all);
    expect([all.textContent, all.getAttribute("aria-expanded")]).toEqual(["Show fewer", "true"]);
    const items = [...panel.querySelectorAll<HTMLButtonElement>(".rm-kin-item")];
    expect(items).toHaveLength(15);
    expect(panel.querySelector(".rm-kin-head .t")?.textContent).toBe("15 related");
    expect(panel.querySelector(".rm-kin-list")?.getAttribute("aria-label")).toBe("15 related");
    expect(panel.querySelector(".rm-kin-more")).toBeNull();
    expect(politeText.value).toBe("Showing 15 related: 15 opened from it");
    expect(rowOf("k0").classList.contains("dim")).toBe(false);
    expect(rowOf("k0").querySelector(".rm-kin-rel")?.textContent).toBe("opened from it");
    // A stack gathers at most 12 opened straight from the row (state/kinStack.ts), so the 15 listed still make 13 tabs.
    expect(must(panel.querySelector(".rm-kin-stack"), "stack").textContent).toBe("Group 13 tabs");
    press(must(items[0], "first"), "End");
    expect(document.activeElement).toBe(items[14]);
    act(() => { all.focus(); all.click(); });
    await Promise.resolve();
    expect(document.activeElement).toBe(all);
    expect([all.textContent, all.getAttribute("aria-expanded")]).toEqual(["Show all 15", "false"]);
    expect(panel.querySelectorAll(".rm-kin-item")).toHaveLength(12);
    expect(panel.querySelector(".rm-kin-head .t")?.textContent).toBe("12 of 15 related");
    expect(panel.querySelector(".rm-kin-more")?.textContent).toBe("And 3 more on this thread, not listed.");
    expect(politeText.value).toBe("Showing 12 of 15 related: 12 opened from it");
    expect(rowOf("k0").classList.contains("dim")).toBe(true);
    // A thread that lists everything has no Show all.
    press(btnOf("t1"), "K");
    act(() => { sidebarEntries.value = ROWS; });
    draw();
    press(btnOf("t2"), "k");
    expect(root.querySelector(".rm-kin")).not.toBeNull();
    expect(root.querySelector(".rm-kin-all")).toBeNull();
  });

  it("Stack N tabs gathers only the rows listed: before Show all, and after it", async () => {
    // A row three steps from a wide fan of where it came from: the capped thread lists the 24 furthest back (where the thread
    // started first) and none of the three steps next to the row, so nothing listed can go in a stack with it. Show all lists
    // those too, and the stack gathers them.
    const s = Array.from({ length: 27 }, (_, i) => tab(`s${i}`, { lastActiveAt: T - 90_000 - i }));
    const r = Array.from({ length: 9 }, (_, i) => tab(`r${i}`, { from: [0, 1, 2].map((j) => ({ rel: "opened" as const, id: `s${i * 3 + j}` })), lastActiveAt: T - 80_000 - i }));
    const q = Array.from({ length: 3 }, (_, i) => tab(`q${i}`, { from: [0, 1, 2].map((j) => ({ rel: "opened" as const, id: `r${i * 3 + j}` })), lastActiveAt: T - 70_000 - i }));
    const chain = [
      tab("p4", { from: q.map((x) => ({ rel: "opened" as const, id: x.id })), lastActiveAt: T - 60_000 }),
      tab("p3", { from: [{ rel: "opened", id: "p4" }], lastActiveAt: T - 50_000 }),
      tab("p2", { from: [{ rel: "opened", id: "p3" }], lastActiveAt: T - 40_000 }),
      tab("p1", { from: [{ rel: "opened", id: "p2" }], lastActiveAt: T - 30_000 }),
      tab("e", { title: "Credit flow", state: { active: true }, from: [{ rel: "opened", id: "p1" }], lastActiveAt: T - 1000 }),
    ];
    act(() => { sidebarEntries.value = [...chain.reverse(), ...q, ...r, ...s]; });
    draw();
    press(btnOf("e"), "k");
    const panel = must(root.querySelector<HTMLElement>("section.rm-kin"), "kin panel");
    expect(panel.querySelector(".rm-kin-head .t")?.textContent).toBe("24 of 43 related");
    expect(panel.querySelector(".rm-kin-list")?.getAttribute("aria-label")).toBe("24 of 43 related");
    expect(panel.querySelector(".rm-kin-stack")).toBeNull(); // nothing listed can go with it
    act(() => must(panel.querySelector<HTMLButtonElement>("button.rm-kin-all"), "Show all").click());
    await Promise.resolve();
    expect(panel.querySelector(".rm-kin-list")?.getAttribute("aria-label")).toBe("43 related");
    expect(panel.querySelector(".rm-kin-head .t")?.textContent).toBe("Opened from Page p1");
    const stack = must(panel.querySelector<HTMLButtonElement>(".rm-kin-stack"), "stack");
    expect(stack.textContent).toBe("Group 4 tabs");
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_e", ids: ["p3", "p2", "p1", "e"] });
    act(() => stack.click());
    for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
    const [anchor, c, extra] = must(vi.mocked(sidebarCommand).mock.calls[0], "group call");
    expect([anchor.id, c, extra]).toEqual(["p3", "action", { action: "kin:stack", with: ["p2", "p1", "e"] }]);
  });

  it("offers Open beside for an open Browser relative, which moves panes only on the press and offers Undo", () => {
    draw();
    press(btnOf("t2"), "k");
    const beside = [...root.querySelectorAll<HTMLButtonElement>(".rm-kin-beside")];
    expect(beside.map((b) => b.getAttribute("aria-label"))).toEqual(["Open Ring buffers beside this", "Open Back pressure beside this"]);
    expect(layout.value.items.map((i) => i.id)).toEqual(["b", "e"]); // looking moved nothing
    act(() => must(beside[0], "first Open beside").click());
    expect(layout.value.items.filter((i) => i.slot === "pane" && i.appId === B)).toHaveLength(2);
    expect(toasts.value.at(-1)?.action).toBe("Undo");
  });

  it("lists the thread at the top when its row is not drawn, as the palette's Show kin for this tab does", () => {
    lensByApp.value = { [B]: "stacks" };
    act(() => { sidebarEntries.value = ROWS.map((e) => (e.id === "t1" ? e : { ...e, group: { id: "g", title: "Queues" } })); });
    folded.value = new Set(["thread:grp:g"]);
    draw();
    act(() => { kinShown.value = K("t3"); });
    expect(findRow("t3")).toBeNull();
    const panel = must(root.querySelector<HTMLElement>("section.rm-kin"), "kin panel");
    expect(panel.getAttribute("aria-label")).toBe("Related to Back pressure");
    expect(root.querySelector(".th-list")?.firstElementChild).toBe(panel);
  });

  it("lists the thread at the top when its chat sits in a closed Earlier fold", () => {
    lensByApp.value = { [B]: "stacks" };
    const chat = (id: string, ago: number, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "chat", title: `Chat ${id}`, lastActiveAt: T - ago, ...extra });
    // Six newer chats fill the stack's rows in sight, so the related one folds away.
    act(() => { sidebarEntries.value = [...ROWS, ...Array.from({ length: 6 }, (_, i) => chat(`c${i}`, (i + 1) * 60_000)), chat("old", 3_600_000, { title: "Queue notes", from: [{ rel: "opened", id: "t1" }] })]; });
    draw();
    const head = must([...root.querySelectorAll<HTMLButtonElement>(".th-ghead")].find((b) => b.textContent?.includes("Chats and runs")), "chats group");
    if (head.getAttribute("aria-expanded") !== "true") act(() => head.click());
    expect(findRow("c0")).not.toBeNull();
    expect(findRow("old")).toBeNull();
    act(() => { kinShown.value = K("old"); });
    const panel = must(root.querySelector<HTMLElement>("section.rm-kin"), "kin panel");
    expect(panel.getAttribute("aria-label")).toBe("Related to Queue notes");
    expect(root.querySelector(".th-list")?.firstElementChild).toBe(panel);
  });

  it("the palette pulls the thread of the tab in front in the default sidebar, and Hide kin puts it back", () => {
    draw();
    expect(kinTarget()).toBe(K("t1"));
    expect(cmd("rooms.kin").available()).toBe(true);
    act(() => must(ROOMS_COMMANDS["rooms.kin"], "rooms.kin")());
    expect(kinShown.value).toBe(K("t1"));
    expect(root.querySelector<HTMLElement>("section.rm-kin")?.getAttribute("aria-label")).toBe("Related to Ring buffers");
    expect(cmd("rooms.kinHide").available()).toBe(true);
    act(() => must(ROOMS_COMMANDS["rooms.kinHide"], "rooms.kinHide")());
    expect(kinShown.value).toBeNull();
  });

  it("the palette's Stack from this thread is offered here too and sends the same ids-only message as the thread's button", async () => {
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_t", ids: ["t1", "t2"] });
    draw();
    expect(kinShown.value).toBeNull();
    const stack = cmd("rooms.kinStack");
    expect(stack.available()).toBe(true);
    expect(stack.title).toBe("Group 2 tabs from this thread");
    act(() => must(ROOMS_COMMANDS["rooms.kinStack"], "rooms.kinStack")());
    for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
    const [e, c, extra] = must(vi.mocked(sidebarCommand).mock.calls[0], "group call");
    expect([e.id, c, extra]).toEqual(["t1", "action", { action: "kin:stack", with: ["t2"] }]);
    expect(JSON.stringify(extra)).not.toMatch(/Ring|Durable|http/);
    expect(toasts.value.at(-1)).toMatchObject({ action: "Undo", icon: "layers" });
  });

  it("after Stack N tabs worked, the keyboard is on the thread's first relative, and stays when the stack is published", async () => {
    // In the Tabs lens the thread stays where it is when its tabs are grouped, so nothing else would move the keyboard.
    const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
    await frame(); // an earlier test's Escape puts the keyboard back on its row a frame later
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_k", ids: ["t1", "t2", "t3"] });
    draw();
    press(btnOf("t3"), "k");
    const btn = must(root.querySelector<HTMLButtonElement>(".rm-kin-stack"), "group button");
    act(() => { btn.focus(); btn.click(); });
    for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
    await frame();
    const first = must(root.querySelector(".rm-kin")?.querySelector<HTMLElement>(".rm-kin-item"), "first relative");
    expect(document.activeElement).toBe(first);
    const g = { id: "g_k", title: "Ring buffers" };
    act(() => { sidebarEntries.value = ROWS.map((r) => (r.id === "t9" ? r : { ...r, group: g })); });
    draw();
    expect(root.querySelector(".rm-kin-stack")).toBeNull();
    expect(document.activeElement).toBe(first);
  });
});
