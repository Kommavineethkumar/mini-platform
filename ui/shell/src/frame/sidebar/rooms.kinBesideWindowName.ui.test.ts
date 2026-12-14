// @vitest-environment happy-dom
// Kin round one hundred and forty-seven: round one hundred and fourteen's gap. A tab whose Browser view is in another window
// said only "in another window" when two or more other windows showed a Browser view, and its line had no button. Now browser
// windows tell each other their views' item ids on the window bus, so the window whose views name the tab's view is the one
// that holds it: the line, the button, the "Open 3 side by side" tooltip and the palette's second line name it by its title,
// as the window switcher shows it, and the press brings that one forward. When no window names the view (the desktop's
// windows push, an older window), or the title would not say which, the words are as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { clearPlacePanes } from "../../state/gravityPlacePane";
import { labKin, resetLabsForTest } from "../../state/labs";
import { showMainWindow } from "../../state/popWindows";
import type { KinRelative } from "../../state/rooms";
import { __resetRoomsForTests, saveAsRoom } from "../../state/roomsStore";
import { createBrowserBus, createDesktopBus, type ChannelLike, type RuntimePeer, type Timers } from "../../state/runtimeBus";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, peerWindows, selfWindowTitle, sidebarSheet, toasts, winW } from "../../state/store";
import { frameById } from "../bridge";
import { kinBesideSub } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { awayWindowName, awayWords, canOpenBeside, kinBesidePlan, showTabWindow, tabAwayOf, threeAway } from "./kinBeside";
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
const START = { mode: 2 as const, items: [v("a", A), v("b", B), v("e", E), v("nn", N)] };
/** A window and the views it says it shows: `[appId, item id]`, or an app alone for a view whose id it does not tell. */
const peer = (windowId: string, title: string, views: (string | [string, string])[], o: Partial<RuntimePeer> = {}): RuntimePeer =>
  ({ windowId, title, views: views.map((x) => (typeof x === "string" ? { appId: x, viewId: "main" } : { appId: x[0], viewId: "main", id: x[1] })), focusedAt: 0, ...o });
