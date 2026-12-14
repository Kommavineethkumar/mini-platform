// @vitest-environment happy-dom
// Kin round eighty-seven: a Browser group holds only tabs, so when the person stacks a thread its notes and Agent chats
// (at most two) open beside the stack as panes, after the Browser made it. The label names what it gathers; private and
// Room-walled rows never come along; the toast's Undo takes the stack apart and closes only the panes it opened.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { politeText } from "../../state/announce";
import { columnSlots, type ShellLayout, type ViewItem } from "../../state/layout";
import { labCustoms, labKin, resetLabsForTest } from "../../state/labs";
import { kinGraph, kinThreadListed, type Room } from "../../state/rooms";
import { __resetRoomsForTests, roomsState } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, toasts, winW } from "../../state/store";
import { frameById } from "../bridge";
import { ROOMS_COMMANDS, ROOMS_PALETTE_COMMANDS, kinStackTarget } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { KIN_STACK_ACTION, KIN_UNSTACK_ACTION, makeKinStack } from "./kinStack";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const B = "dev.mini.browser";
const N = "dev.mini.notes";
const A = "dev.mini.agent";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ownerInstance: "b", ...extra });
// The chat c1 found "Ring buffers"; "Durable queues" (in front) was opened from it; "Queue notes" cites "Durable queues".
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "aa", lastActiveAt: 1 };
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "cites", id: "t2", appId: B }], lastActiveAt: 2 };
const ROWS: SbEntry[] = [
  tab("t1", { title: "Ring buffers", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 5 }),
  tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], state: { active: true }, lastActiveAt: 6 }),
  tab("t3", { title: "Backpressure", from: [{ rel: "opened", id: "t2" }], lastActiveAt: 3 }),
  NOTE,
  CHAT,
];
// The Browser and the Editor on screen, the Agent open as a hidden column; no Notes pane yet.
const START: ShellLayout = { mode: 2, items: [v("b", B), v("e", "editor"), v("aa", A)] };
const cols = () => columnSlots(layout.value, layout.value.mode).map((c) => c?.id ?? "");

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent")];
  sidebarEntries.value = ROWS;
  folded.value = new Set();
  layout.value = START;
  focusedId.value = "b";
  toasts.value = [];
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarCommand).mockImplementation(async (_e, _cmd, extra) => ((extra as { action?: string } | undefined)?.action === KIN_STACK_ACTION ? { ok: true, groupId: "g_k", ids: ["t1", "t2", "t3"] } : null));
  vi.mocked(frameById).mockImplementation(() => ({}) as never);
});
afterEach(() => { act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); });
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const rowOf = (id: string) => must(root.querySelector<HTMLElement>(`[data-entry="${B}\u001f${id}"]`), `row ${id}`);
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const stackBtn = () => root.querySelector<HTMLButtonElement>(".rm-kin-stack");
const lastToast = () => must(toasts.value.at(-1), "toast");
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const paletteRow = () => must(ROOMS_PALETTE_COMMANDS.find((c) => c.name === "rooms.kinStack"), "rooms.kinStack");
const calls = () => vi.mocked(sidebarCommand).mock.calls;

