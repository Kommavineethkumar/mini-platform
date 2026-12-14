// @vitest-environment happy-dom
// Kin, a press from a chat or a note with three tabs (LABS-BUILT round one hundred and fifty-three). "Open 3 side by side" from
// a chat or a note whose thread has three tabs of one Browser view still takes the row and two of the tabs: a window shows three
// panes at most and the row whose thread is shown is always one of the three, so taking the third tab would push the chat or
// note itself off the screen. The press is round one hundred and thirty-eight's, unchanged; the button's tooltip and the
// palette's second line now name the tab that stays in its Browser pane and say why. Lab off: nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { clearPlacePanes } from "../../state/gravityPlacePane";
import { emptyHistory } from "../../state/layoutHistory";
import { labKin, resetLabsForTest } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import { __resetRoomsForTests, saveAsRoom } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, layoutHistory, sidebarSheet, toasts, winW } from "../../state/store";
import { frameById } from "../bridge";
import { kinBesideSub } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { kinBesidePlan, openThreeBeside, stayWords, tabsMoveFor, threeBesideFor, threeStay } from "./kinBeside";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
vi.mock("../focusReturn", () => ({ focusFrontView: vi.fn() }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
const B = "dev.mini.browser";
const A = "dev.mini.agent";
const N = "dev.mini.notes";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// An Agent run in "Ring buffers chat" found three pages, all tabs of Browser view "b".
const found = [{ rel: "found" as const, id: "c1", appId: A }];
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", lastActiveAt: 1 };
const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b", order: 0, from: found, lastActiveAt: 5 };
const TAB2: SbEntry = { appId: B, id: "t2", kind: "tab", title: "Durable queues", ownerInstance: "b", order: 1, from: found, lastActiveAt: 4 };
const TAB3: SbEntry = { appId: B, id: "t3", kind: "tab", title: "Queue intro", ownerInstance: "b", order: 2, from: found, lastActiveAt: 3 };
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", lastActiveAt: 2 };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const relOf = (entry: SbEntry, dir: "from" | "to", rel: KinRelative["rel"] = "found", o: Partial<KinRelative> = {}): KinRelative =>
  ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null, depth: 1, ...o });
/** The chat's thread: the three tabs its run found, nearest first. */
const THREAD = () => [relOf(TAB, "to"), relOf(TAB2, "to"), relOf(TAB3, "to")];
const START = { mode: 2 as const, items: [v("a", A), v("e", "editor"), v("b", B), v("nn", N)] };
const WHY = "since a window shows three panes at most and Ring buffers chat keeps one of them";

