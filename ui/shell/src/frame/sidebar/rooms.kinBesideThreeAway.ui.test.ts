// @vitest-environment happy-dom
// Kin round one hundred and fourteen. First, what was asked about: an Editor file a chat's run made is already one of the
// three "Open 3 side by side" can pick (an open row of an app other than the Browser, round one hundred and two), shown in its
// Editor pane. Then the gap round one hundred and eight left: a tab whose Browser view is in another window. It is still never
// one of the three, but its line in the thread says "in another window", the three's tooltip and the palette's second line say
// why it is not among them, and when the shell can tell which window holds it (the only other window that says it shows a
// Browser view), the line's button brings that window forward, as the window switcher does. Open beside is no longer offered
// for such a tab beside another app's row, whose press could only say it was not here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { columnSlots, type ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { clearPlacePanes } from "../../state/gravityPlacePane";
import { labKin, resetLabsForTest } from "../../state/labs";
import { showMainWindow } from "../../state/popWindows";
import type { KinRelative } from "../../state/rooms";
import { __resetRoomsForTests, saveAsRoom } from "../../state/roomsStore";
import type { RuntimePeer } from "../../state/runtimeBus";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, peerWindows, sidebarSheet, toasts, winW } from "../../state/store";
import { frameById } from "../bridge";
import { kinBesideSub } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { awayWords, canOpenBeside, kinBesidePlan, openThreeBeside, showTabWindow, tabAwayOf, threeAway, threeBesideFor } from "./kinBeside";
import { RoomsList } from "./Rooms";

