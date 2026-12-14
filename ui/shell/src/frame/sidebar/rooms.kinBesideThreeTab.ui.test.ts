// @vitest-environment happy-dom
// Kin, a Browser tab as one of three (LABS-BUILT round one hundred and eight): "Open 3 side by side" in a pulled thread's head
// may now put one open Browser tab among the three (a chat, the tab its run found and the note it made), in the Browser pane
// that holds the tab, beside a pane of each other app. Never two tabs, never a tab no Browser pane in this window holds, never
// a private or redacted tab, never with the Browser turned off or the lab off. The palette's "Open 3 side by side from this
// thread" (round one hundred and five) offers the same three.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { columnSlots, type ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { clearPlacePanes } from "../../state/gravityPlacePane";
import { labKin, resetLabsForTest } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import { __resetRoomsForTests, saveAsRoom } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, sidebarSheet, toasts, winW } from "../../state/store";
import { frameById } from "../bridge";
import { sidebarCommand } from "./commands";
import { kinBesidePlan, openThreeBeside, threeBesideFor } from "./kinBeside";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const A = "dev.mini.agent";
const v = (id: string, appId = id, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// An Agent run in "Ring buffers chat" found the page "Ring buffers" (a tab in Browser view "b") and made "Queue notes".
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", state: { active: true }, lastActiveAt: 2 };
const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 5 };
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", from: [{ rel: "made", id: "c1", appId: A }], lastActiveAt: 3 };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
// The chat and an Editor on screen; the Browser and Notes open as hidden columns.
const START = { mode: 2 as const, items: [v("a", A), v("e", "editor"), v("b", B), v("nn", N)] };

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent")];
  sidebarEntries.value = [CHAT, TAB, NOTE];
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
afterEach(() => { act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); clearPlacePanes(); });
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const rowOf = (id: string, appId: string) => must(root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`));
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const shownCols = () => columnSlots(layout.value, layout.value.mode).map((i) => i?.id ?? "");
const three = () => root.querySelector<HTMLButtonElement>(".rm-kin-three");
const lastToast = () => must(toasts.value.at(-1));
/** Each ask as row id, command and the one pane it was sent to. */
const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c, , into]) => `${e.id}:${c}@${into ?? "-"}`);
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const relOf = (entry: SbEntry, dir: "from" | "to", rel: KinRelative["rel"] = "made", o: Partial<KinRelative> = {}): KinRelative =>
  ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null, depth: 1, ...o });
/** The chat's thread: the tab its run found and the note it made. */
const CHAT_THREAD = () => [relOf(TAB, "to", "found"), relOf(NOTE, "to")];
const ids = (rows: SbEntry[] | null) => rows?.map((e) => e.id) ?? null;

describe("Open 3 side by side with a Browser tab", () => {
  it("puts a chat, the tab its run found and the note it made in three panes, the tab in its own Browser pane, with Undo", async () => {
    saveAsRoom({ name: "Research" });
    const saved = layout.value;
    draw();
    press(must(rowOf("c1", A).querySelector(".sb-r")), "k");
    const btn = must(three());
    expect(btn.textContent).toBe("Open 3 side by side");
    // The thread's order: the chat, then what came from it, newest first (the tab, then the note).
    expect(btn.getAttribute("aria-label")).toBe("Open 3 side by side from this thread: Ring buffers chat, Ring buffers and Queue notes");
    act(() => btn.click());
    // The tab in the Browser pane that holds it; nothing new was opened and nothing closed.
    expect(shownCols()).toEqual(["a", "b", "nn"]);
    expect(layout.value.items.map((i) => i.id).sort()).toEqual(["a", "b", "e", "nn"]);
    await settle();
    expect(calls()).toEqual(["c1:activate@a", "t1:activate@b", "n1:activate@nn"]);
    expect(focusedId.value).toBe("a"); // focus stays with the chat whose thread is shown
    expect(politeText.value).toBe("Ring buffers chat, Ring buffers and Queue notes side by side.");
    expect(lastToast()).toMatchObject({ text: "Ring buffers chat, Ring buffers and Queue notes side by side.", action: "Undo", ttl: 10_000 });
    expect(three()?.isConnected).toBe(true);
    act(() => must(lastToast().onAction)());
    expect(layout.value).toEqual(saved);
    expect(shownCols()).toEqual(["a", "e"]);
  });

  it("from the tab's own thread: the chat that found it, the tab and the note that cites it, focus on the tab's pane", async () => {
    const cites: SbEntry = { ...NOTE, id: "n2", title: "Ring buffer notes", from: [{ rel: "cites", id: "t1", appId: B }] };
    sidebarEntries.value = [CHAT, TAB, cites];
    focusedId.value = "b";
    const list = [relOf(CHAT, "from", "found"), relOf(cites, "to", "cites")];
    expect(ids(threeBesideFor(TAB, list))).toEqual(["c1", "t1", "n2"]);
    expect(openThreeBeside(TAB, list)).toBe(true);
    expect(shownCols()).toEqual(["a", "b", "nn"]);
    await settle();
    expect(calls()).toEqual(["c1:activate@a", "t1:activate@b", "n2:activate@nn"]);
    expect(focusedId.value).toBe("b");
  });

  it("takes the nearest of two tabs found beside a note, and both tabs when the rest are tabs", () => {
    const TAB2: SbEntry = { ...TAB, id: "t2", title: "Durable queues", lastActiveAt: 6 };
    sidebarEntries.value = [CHAT, TAB, TAB2, NOTE];
    const list = [relOf(TAB2, "to", "found"), relOf(TAB, "to", "found"), relOf(NOTE, "to", "made", { depth: 2 })];
    expect(ids(threeBesideFor(CHAT, list))).toEqual(["c1", "t2", "n1"]);
    // Since round one hundred and eleven two tabs may be among the three (rooms.kinBesideThreeTwoTabs.ui.test.ts).
    expect(ids(threeBesideFor(CHAT, [relOf(TAB2, "to", "found"), relOf(TAB, "to", "found")]))).toEqual(["c1", "t2", "t1"]);
  });

  it("when the three panes are already on screen in that order, only brings the rows forward", async () => {
    layout.value = { mode: 3, items: [v("a", A), v("b", B), v("nn", N)] };
    const before = layout.value;
    expect(openThreeBeside(CHAT, CHAT_THREAD())).toBe(false);
    expect(layout.value).toBe(before);
    expect(toasts.value).toHaveLength(0);
    await settle();
    expect(calls()).toEqual(["c1:activate@a", "t1:activate@b", "n1:activate@nn"]);
  });

  it("is not offered for a tab no Browser pane here holds, a private or redacted tab, the Browser turned off, too narrow or the lab off", () => {
    expect(ids(threeBesideFor(CHAT, CHAT_THREAD()))).toEqual(["c1", "t1", "n1"]);
    // A tab whose Browser view is in another window, or that names none: a new Browser view would not hold it.
    expect(threeBesideFor(CHAT, [relOf({ ...TAB, ownerInstance: "b9" }, "to", "found"), relOf(NOTE, "to")])).toBeNull();
    expect(threeBesideFor(CHAT, [relOf({ ...TAB, ownerInstance: undefined }, "to", "found"), relOf(NOTE, "to")])).toBeNull();
    // A Browser whose only view cannot be a column (it lives in the sidebar panel): not offered.
    apps.value = [{ ...(app(B, "Browser") as object), manifest: { name: "Browser", capabilities: [], views: [{ id: "main", title: "Browser", slots: ["sidebar-panel"] }] } } as never, app(N, "Notes"), app(A, "Agent")];
    layout.value = { mode: 2, items: [v("a", A), v("nn", N), v("b", B, "sidebar-panel")] };
    expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
    apps.value = [app(B, "Browser"), app(N, "Notes"), app(A, "Agent")];
    layout.value = START;
    expect(threeBesideFor(CHAT, [relOf(TAB, "to", "found", { private: true }), relOf(NOTE, "to")])).toBeNull();
    expect(threeBesideFor(CHAT, [relOf({ ...TAB, private: true }, "to", "found"), relOf(NOTE, "to")])).toBeNull();
    expect(threeBesideFor(CHAT, [relOf({ ...TAB, redacted: true }, "to", "found"), relOf(NOTE, "to")])).toBeNull();
    expect(threeBesideFor({ ...TAB, private: true }, [relOf(CHAT, "from", "found"), relOf(NOTE, "to", "cites")])).toBeNull();
    // A row of another app that only calls itself a tab is not the Browser's.
    expect(threeBesideFor(CHAT, [relOf({ ...TAB, appId: N, ownerInstance: "nn" }, "to", "found"), relOf(NOTE, "to")])).toBeNull();
    apps.value = [app(B, "Browser", false), app(N, "Notes"), app(A, "Agent")];
    expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
    apps.value = [app(B, "Browser"), app(N, "Notes"), app(A, "Agent")];
    winW.value = 1200; // room for two panes only
    expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
    winW.value = 1400;
    labKin.value = false;
    expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
    expect(openThreeBeside(CHAT, CHAT_THREAD())).toBe(false);
    expect(layout.value).toBe(START);
    expect(toasts.value).toHaveLength(0);
  });

  it("is what the palette's side by side offers for the chat in front", () => {
    const plan = kinBesidePlan(CHAT, CHAT_THREAD());
    expect(plan?.kind).toBe("three");
    expect(ids(plan?.rows ?? null)).toEqual(["c1", "t1", "n1"]);
  });
});