let root: HTMLElement;
let sent: { args?: Record<string, unknown> }[] = [];
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor"), app(A, "Agent"), app(N, "Notes")];
  sidebarEntries.value = [CHAT, TAB, TAB2, TAB3, NOTE];
  folded.value = new Set();
  layout.value = START;
  layoutHistory.value = emptyHistory;
  focusedId.value = "a";
  toasts.value = [];
  sidebarSheet.value = false;
  politeText.value = "";
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  __resetRoomsForTests("");
  clearPlacePanes();
  vi.mocked(sidebarCommand).mockClear();
  sent = [];
  vi.mocked(frameById).mockImplementation(((id: string) => (id === "b" ? { ready: true, win: { postMessage: (m: never) => sent.push(m) } } : {})) as never);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  vi.restoreAllMocks();
  resetLabsForTest();
  __resetRoomsForTests("");
  clearPlacePanes();
  layoutHistory.value = emptyHistory;
});
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const rowOf = (id: string, appId: string) => must(root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`));
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const ids = (rows: readonly SbEntry[] | null) => rows?.map((e) => e.id) ?? null;
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

describe("Open 3 side by side from a chat with three tabs of one Browser view", () => {
  it("still takes the chat and two tabs, and names the tab that stays and why", () => {
    const rows = must(threeBesideFor(CHAT, THREAD()));
    expect(ids(rows)).toEqual(["c1", "t1", "t2"]);
    expect(ids(tabsMoveFor(rows))).toEqual(["t1"]);
    expect(ids(threeStay(CHAT, THREAD()))).toEqual(["t3"]);
    expect(stayWords(threeStay(CHAT, THREAD()), CHAT)).toBe(`Queue intro stays in its Browser pane, ${WHY}`);
  });

  it("the thread's button tooltip says it after the tab that moves; its spoken name is unchanged", () => {
    saveAsRoom({ name: "Research" });
    draw();
    press(must(rowOf("c1", A).querySelector(".sb-r")), "k");
    const btn = must(root.querySelector<HTMLButtonElement>(".rm-kin-three"));
    expect(btn.textContent).toBe("Open 3 side by side");
    const names = must(btn.getAttribute("aria-label")).replace(/^Open 3 side by side from this thread: /, "");
    const shown = names.replace(" and ", ", ").split(", ");
    expect(shown[0]).toBe("Ring buffers chat");
    expect(shown.slice(1).sort()).toEqual(["Durable queues", "Ring buffers"]);
    const [, left] = shown;
    expect(btn.title).toBe(`Open 3 side by side from this thread: ${names}. ${left} moves to a new Browser pane. Queue intro stays in its Browser pane, ${WHY}`);
  });

  it("the palette's plan and second line say the same", () => {
    const plan = must(kinBesidePlan(CHAT, THREAD()));
    expect(plan.kind).toBe("three");
    expect(plan.kind === "three" ? ids(plan.stay ?? null) : null).toEqual(["t3"]);
    expect(kinBesideSub(plan)).toBe(`Ring buffers chat, Ring buffers and Durable queues, each in a pane of its own, with Undo. Queue intro stays in its Browser pane, ${WHY}`);
  });

  it("the press is as before: one tab moves, the tab that stays is never asked for or moved", async () => {
    expect(openThreeBeside(CHAT, THREAD())).toBe(true);
    const fresh = layout.value.items.filter((i) => !START.items.some((s) => s.id === i.id));
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({ appId: B, params: { tabId: "t1", adoptFrom: "b", moveTab: true } });
    await settle();
    const asked = vi.mocked(sidebarCommand).mock.calls.map(([e]) => e.id);
    expect(asked).not.toContain("t3");
    expect(sent.some((m) => m.args?.params && (m.args.params as { tabId?: string }).tabId === "t3")).toBe(false);
    expect(sidebarEntries.value.find((e) => e.id === "t3")?.ownerInstance).toBe("b");
    expect(must(toasts.value.at(-1)).text).toBe("Ring buffers chat, Ring buffers and Durable queues side by side. Ring buffers moved to a new Browser pane.");
  });

  it("from a note with three tabs it cites, the note keeps a pane and the words name it", () => {
    const list = [relOf(TAB, "from", "cites"), relOf(TAB2, "from", "cites"), relOf(TAB3, "from", "cites")];
    const rows = must(threeBesideFor(NOTE, list));
    expect(rows.filter((e) => e.kind === "tab")).toHaveLength(2);
    const stay = threeStay(NOTE, list);
    expect(stay).toHaveLength(1);
    expect(rows).not.toContain(stay[0]);
    expect(stayWords(stay, NOTE)).toBe(`${must(stay[0]).title} stays in its Browser pane, since a window shows three panes at most and Queue notes keeps one of them`);
  });

  it("two tabs that stay are named together", () => {
    const TAB4: SbEntry = { ...TAB3, id: "t4", title: "Backpressure", order: 3 };
    sidebarEntries.value = [...sidebarEntries.value, TAB4];
    const list = [...THREAD(), relOf(TAB4, "to")];
    expect(ids(threeStay(CHAT, list))).toEqual(["t3", "t4"]);
    expect(stayWords(threeStay(CHAT, list), CHAT)).toBe(`Queue intro and Backpressure stay in their Browser panes, ${WHY}`);
  });

  it("names nothing when the three are not the row and two tabs, or the third tab is private or in no pane here", () => {
    // From a tab's thread: all three are tabs, none stays.
    expect(threeStay(TAB, [relOf(CHAT, "from"), relOf(TAB2, "to", "opened"), relOf(TAB3, "to", "opened")])).toEqual([]);
    // A chat with a note: the note takes the third pane, so a tab is left out for nearness, not for the row.
    expect(threeStay(CHAT, [...THREAD(), relOf(NOTE, "to", "cites")])).toEqual([]);
    // A private third tab, or one no Browser pane here holds, is never named.
    expect(threeStay(CHAT, [relOf(TAB, "to"), relOf(TAB2, "to"), relOf(TAB3, "to", "found", { private: true })])).toEqual([]);
    const away = { ...TAB3, ownerInstance: "elsewhere" };
    expect(threeStay(CHAT, [relOf(TAB, "to"), relOf(TAB2, "to"), relOf(away, "to")])).toEqual([]);
    // Only two tabs: nothing stays.
    expect(threeStay(CHAT, [relOf(TAB, "to"), relOf(TAB2, "to")])).toEqual([]);
    expect(stayWords([], CHAT)).toBe("");
  });

  it("with the lab off, nothing is offered or named", () => {
    labKin.value = false;
    expect(threeBesideFor(CHAT, THREAD())).toBeNull();
    expect(threeStay(CHAT, THREAD())).toEqual([]);
    expect(kinBesidePlan(CHAT, THREAD())).toBeNull();
    expect(openThreeBeside(CHAT, THREAD())).toBe(false);
    expect(layout.value).toBe(START);
    expect(toasts.value).toHaveLength(0);
  });
});
