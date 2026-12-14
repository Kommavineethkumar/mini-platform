// @vitest-environment happy-dom
// Kin, three rows at once (LABS-BUILT round one hundred and two): from a pulled thread, "Open 3 side by side" in the thread's
// head puts the row and two of its relatives, open rows of apps other than the Browser (a chat, the note its run made and the
// shell started from its folder), in three panes on the person's press, the thread's order left to right, with Undo. Each
// pane is asked to show its own row, and only that pane; focus stays with the row whose thread is shown.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { columnSlots, type ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { clearPlacePanes } from "../../state/gravityPlacePane";
import { labCustoms, labKin, resetLabsForTest } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import { __resetRoomsForTests, saveAsRoom } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, sidebarSheet, toasts, winW } from "../../state/store";
import { frameById } from "../bridge";
import { sidebarCommand } from "./commands";
import { openThreeBeside, threeBesideFor } from "./kinBeside";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const A = "dev.mini.agent";
const T = "dev.mini.terminal";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// An Agent run in "Ring buffers chat" made "Queue notes", and its "Open a terminal here" started "zsh" in the chat's folder.
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", state: { active: true }, lastActiveAt: 2 };
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", from: [{ rel: "made", id: "c1", appId: A }], lastActiveAt: 3 };
const PTY: SbEntry = { appId: T, id: "pty:1", kind: "session", title: "zsh", ownerInstance: "t", from: [{ rel: "opened", id: "c1", appId: A }], lastActiveAt: 4 };
const ROWS: SbEntry[] = [CHAT, NOTE, PTY];
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
// The chat and an Editor on screen; Notes and the Terminal open as hidden columns.
const START = { mode: 2 as const, items: [v("a", A), v("e", "editor"), v("nn", N), v("t", T)] };

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent"), app(T, "Terminal")];
  sidebarEntries.value = ROWS;
  folded.value = new Set();
  layout.value = START;
  focusedId.value = "a";
  toasts.value = [];
  sidebarSheet.value = false;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  __resetRoomsForTests("");
  clearPlacePanes();
  vi.mocked(sidebarCommand).mockClear();
  vi.mocked(frameById).mockImplementation(() => ({}) as never);
});
afterEach(() => { vi.useRealTimers(); act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); clearPlacePanes(); });
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const rowOf = (id: string, appId: string) => must(root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`));
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const shownCols = () => columnSlots(layout.value, layout.value.mode).map((i) => i?.id ?? "");
const three = () => root.querySelector<HTMLButtonElement>(".rm-kin-three");
const lastToast = () => must(toasts.value.at(-1));
/** Each ask as row id, command and the one pane it was sent to. */
const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c, , into]) => `${e.id}:${c}@${into ?? "-"}`);
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const relOf = (entry: SbEntry, dir: "from" | "to", rel: "made" | "opened" = "made", o: Partial<KinRelative> = {}): KinRelative =>
  ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null, depth: 1, ...o });
/** The chat's thread: the note its run made and the shell started from it. */
const CHAT_THREAD = () => [relOf(NOTE, "to"), relOf(PTY, "to", "opened")];

describe("Open 3 side by side", () => {
  it("puts a chat, its note and its shell in three panes from the chat's thread, and Undo puts the panes back", async () => {
    saveAsRoom({ name: "Research" });
    const saved = layout.value;
    draw();
    press(must(rowOf("c1", A).querySelector(".sb-r")), "k");
    const btn = must(three());
    expect(btn.textContent).toBe("Open 3 side by side");
    // The thread's order: the chat, then what came from it, newest first (the shell, then the note).
    expect(btn.getAttribute("aria-label")).toBe("Open 3 side by side from this thread: Ring buffers chat, zsh and Queue notes");
    act(() => btn.click());
    // Each row in the pane that published it, the chat on the left; nothing new was opened and nothing closed.
    expect(shownCols()).toEqual(["a", "t", "nn"]);
    expect(layout.value.items.map((i) => i.id).sort()).toEqual(["a", "e", "nn", "t"]);
    await settle();
    expect(calls()).toEqual(["c1:activate@a", "pty:1:activate@t", "n1:activate@nn"]);
    expect(focusedId.value).toBe("a"); // focus stays with the chat whose thread is shown
    expect(politeText.value).toBe("Ring buffers chat, zsh and Queue notes side by side.");
    expect(lastToast()).toMatchObject({ text: "Ring buffers chat, zsh and Queue notes side by side.", action: "Undo", ttl: 10_000 });
    // The button stays, so the keyboard does not fall to the page.
    expect(three()?.isConnected).toBe(true);
    act(() => must(lastToast().onAction)());
    expect(layout.value).toEqual(saved);
    expect(shownCols()).toEqual(["a", "e"]);
    await settle();
    expect(politeText.value).toBe("Panes put back as they were.");
  });

  it("opens a new view of an app with no pane here, and keeps the panes that hold the others", async () => {
    sidebarEntries.value = [{ ...CHAT, ownerInstance: undefined }, NOTE, PTY];
    const chat = must(sidebarEntries.value[0]);
    layout.value = { mode: 2, items: [v("nn", N), v("t", T)] };
    focusedId.value = "nn";
    expect(openThreeBeside(chat, CHAT_THREAD())).toBe(true);
    const cols = shownCols();
    expect(cols.slice(1)).toEqual(["nn", "t"]);
    const fresh = must(cols[0]);
    expect(layout.value.items.find((i) => i.id === fresh)?.appId).toBe(A);
    await settle();
    expect(calls()).toEqual([`c1:activate@${fresh}`, "n1:activate@nn", "pty:1:activate@t"]);
    expect(focusedId.value).toBe(fresh);
  });

  it("gives two rows of one app two panes: a chat with two notes", async () => {
    const older: SbEntry = { ...NOTE, id: "n2", title: "Older notes", ownerInstance: undefined };
    sidebarEntries.value = [CHAT, NOTE, older];
    layout.value = { mode: 2, items: [v("a", A), v("nn", N), v("n9", N)] };
    expect(openThreeBeside(CHAT, [relOf(NOTE, "to"), relOf(older, "to")])).toBe(true);
    expect(shownCols()).toEqual(["a", "nn", "n9"]);
    await settle();
    expect(calls()).toEqual(["c1:activate@a", "n1:activate@nn", "n2:activate@n9"]);
  });

  it("when the three panes are already on screen in that order, only brings the rows forward, with no layout change or toast", async () => {
    layout.value = { mode: 3, items: [v("a", A), v("nn", N), v("t", T)] };
    const before = layout.value;
    expect(openThreeBeside(CHAT, CHAT_THREAD())).toBe(false);
    expect(layout.value).toBe(before);
    expect(toasts.value).toHaveLength(0);
    await settle();
    expect(calls()).toEqual(["c1:activate@a", "n1:activate@nn", "pty:1:activate@t"]);
    expect(politeText.value).toBe("Ring buffers chat, Queue notes and zsh side by side.");
  });

  it("asks nothing once the panes changed meanwhile, and Undo then changes nothing", async () => {
    vi.useFakeTimers();
    vi.mocked(frameById).mockImplementation(() => undefined);
    expect(openThreeBeside(CHAT, CHAT_THREAD())).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(calls()).toEqual([]);
    const moved = { ...layout.value, mode: 1 as const };
    layout.value = moved;
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
    await vi.advanceTimersByTimeAsync(200);
    expect(calls()).toEqual([]);
    act(() => must(lastToast().onAction)());
    expect(layout.value).toBe(moved);
    await vi.advanceTimersByTimeAsync(50);
    expect(politeText.value).toBe("The panes changed since, so nothing was put back.");
  });

  it("is not offered from a thread with only two such rows, or for a tab no Browser pane here holds", () => {
    // The note's thread lists the chat only (the shell is the chat's, a sibling, not on the note's thread).
    expect(threeBesideFor(NOTE, [relOf(CHAT, "from")])).toBeNull();
    // Its Browser view "b" is not in this window (a tab in a Browser pane here can be one: rooms.kinBesideThreeTab.ui.test.ts).
    const tab: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b" };
    expect(threeBesideFor(CHAT, [relOf(NOTE, "to"), relOf(tab, "to", "opened")])).toBeNull();
    expect(threeBesideFor(tab, [relOf(CHAT, "from"), relOf(NOTE, "to")])).toBeNull();
  });

  it("is not offered for a private, redacted or unpublished row, a turned-off app, a walled row, too narrow or with the lab off", () => {
    expect(threeBesideFor(CHAT, CHAT_THREAD())?.map((e) => e.id)).toEqual(["c1", "n1", "pty:1"]);
    expect(threeBesideFor(CHAT, [relOf(NOTE, "to"), relOf(PTY, "to", "opened", { private: true })])).toBeNull();
    expect(threeBesideFor(CHAT, [relOf(NOTE, "to"), relOf({ ...PTY, redacted: true }, "to", "opened")])).toBeNull();
    expect(threeBesideFor({ ...CHAT, private: true }, CHAT_THREAD())).toBeNull();
    // A Terminal session that no view published has no pane to be shown in.
    expect(threeBesideFor(CHAT, [relOf(NOTE, "to"), relOf({ ...PTY, id: "pty:9" }, "to", "opened")])).toBeNull();
    apps.value = [app(N, "Notes"), app(A, "Agent"), { ...(app(T, "Terminal") as object), enabled: false } as never];
    expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
    apps.value = [app(N, "Notes"), app(A, "Agent"), app(T, "Terminal")];
    expect(threeBesideFor(CHAT, CHAT_THREAD())).not.toBeNull(); // the Browser is not needed
    // With Customs on, a relative in another Room than this window's is walled off.
    labCustoms.value = true;
    const away = { id: "r9", name: "Elsewhere" } as KinRelative["room"];
    expect(threeBesideFor(CHAT, [relOf(NOTE, "to"), relOf(PTY, "to", "opened", { room: away })])).toBeNull();
    labCustoms.value = false;
    expect(threeBesideFor(CHAT, [relOf(NOTE, "to"), relOf(PTY, "to", "opened", { room: away })])).not.toBeNull();
    winW.value = 1200; // room for two panes only
    expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
    winW.value = 1400;
    labKin.value = false;
    expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
    expect(openThreeBeside(CHAT, CHAT_THREAD())).toBe(false);
    expect(layout.value).toBe(START);
    expect(toasts.value).toHaveLength(0);
  });

  it("draws no button on a thread with two such rows", () => {
    sidebarEntries.value = [CHAT, NOTE];
    saveAsRoom({ name: "Research" });
    draw();
    press(must(rowOf("c1", A).querySelector(".sb-r")), "k");
    expect(root.querySelector(".rm-kin")).not.toBeNull();
    expect(three()).toBeNull();
    // The per-row Open beside is still there for the two.
    expect(root.querySelectorAll(".rm-kin-beside")).toHaveLength(1);
  });
});