describe("Stack a thread with its notes and chats beside it", () => {
  it("names what it gathers, on the thread's button and in the palette", () => {
    draw();
    press(must(rowOf("t2").querySelector(".sb-r"), "row button"), "k");
    expect(must(stackBtn(), "stack button").textContent).toBe("Stack 3 tabs, a note and a chat");
    expect(must(stackBtn(), "stack button").getAttribute("aria-label")).toBe("Stack 3 tabs, a note and a chat from this thread: the tabs in one stack, with a note and a chat beside them");
    expect(paletteRow().title).toBe("Stack 3 tabs, a note and a chat from this thread");
    sidebarEntries.value = ROWS.filter((e) => e !== CHAT);
    expect(paletteRow().title).toBe("Stack 3 tabs and a note from this thread");
    // Nothing is sent or moved before the press.
    expect(calls()).toEqual([]);
    expect(layout.value).toEqual(START);
  });

  it("after the Browser made the stack, opens the chat and the note beside it, each pane asked for its own row", async () => {
    act(() => must(ROOMS_COMMANDS["rooms.kinStack"], "handler")());
    await flush();
    const [e, cmd, extra] = must(calls()[0], "stack call");
    expect([e.id, cmd, extra]).toEqual(["t1", "action", { action: KIN_STACK_ACTION, with: ["t2", "t3"] }]);
    // The stack's Browser pane on the left, then the chat's own Agent pane, then a new Notes pane, in the thread's order.
    const [b, aa, nn] = cols();
    expect([layout.value.mode, b, aa]).toEqual([3, "b", "aa"]);
    const notesPane = must(layout.value.items.find((i) => i.id === nn), "notes pane");
    expect(notesPane.appId).toBe(N);
    expect(layout.value.items.some((i) => i.id === "e")).toBe(true);
    expect(focusedId.value).toBe("b");
    const shown = calls().filter((c) => c[1] === "activate").map((c) => [c[0].id, c[3]]);
    expect(shown).toEqual([["c1", "aa"], ["n1", nn]]);
    expect(politeText.value).toBe("Stacked 3 tabs from this thread, with a note and a chat beside them.");
    expect(lastToast()).toMatchObject({ action: "Undo", icon: "layers", ttl: 10_000 });

    // Undo: the stack is taken apart and the layout is as it was, so only the Notes pane it opened is closed.
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(layout.value.items.map((i) => i.id)).toEqual(["b", "e", "aa"]);
    expect(layout.value.mode).toBe(2);
    expect(layout.value.items.some((i) => i.appId === N)).toBe(false);
    const undo = must(calls().find((c) => (c[2] as { action?: string } | undefined)?.action?.startsWith(KIN_UNSTACK_ACTION)), "unstack");
    expect(undo[2]).toEqual({ action: `${KIN_UNSTACK_ACTION}g_k`, expect: ["t1", "t2", "t3"] });
  });

  it("leaves the panes alone on Undo once the person changed them, and still takes the stack apart", async () => {
    vi.mocked(sidebarCommand).mockImplementation(async (_e, _cmd, extra) => {
      const a = (extra as { action?: string } | undefined)?.action;
      return a === KIN_STACK_ACTION ? { ok: true, groupId: "g_k", ids: ["t1", "t2", "t3"] } : a?.startsWith(KIN_UNSTACK_ACTION) ? { ok: true } : null;
    });
    expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(true);
    await flush();
    const changed: ShellLayout = { mode: 1, items: [v("b", B), ...layout.value.items.filter((i) => i.id !== "b")] };
    layout.value = changed;
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(layout.value).toEqual(changed);
    expect(politeText.value).toBe("The stack was taken apart. Its tabs are loose again.");
  });

  it("never brings a private note or a chat walled in another Room, and takes one only when two columns fit", () => {
    sidebarEntries.value = ROWS.map((e) => (e === NOTE ? { ...e, private: true } : e));
    expect(must(kinStackTarget(), "plan").beside?.map((e) => e.id)).toEqual(["c1"]);
    expect(paletteRow().title).toBe("Stack 3 tabs and a chat from this thread");

    // With Customs on, a chat kept in a Room is walled from this window (the hallway).
    sidebarEntries.value = ROWS;
    const room = { id: "rm_walled01", name: "Work", layout: {}, tabs: {}, members: [{ appId: A, id: "c1" }], focus: "c0", zoom: null, origin: "saved", pinned: false, visitedAt: 0, visits: [] } as unknown as Room;
    roomsState.value = { ...roomsState.value, rooms: [room] };
    labCustoms.value = true;
    expect(must(kinStackTarget(), "plan").beside?.map((e) => e.id)).toEqual(["n1"]);
    labCustoms.value = false;
    roomsState.value = { ...roomsState.value, rooms: [] };

    // A window with room for two panes: one comes along, the first on the thread.
    winW.value = 1150;
    expect(must(kinStackTarget(), "plan").beside?.map((e) => e.id)).toEqual(["c1"]);
    winW.value = 900;
    expect(must(kinStackTarget(), "plan").beside).toBeUndefined();
    expect(paletteRow().title).toBe("Stack 3 tabs from this thread");
  });

  it("does nothing with Kin off: no offer, nothing sent, no pane opened", async () => {
    labKin.value = false;
    expect(kinStackTarget()).toBeNull();
    expect(paletteRow().available()).toBe(false);
    act(() => must(ROOMS_COMMANDS["rooms.kinStack"], "handler")());
    expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(false);
    await flush();
    expect(calls()).toEqual([]);
    expect(layout.value).toEqual(START);
  });
});

/** The thread of the tab in front ("Durable queues"), as the palette reads it. */
function threadList() {
  return kinThreadListed(kinGraph(sidebarEntries.value, roomsState.value.rooms), keyOf({ appId: B, id: "t2" }), false).list;
}