/** Two other windows show a Browser view; "Queues" holds the tab's view "b9". */
const TWO = () => [peer("w2", "Reading", [[B, "b4"], [N, "n7"]]), peer("w3", "Queues", [[N, "n8"], [B, "b9"]])];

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
  peerWindows.value = TWO();
  selfWindowTitle.value = "";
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
afterEach(() => { act(() => render(null, root)); root.remove(); peerWindows.value = []; selfWindowTitle.value = ""; resetLabsForTest(); __resetRoomsForTests(""); clearPlacePanes(); });
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const rowOf = (id: string, appId: string) => must(root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`));
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const three = () => root.querySelector<HTMLButtonElement>(".rm-kin-three");
const lineOf = (title: string) => must([...root.querySelectorAll<HTMLElement>(".rm-kin-list li")].find((li) => li.querySelector(".rm-kin-item .t")?.textContent === title));
const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c, , into]) => `${e.id}:${c}@${into ?? "-"}`);
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const relOf = (entry: SbEntry, dir: "from" | "to", rel: KinRelative["rel"] = "made", o: Partial<KinRelative> = {}): KinRelative =>
  ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null, depth: 1, ...o });
const CHAT_THREAD = () => [relOf(TAB, "to", "found"), relOf(FILE, "to"), relOf(NOTE, "to")];

describe("naming the window when two or more show a Browser view", () => {
  it("names it on the line, the button and the tooltip, and the press brings that one forward", async () => {
    saveAsRoom({ name: "Research" });
    draw();
    press(must(rowOf("c1", A).querySelector(".sb-r")), "k");
    const btn = must(three());
    expect(btn.getAttribute("aria-label")).toBe("Open 3 side by side from this thread: Ring buffers chat, ring.rs and Queue notes");
    expect(btn.title).toBe("Open 3 side by side from this thread: Ring buffers chat, ring.rs and Queue notes. Ring buffers is in the window Queues, so it is not one of the three");
    const line = lineOf("Ring buffers");
    expect(line.querySelector(".rm-kin-item .sb-meta")?.textContent).toContain("in the window Queues");
    expect(line.querySelector(".rm-kin-item")?.getAttribute("aria-label")).toContain("in the window Queues");
    // Never an id.
    expect(line.textContent).not.toContain("w3");
    const win = must(line.querySelector<HTMLButtonElement>(".rm-kin-window"));
    expect(win.title).toBe("Show Ring buffers in the window Queues");
    expect(win.getAttribute("aria-label")).toBe("Show Ring buffers in the window Queues");
    expect(win.title + (win.getAttribute("aria-label") ?? "")).not.toContain("w3");
    const before = layout.value;
    act(() => win.click());
    expect(focusWindow).toHaveBeenCalledTimes(1);
    expect(focusWindow).toHaveBeenCalledWith("w3");
    await settle();
    expect(politeText.value).toBe("Showing Ring buffers in the window Queues.");
    // Nothing moved here: no layout change, no toast, nothing asked of any app.
    expect(layout.value).toBe(before);
    expect(toasts.value).toHaveLength(0);
    expect(calls()).toEqual([]);
  });

  it("finds the window by its views wherever it is in the list, and a hidden main window is shown again", () => {
    expect(tabAwayOf(TAB)).toMatchObject({ window: { windowId: "w3" }, name: "Queues" });
    peerWindows.value = [peer("w3", "Queues", [[B, "b9"]]), peer("w2", "Reading", [[B, "b4"]])];
    expect(tabAwayOf(TAB)).toMatchObject({ window: { windowId: "w3" }, name: "Queues" });
    peerWindows.value = [peer("main", "Main", [[B, "b9"]], { main: true, hidden: true }), peer("w2", "Reading", [[B, "b4"]])];
    expect(tabAwayOf(TAB)?.name).toBe("Main");
    expect(showTabWindow(TAB)).toBe(true);
    expect(showMainWindow).toHaveBeenCalledTimes(1);
    expect(focusWindow).not.toHaveBeenCalled();
  });

  it("names it on the palette's second line", () => {
    const plan = kinBesidePlan(CHAT, CHAT_THREAD());
    expect(plan?.kind).toBe("three");
    expect(kinBesideSub(plan)).toBe("Ring buffers chat, ring.rs and Queue notes, each in a pane of its own, with Undo. Ring buffers is in the window Queues, so it is not one of the three");
    expect(awayWords([TAB], awayWindowName)).toBe("Ring buffers is in the window Queues, so it is not one of the three");
    // Two tabs in other windows: as before.
    expect(awayWords([{ title: "Durable queues" }, { title: "Ring buffers" }], () => "Queues")).toBe("Durable queues and Ring buffers are not in this window, so they are not among the three");
  });

  it("keeps today's words when no window names the view: no button, and the press only says where to look", async () => {
    // Windows that do not tell their views' ids (the desktop's windows push, an older window).
    peerWindows.value = [peer("w2", "Reading", [B]), peer("w3", "Queues", [N, B])];
    expect(tabAwayOf(TAB)).toMatchObject({ window: null, name: null });
    expect(awayWindowName(TAB)).toBeNull();
    expect(showTabWindow(TAB)).toBe(false);
    expect(focusWindow).not.toHaveBeenCalled();
    await settle();
    expect(politeText.value).toBe("Ring buffers is in another window. Switch to it from your window list.");
    // Views told, but none is the tab's.
    peerWindows.value = [peer("w2", "Reading", [[B, "b4"]]), peer("w3", "Queues", [[B, "b5"]])];
    expect(tabAwayOf(TAB)).toMatchObject({ window: null, name: null });
    saveAsRoom({ name: "Research" });
    draw();
    press(must(rowOf("c1", A).querySelector(".sb-r")), "k");
    const line = lineOf("Ring buffers");
    expect(line.querySelector(".rm-kin-item .sb-meta")?.textContent).toContain("in another window");
    expect(line.querySelector(".rm-kin-window")).toBeNull();
    expect(must(three()).title).toContain("Ring buffers is in another window, so it is not one of the three");
  });

  it("does not name a window whose title another window shares, but still brings the right one forward", async () => {
    peerWindows.value = [peer("w2", "Browser", [[B, "b4"]]), peer("w3", "Browser", [[B, "b9"]])];
    expect(tabAwayOf(TAB)).toMatchObject({ window: { windowId: "w3" }, name: null });
    expect(showTabWindow(TAB)).toBe(true);
    expect(focusWindow).toHaveBeenCalledWith("w3");
    await settle();
    expect(politeText.value).toBe("Showing Ring buffers in another window.");
    // A window with no title is not named either.
    peerWindows.value = [peer("w2", "Reading", [[B, "b4"]]), peer("w3", " ", [[B, "b9"]])];
    expect(tabAwayOf(TAB)).toMatchObject({ window: { windowId: "w3" }, name: null });
  });

  it("with one other window showing a Browser view, says what it said before", () => {
    peerWindows.value = [peer("w3", "Queues", [[B, "b9"]]), peer("w2", "Reading", [N])];
    expect(tabAwayOf(TAB)).toMatchObject({ window: { windowId: "w3" }, name: null });
    // A tab held here, private or naming no view is still not in another window.
    peerWindows.value = TWO();
    expect(tabAwayOf({ ...TAB, ownerInstance: "b" })).toBeNull();
    expect(tabAwayOf({ ...TAB, private: true })).toBeNull();
    expect(tabAwayOf({ ...TAB, ownerInstance: undefined })).toBeNull();
    expect(canOpenBeside(CHAT, relOf(TAB, "to", "found"))).toBe(false);
  });

  it("changes nothing with the lab off", () => {
    labKin.value = false;
    expect(threeAway(CHAT, CHAT_THREAD())).toEqual([]);
    expect(showTabWindow(TAB)).toBe(false);
    expect(focusWindow).not.toHaveBeenCalled();
  });
});

// Kin round one hundred and fifty: round one hundred and forty-seven's gap. A window whose title was this window's own was still
// named, so "in the window Queues" was said in a window that is itself called Queues. Now this window's own title counts as
// one more window with that title: the words stay "another window", and the button still brings the right one forward.
describe("a window that shares this window's title", () => {
  it("is not named, but the press still brings it forward", async () => {
    selfWindowTitle.value = "Queues";
    expect(tabAwayOf(TAB)).toMatchObject({ window: { windowId: "w3" }, name: null });
    expect(awayWindowName(TAB)).toBeNull();
    expect(awayWords([TAB], awayWindowName)).toBe("Ring buffers is in another window, so it is not one of the three");
    expect(kinBesideSub(kinBesidePlan(CHAT, CHAT_THREAD()))).toBe("Ring buffers chat, ring.rs and Queue notes, each in a pane of its own, with Undo. Ring buffers is in another window, so it is not one of the three");
    saveAsRoom({ name: "Research" });
    draw();
    press(must(rowOf("c1", A).querySelector(".sb-r")), "k");
    expect(must(three()).title).toBe("Open 3 side by side from this thread: Ring buffers chat, ring.rs and Queue notes. Ring buffers is in another window, so it is not one of the three");
    const line = lineOf("Ring buffers");
    expect(line.querySelector(".rm-kin-item .sb-meta")?.textContent).toContain("in another window");
    expect(line.textContent).not.toContain("Queues");
    const win = must(line.querySelector<HTMLButtonElement>(".rm-kin-window"));
    expect(win.title + (win.getAttribute("aria-label") ?? "")).not.toContain("Queues");
    const before = layout.value;
    act(() => win.click());
    expect(focusWindow).toHaveBeenCalledTimes(1);
    expect(focusWindow).toHaveBeenCalledWith("w3");
    await settle();
    expect(politeText.value).toBe("Showing Ring buffers in another window.");
    expect(layout.value).toBe(before);
    expect(calls()).toEqual([]);
  });

  it("is compared as other windows' titles are: around spaces, and a hidden main window is still shown again", () => {
    selfWindowTitle.value = " Queues ";
    expect(tabAwayOf(TAB)).toMatchObject({ window: { windowId: "w3" }, name: null });
    peerWindows.value = [peer("w2", "Reading", [[B, "b4"]]), peer("w3", "Queues  ", [[B, "b9"]])];
    selfWindowTitle.value = "Queues";
    expect(tabAwayOf(TAB)).toMatchObject({ window: { windowId: "w3" }, name: null });
    // A runtime window whose own title is Main does not name the main window, which still comes back when hidden.
    peerWindows.value = [peer("main", "Main", [[B, "b9"]], { main: true, hidden: true }), peer("w2", "Reading", [[B, "b4"]])];
    selfWindowTitle.value = "Main";
    expect(tabAwayOf(TAB)).toMatchObject({ window: { windowId: "main" }, name: null });
    expect(showTabWindow(TAB)).toBe(true);
    expect(showMainWindow).toHaveBeenCalledTimes(1);
  });

  it("still names a window whose title differs from this window's, matching only the whole title", () => {
    selfWindowTitle.value = "Reading";
    expect(tabAwayOf(TAB)?.name).toBe("Queues");
    selfWindowTitle.value = "Queues 2";
    expect(tabAwayOf(TAB)?.name).toBe("Queues");
    // Before this window has joined the bus its title is not known, and the words are as in round one hundred and forty-seven.
    selfWindowTitle.value = "";
    expect(tabAwayOf(TAB)?.name).toBe("Queues");
  });
});

describe("the window bus tells views' item ids between browser windows only", () => {
  const timers: Timers = { set: () => 0, clear: () => {}, every: () => 0, stop: () => {} };
  const pair = () => {
    const sent: unknown[] = [];
    let onmessage: ChannelLike["onmessage"] = null;
    const channel: ChannelLike = { postMessage: (d) => { sent.push(d); }, close: () => {}, get onmessage() { return onmessage; }, set onmessage(f) { onmessage = f; } };
    return { sent, channel, deliver: (d: unknown) => onmessage?.({ data: d }) };
  };

  it("keeps a peer's view id from a browser window, and drops one that is not a short string", () => {
    const c = pair();
    const bus = createBrowserBus({ self: "browser:me", channel: c.channel, timers });
    c.deliver({ t: "state", from: "browser:you", info: { title: "Queues", views: [{ appId: B, viewId: "main", id: "b9" }, { appId: N, viewId: "main", id: 7 }, { appId: E, viewId: "main", id: "x".repeat(129) }] } });
    expect(bus.peers.value[0]?.views).toEqual([{ appId: B, viewId: "main", id: "b9" }, { appId: N, viewId: "main" }, { appId: E, viewId: "main" }]);
    bus.publish({ title: "Reading", views: [{ appId: B, viewId: "main", id: "b4" }] });
    expect(c.sent.some((m) => JSON.stringify(m).includes('"id":"b4"'))).toBe(true);
    bus.close();
  });

  it("sends the desktop's runtime.views with appId and viewId only, as before", () => {
    const told: Record<string, unknown>[] = [];
    const bus = createDesktopBus({ self: "win_2", post: (m) => { told.push(m); }, timers });
    bus.publish({ title: "Queues", views: [{ appId: B, viewId: "main", id: "b9" }] });
    expect(told).toEqual([{ type: "runtime.views", views: [{ appId: B, viewId: "main" }] }]);
    bus.close();
  });
});