const { focusWindow } = vi.hoisted(() => ({ focusWindow: vi.fn() }));
vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
vi.mock("../../state/runtimeBus", async (orig) => ({ ...(await orig<typeof import("../../state/runtimeBus")>()), runtimeBus: () => ({ focus: focusWindow }) }));
vi.mock("../../state/popWindows", async (orig) => ({ ...(await orig<typeof import("../../state/popWindows")>()), showMainWindow: vi.fn() }));
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const A = "dev.mini.agent";
const E = "dev.mini.editor";
const v = (id: string, appId = id, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// An Agent run in "Ring buffers chat" found the page "Ring buffers" (a tab whose Browser view "b9" is in another window), made
// the file "ring.rs" (in Editor view "e") and made "Queue notes" (in Notes view "nn").
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", state: { active: true }, lastActiveAt: 2 };
const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b9", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 5 };
const FILE: SbEntry = { appId: E, id: "src/ring.rs", kind: "item", title: "ring.rs", ownerInstance: "e", from: [{ rel: "made", id: "c1", appId: A }], lastActiveAt: 4 };
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", from: [{ rel: "made", id: "c1", appId: A }], lastActiveAt: 3 };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
// The chat and a Browser on screen; the Editor and Notes open as hidden columns. The tab's own Browser view is not here.
const START = { mode: 2 as const, items: [v("a", A), v("b", B), v("e", E), v("nn", N)] };
const peer = (windowId: string, views: string[], o: Partial<RuntimePeer> = {}): RuntimePeer =>
  ({ windowId, title: windowId === "main" ? "Main" : "Window", views: views.map((appId) => ({ appId, viewId: "main" })), focusedAt: 0, ...o });

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app(E, "Editor"), app(N, "Notes"), app(A, "Agent")];
  sidebarEntries.value = [CHAT, TAB, FILE, NOTE];
  folded.value = new Set();
  layout.value = START;
  focusedId.value = "a";
  toasts.value = [];
  sidebarSheet.value = false;
  peerWindows.value = [peer("w2", [B, N])];
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  __resetRoomsForTests("");
  clearPlacePanes();
  focusWindow.mockClear();
  vi.mocked(showMainWindow).mockClear();
  vi.mocked(sidebarCommand).mockClear();
  vi.mocked(frameById).mockImplementation(() => ({}) as never);
});
afterEach(() => { act(() => render(null, root)); root.remove(); peerWindows.value = []; resetLabsForTest(); __resetRoomsForTests(""); clearPlacePanes(); });
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const rowOf = (id: string, appId: string) => must(root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`));
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const shownCols = () => columnSlots(layout.value, layout.value.mode).map((i) => i?.id ?? "");
const three = () => root.querySelector<HTMLButtonElement>(".rm-kin-three");
/** The thread's line for a relative, by its name. */
const lineOf = (title: string) => must([...root.querySelectorAll<HTMLElement>(".rm-kin-list li")].find((li) => li.querySelector(".rm-kin-item .t")?.textContent === title));
const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c, , into]) => `${e.id}:${c}@${into ?? "-"}`);
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const relOf = (entry: SbEntry, dir: "from" | "to", rel: KinRelative["rel"] = "made", o: Partial<KinRelative> = {}): KinRelative =>
  ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null, depth: 1, ...o });
/** The chat's thread: the tab its run found, the file and the note it made, newest first. */
const CHAT_THREAD = () => [relOf(TAB, "to", "found"), relOf(FILE, "to"), relOf(NOTE, "to")];
const ids = (rows: SbEntry[] | null) => rows?.map((e) => e.id) ?? null;

describe("an Editor file among the three", () => {
  it("is already one of the three: the chat, the file its run made and its note, the file in its Editor pane", async () => {
    const list = [relOf(FILE, "to"), relOf(NOTE, "to")];
    expect(ids(threeBesideFor(CHAT, list))).toEqual(["c1", "src/ring.rs", "n1"]);
    expect(openThreeBeside(CHAT, list)).toBe(true);
    expect(shownCols()).toEqual(["a", "e", "nn"]);
    await settle();
    expect(calls()).toEqual(["c1:activate@a", "src/ring.rs:activate@e", "n1:activate@nn"]);
    expect(focusedId.value).toBe("a");
  });
});

describe("a tab whose Browser view is in another window", () => {
  it("is never one of the three; its line says so and brings that window forward, and the three's tooltip says why", async () => {
    saveAsRoom({ name: "Research" });
    draw();
    press(must(rowOf("c1", A).querySelector(".sb-r")), "k");
    const btn = must(three());
    // The three are the chat, the file and the note: the nearer tab is left out, and the tooltip says why.
    expect(btn.getAttribute("aria-label")).toBe("Open 3 side by side from this thread: Ring buffers chat, ring.rs and Queue notes");
    expect(btn.title).toBe("Open 3 side by side from this thread: Ring buffers chat, ring.rs and Queue notes. Ring buffers is in another window, so it is not one of the three");
    const line = lineOf("Ring buffers");
    expect(line.querySelector(".rm-kin-item .sb-meta")?.textContent).toContain("in another window");
    expect(line.querySelector(".rm-kin-item")?.getAttribute("aria-label")).toContain("in another window");
    // No Open beside for it beside the chat (a tab goes in the Browser pane that holds it, which is not here).
    expect(line.querySelector(".rm-kin-beside:not(.rm-kin-window)")).toBeNull();
    const win = must(line.querySelector<HTMLButtonElement>(".rm-kin-window"));
    expect(win.title).toBe("Show Ring buffers in another window");
    expect(win.getAttribute("aria-label")).toBe("Show Ring buffers in another window");
    const before = layout.value;
    act(() => win.click());
    expect(focusWindow).toHaveBeenCalledWith("w2");
    await settle();
    expect(politeText.value).toBe("Showing Ring buffers in another window.");
    // Nothing moved here: no layout change, no toast, nothing asked of any app.
    expect(layout.value).toBe(before);
    expect(toasts.value).toHaveLength(0);
    expect(calls()).toEqual([]);
    // The file and the note on the same thread keep their own lines, with no window button.
    expect(lineOf("ring.rs").querySelector(".rm-kin-window")).toBeNull();
  });

  it("names the window only when one other window shows a Browser view, and shows a hidden main window again", async () => {
    expect(tabAwayOf(TAB)?.window?.windowId).toBe("w2");
    // Two other windows show a Browser view: in another window, but which one is not known, so nothing is brought forward.
    peerWindows.value = [peer("w2", [B]), peer("w3", [N, B])];
    expect(tabAwayOf(TAB)).toMatchObject({ window: null });
    expect(showTabWindow(TAB)).toBe(false);
    expect(focusWindow).not.toHaveBeenCalled();
    await settle();
    expect(politeText.value).toBe("Ring buffers is in another window. Switch to it from your window list.");
    // The main window, hidden, holds it: shown again.
    peerWindows.value = [peer("main", [B], { main: true, hidden: true }), peer("w3", [N])];
    expect(showTabWindow(TAB)).toBe(true);
    expect(showMainWindow).toHaveBeenCalledTimes(1);
    expect(focusWindow).not.toHaveBeenCalled();
  });

  it("is not said for a tab held here, naming no view, private, or with no other window showing a Browser view", () => {
    expect(tabAwayOf({ ...TAB, ownerInstance: "b" })).toBeNull();
    expect(tabAwayOf({ ...TAB, ownerInstance: undefined })).toBeNull();
    expect(tabAwayOf({ ...TAB, private: true })).toBeNull();
    expect(tabAwayOf({ ...TAB, redacted: true })).toBeNull();
    expect(tabAwayOf(FILE)).toBeNull();
    peerWindows.value = [peer("w2", [N])];
    expect(tabAwayOf(TAB)).toBeNull();
    // Then nothing changes from before: no word on the line or the tooltip, and Open beside as it was.
    expect(threeAway(CHAT, CHAT_THREAD())).toEqual([]);
    expect(canOpenBeside(CHAT, relOf(TAB, "to", "found"))).toBe(true);
    peerWindows.value = [];
    expect(tabAwayOf(TAB)).toBeNull();
  });

  it("leaves Open beside off for it beside another app's row, so the palette's two skip it", () => {
    expect(canOpenBeside(CHAT, relOf(TAB, "to", "found"))).toBe(false);
    expect(canOpenBeside(TAB, relOf(CHAT, "from", "found"))).toBe(false);
    // Round one hundred and sixty-five: nor beside another tab (rooms.kinBesideTabsAway.ui.test.ts).
    const HERE: SbEntry = { ...TAB, id: "t2", title: "Durable queues", ownerInstance: "b" };
    expect(canOpenBeside(HERE, relOf(TAB, "from", "opened"))).toBe(false);
    // Only the tab and the note: no three, and the palette offers the note beside the chat, not the tab.
    winW.value = 1200; // room for two panes only
    const plan = kinBesidePlan(CHAT, [relOf(TAB, "to", "found"), relOf(NOTE, "to")]);
    expect(plan?.kind).toBe("two");
    expect(ids(plan?.rows ?? null)).toEqual(["c1", "n1"]);
  });

  it("is named on the palette's second line, and says nothing with the lab off", () => {
    const plan = kinBesidePlan(CHAT, CHAT_THREAD());
    expect(plan?.kind).toBe("three");
    expect(ids(plan?.rows ?? null)).toEqual(["c1", "src/ring.rs", "n1"]);
    expect(kinBesideSub(plan)).toBe("Ring buffers chat, ring.rs and Queue notes, each in a pane of its own, with Undo. Ring buffers is in another window, so it is not one of the three");
    // Two tabs in other windows: both named.
    expect(awayWords([{ title: "Durable queues" }, { title: "Ring buffers" }])).toBe("Durable queues and Ring buffers are not in this window, so they are not among the three");
    expect(awayWords([])).toBe("");
    labKin.value = false;
    expect(threeAway(CHAT, CHAT_THREAD())).toEqual([]);
    expect(showTabWindow(TAB)).toBe(false);
    expect(focusWindow).not.toHaveBeenCalled();
  });
});
