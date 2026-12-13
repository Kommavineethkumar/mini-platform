// @vitest-environment happy-dom
// Kin, three tabs among the three (LABS-BUILT round one hundred and thirty-eight): "Open 3 side by side" may now put three open
// Browser tabs side by side. When one Browser pane holds all three, the two further left each move to a new Browser view that
// takes it over (the Panes tab drop's params, as round one hundred and eleven moves one), and the one furthest right stays.
// Every Undo brings both back, each with its own moved-tab record (its place, the tab in front shown once after the last);
// the later Undo checks both first, and a tab no longer where the press put it stays while the other still comes back and the
// layout step still undoes. The last three presses are kept however many tabs each moved. Lab off: nothing changes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { columnSlots, type ViewItem } from "../../state/layout";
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
import { focusFrontView } from "../focusReturn";
import { undoLayoutCommand } from "../paneCommands";
import { sidebarCommand } from "./commands";
import { BESIDE_UNDO_MS, TAB_BACK_KEEP, TAB_BACK_WAIT_MS, kinBesidePlan, movesWords, openThreeBeside, tabMovesFor, tabsMoveFor, threeBesideFor } from "./kinBeside";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
vi.mock("../focusReturn", () => ({ focusFrontView: vi.fn() }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
const B = "dev.mini.browser";
const A = "dev.mini.agent";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// Browser view "b" holds three tabs, in this order: Ring buffers, then Durable queues and Queue intro, both opened from it.
// Ring buffers is the one the Browser showed last, so it is in front there.
const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b", order: 0, lastActiveAt: 5 };
const TAB2: SbEntry = { appId: B, id: "t2", kind: "tab", title: "Durable queues", ownerInstance: "b", order: 1, from: [{ rel: "opened", id: "t1" }], lastActiveAt: 4 };
const TAB3: SbEntry = { appId: B, id: "t3", kind: "tab", title: "Queue intro", ownerInstance: "b", order: 2, from: [{ rel: "opened", id: "t1" }], lastActiveAt: 3 };
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", lastActiveAt: 1 };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const relOf = (entry: SbEntry, dir: "from" | "to", rel: KinRelative["rel"] = "opened", o: Partial<KinRelative> = {}): KinRelative =>
  ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null, depth: 1, ...o });
/** Ring buffers' thread: the two tabs opened from it. */
const THREAD = () => [relOf(TAB2, "to"), relOf(TAB3, "to")];
const START = { mode: 2 as const, items: [v("b", B), v("e", "editor"), v("a", A)] };

let root: HTMLElement;
let sent: { type?: string; name?: string; args?: Record<string, unknown> }[] = [];
let now = 0;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor"), app(A, "Agent")];
  sidebarEntries.value = [CHAT, TAB, TAB2, TAB3];
  folded.value = new Set();
  layout.value = START;
  layoutHistory.value = emptyHistory;
  focusedId.value = "b";
  toasts.value = [];
  sidebarSheet.value = false;
  politeText.value = "";
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  __resetRoomsForTests("");
  clearPlacePanes();
  vi.mocked(sidebarCommand).mockClear();
  vi.mocked(focusFrontView).mockClear();
  sent = [];
  // Browser view "b"'s frame is up; the new views' frames are there but not ready.
  vi.mocked(frameById).mockImplementation(((id: string) => (id === "b" ? { ready: true, win: { postMessage: (m: never) => sent.push(m) } } : {})) as never);
  now = Date.now();
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
  resetLabsForTest();
  __resetRoomsForTests("");
  clearPlacePanes();
  layoutHistory.value = emptyHistory;
});
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const rowOf = (id: string, appId: string) => must(root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`));
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const shownCols = () => columnSlots(layout.value, layout.value.mode).map((i) => i?.id ?? "");
const lastToast = () => must(toasts.value.at(-1));
const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c, , into]) => `${e.id}:${c}@${into ?? "-"}`);
const params = () => sent.map((m) => m.args?.params);
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const ids = (rows: readonly SbEntry[] | null) => rows?.map((e) => e.id) ?? null;
/** The Browser says which view holds a tab now (its row's owner), as it does once a take-over is done. */
const heldBy = (id: string, owner: string) => { sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === id ? { ...e, ownerInstance: owner } : e)); };
/** The press's toast is gone: its ten seconds are over. */
const toastGone = () => { vi.spyOn(Date, "now").mockReturnValue(now + BESIDE_UNDO_MS + 1000); };

/** Press "Open 3 side by side" on Ring buffers' thread; the two new views then take Ring buffers and Durable queues over. */
function pressThree() {
  const saved = layout.value;
  expect(openThreeBeside(TAB, THREAD())).toBe(true);
  const fresh = layout.value.items.filter((i) => !saved.items.some((s) => s.id === i.id));
  expect(fresh).toHaveLength(2);
  const [f1, f2] = fresh as [ViewItem, ViewItem];
  expect(shownCols()).toEqual([f1.id, f2.id, "b"]);
  heldBy("t1", f1.id);
  heldBy("t2", f2.id);
  return { f1, f2, saved };
}
/** What Undo sends to "b" for both tabs: each with its old place, Ring buffers first, then Ring buffers shown in front again. */
const bothBack = (f1: ViewItem, f2: ViewItem) => [
  { tabId: "t1", adoptFrom: f1.id, moveTab: true, tabIndex: 0 },
  { tabId: "t2", adoptFrom: f2.id, moveTab: true, tabIndex: 1 },
  { tabId: "t1" },
];

describe("Open 3 side by side with three tabs of one Browser view", () => {
  it("offers the three on a tab's thread and its tooltip names the two tabs that move", () => {
    saveAsRoom({ name: "Research" });
    draw();
    press(must(rowOf("t1", B).querySelector(".sb-r")), "k");
    const btn = must(root.querySelector<HTMLButtonElement>(".rm-kin-three"));
    expect(btn.textContent).toBe("Open 3 side by side");
    const names = must(btn.getAttribute("aria-label")).replace(/^Open | side by side$/g, "");
    const [x, y, z] = names.replace(" and ", ", ").split(", ");
    expect([x, y, z].sort()).toEqual(["Durable queues", "Queue intro", "Ring buffers"]);
    // The two further left move; the spoken name stays short.
    expect(btn.title).toBe(`Open ${names} side by side. ${x} and ${y} move to new Browser panes`);
  });

  it("moves the two tabs further left to two new Browser views, keeps the third in its pane, and says so", async () => {
    const rows = must(threeBesideFor(TAB, THREAD()));
    expect(ids(rows)).toEqual(["t1", "t2", "t3"]);
    expect(ids(tabsMoveFor(rows))).toEqual(["t1", "t2"]);
    expect(tabMovesFor(rows)?.id).toBe("t1");
    expect(movesWords(tabsMoveFor(rows))).toBe("Ring buffers and Durable queues move to new Browser panes");
    const { f1, f2 } = pressThree();
    // Each new view takes its own tab over from "b"; nothing closed.
    expect(f1).toMatchObject({ appId: B, viewId: "main", slot: "pane", params: { tabId: "t1", adoptFrom: "b", moveTab: true } });
    expect(f2).toMatchObject({ appId: B, viewId: "main", slot: "pane", params: { tabId: "t2", adoptFrom: "b", moveTab: true } });
    expect(layout.value.items.map((i) => i.id)).toEqual(expect.arrayContaining(["a", "b", "e"]));
    await settle();
    // The moving tabs are not asked (their new views show them); the tab that stays is brought forward in "b".
    expect(calls()).toEqual(["t3:activate@b"]);
    expect(vi.mocked(sidebarCommand).mock.calls.some(([, c]) => c === "close")).toBe(false);
    // Focus stays with the row whose thread is shown, now in its new view.
    expect(focusedId.value).toBe(f1.id);
    const words = "Ring buffers, Durable queues and Queue intro side by side. Ring buffers and Durable queues moved to new Browser panes.";
    expect(lastToast()).toMatchObject({ text: words, action: "Undo", ttl: BESIDE_UNDO_MS });
    expect(politeText.value).toBe(words);
  });

  it("moves only the one that shares a pane when the third tab has a Browser pane of its own", () => {
    sidebarEntries.value = [TAB, TAB2, { ...TAB3, ownerInstance: "b2" }];
    layout.value = { mode: 2, items: [v("b", B), v("e", "editor"), v("b2", B)] };
    const list = [relOf(TAB2, "to"), relOf({ ...TAB3, ownerInstance: "b2" }, "to")];
    const rows = must(threeBesideFor(TAB, list));
    expect(ids(tabsMoveFor(rows))).toEqual(["t1"]);
    expect(openThreeBeside(TAB, list)).toBe(true);
    expect(layout.value.items.filter((i) => !["b", "b2", "e"].includes(i.id))).toHaveLength(1);
    expect(lastToast().text).toBe("Ring buffers, Durable queues and Queue intro side by side. Ring buffers moved to a new Browser pane.");
  });

  it("moves none when each tab has a Browser pane of its own, and a chat still takes two tabs", () => {
    sidebarEntries.value = [TAB, { ...TAB2, ownerInstance: "b2" }, { ...TAB3, ownerInstance: "b3" }];
    layout.value = { mode: 2, items: [v("b", B), v("b2", B), v("b3", B)] };
    const list = [relOf({ ...TAB2, ownerInstance: "b2" }, "to"), relOf({ ...TAB3, ownerInstance: "b3" }, "to")];
    expect(tabsMoveFor(must(threeBesideFor(TAB, list)))).toEqual([]);
    expect(openThreeBeside(TAB, list)).toBe(true);
    expect(layout.value.items.map((i) => i.id).sort()).toEqual(["b", "b2", "b3"]);
    expect(shownCols()).toEqual(["b", "b2", "b3"]);
    // A chat with three tabs in one view: the chat and two tabs, one of which moves, as in round one hundred and eleven.
    layout.value = START;
    sidebarEntries.value = [CHAT, TAB, TAB2, TAB3];
    const chatRows = must(threeBesideFor(CHAT, [relOf(TAB, "to", "found"), relOf(TAB2, "to", "found"), relOf(TAB3, "to", "found")]));
    expect(chatRows.filter((e) => e.kind === "tab")).toHaveLength(2);
    expect(tabsMoveFor(chatRows)).toHaveLength(1);
  });

  it("is the palette's plan too, and with the lab off nothing changes", () => {
    expect(ids(kinBesidePlan(TAB, THREAD())?.rows ?? null)).toEqual(["t1", "t2", "t3"]);
    labKin.value = false;
    expect(threeBesideFor(TAB, THREAD())).toBeNull();
    expect(openThreeBeside(TAB, THREAD())).toBe(false);
    expect(layout.value).toBe(START);
    expect(toasts.value).toHaveLength(0);
  });
});

describe("Undo brings both moved tabs back", () => {
  it("the toast's Undo sends both back in row order, then the tab that was in front, then puts the panes back", async () => {
    const { f1, f2, saved } = pressThree();
    act(() => must(lastToast().onAction)());
    // A second press while it waits sends nothing more.
    act(() => must(lastToast().onAction)());
    expect(params()).toEqual(bothBack(f1, f2));
    expect(sent.every((m) => m.type === "command" && m.name === "view.params")).toBe(true);
    // The panes stay until the Browser says both tabs are back.
    heldBy("t1", "b");
    await act(() => wait(120));
    expect(shownCols()).toEqual([f1.id, f2.id, "b"]);
    heldBy("t2", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers and Durable queues are back in their Browser pane.");
  });

  it("says which tab did not come back in time, and still puts the panes back", async () => {
    const { saved } = pressThree();
    vi.useFakeTimers();
    act(() => must(lastToast().onAction)());
    heldBy("t1", "b");
    await vi.advanceTimersByTimeAsync(TAB_BACK_WAIT_MS - 100);
    expect(layout.value).not.toEqual(saved);
    await vi.advanceTimersByTimeAsync(200);
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers is back in its Browser pane. Durable queues did not come back in time, so the Browser keeps it open where it can.");
  });

  it("sends nothing and puts the panes back at once when the pane's frame is not up", async () => {
    const { saved } = pressThree();
    vi.mocked(frameById).mockImplementation((() => ({})) as never);
    act(() => must(lastToast().onAction)());
    expect(sent).toHaveLength(0);
    expect(layout.value).toEqual(saved);
    await settle();
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers and Durable queues could not be moved back, so the Browser keeps them open where it can.");
  });

  it("Undo layout change once the toast is gone checks both and brings both back", async () => {
    const { f1, f2, saved } = pressThree();
    toastGone();
    act(() => undoLayoutCommand());
    expect(params()).toEqual(bothBack(f1, f2));
    // The command again while it waits sends nothing more.
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(3);
    heldBy("t1", "b");
    heldBy("t2", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers and Durable queues are back in their Browser pane.");
    expect(vi.mocked(focusFrontView)).toHaveBeenCalledTimes(1);
  });

  it("when one tab is no longer where the press put it, that one stays, the other comes back and the step still undoes", async () => {
    const { f1, saved } = pressThree();
    toastGone();
    // Durable queues was moved on to another view since.
    heldBy("t2", "elsewhere");
    act(() => undoLayoutCommand());
    // Only Ring buffers is sent, and it is the last taken, so nothing more is sent for the front tab.
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: f1.id, moveTab: true, tabIndex: 0 }]);
    heldBy("t1", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers is back in its Browser pane. Durable queues is no longer where the press put it, so it stays where it is.");
  });

  it("when the tab in front stays where it is, the other comes back and the tab in front is not asked for", async () => {
    const { f2, saved } = pressThree();
    toastGone();
    // Ring buffers (in front on the press) was closed since.
    sidebarEntries.value = sidebarEntries.value.filter((e) => e.id !== "t1");
    act(() => undoLayoutCommand());
    // Round one hundred and forty-one: its place counts only the tab that stayed in the pane (Queue intro), so it goes first.
    expect(params()).toEqual([{ tabId: "t2", adoptFrom: f2.id, moveTab: true, tabIndex: 0 }]);
    heldBy("t2", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe("Panes put back as they were. Durable queues is back in its Browser pane. Ring buffers is no longer where the press put it, so it stays where it is.");
  });

  it("when neither tab is where the press put it, the step undoes as any other and the press is forgotten", async () => {
    const { saved } = pressThree();
    toastGone();
    heldBy("t1", "b");
    heldBy("t2", "b");
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(0);
    expect(layout.value).toEqual(saved);
    await settle();
    expect(politeText.value).toBe("Layout change undone.");
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(0);
  });

  it("with the lab turned off, Undo layout change is the plain one", async () => {
    const { saved } = pressThree();
    toastGone();
    labKin.value = false;
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(0);
    expect(layout.value).toEqual(saved);
  });

  it(`keeps the last ${TAB_BACK_KEEP} presses when each moved two tabs`, async () => {
    const presses: { f1: ViewItem; f2: ViewItem; saved: unknown }[] = [];
    for (let i = 0; i <= TAB_BACK_KEEP; i++) {
      heldBy("t1", "b");
      heldBy("t2", "b");
      presses.push(pressThree());
    }
    toastGone();
    // Step back through the newer presses: each brings both its tabs back.
    for (let i = TAB_BACK_KEEP; i >= 1; i--) {
      const p = must(presses[i]);
      heldBy("t1", p.f1.id);
      heldBy("t2", p.f2.id);
      sent = [];
      act(() => undoLayoutCommand());
      expect(params()).toEqual(bothBack(p.f1, p.f2));
      heldBy("t1", "b");
      heldBy("t2", "b");
      await act(() => wait(120));
      expect(layout.value).toEqual(p.saved);
    }
    // The oldest press is no longer kept: its step undoes as any other, and nothing is sent.
    const first = must(presses[0]);
    heldBy("t1", first.f1.id);
    heldBy("t2", first.f2.id);
    sent = [];
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(0);
    expect(layout.value).toEqual(first.saved);
  });

  it("stores nothing on disk", () => {
    const before = { local: localStorage.length, session: sessionStorage.length };
    pressThree();
    // The layout itself is saved as always; nothing about the moved tabs is.
    const keys = [...Array(localStorage.length).keys()].map((i) => localStorage.key(i) ?? "");
    expect(keys.some((k) => /tab.?back|moved/i.test(k))).toBe(false);
    expect(keys.every((k) => !(localStorage.getItem(k) ?? "").includes("\"tabIndex\""))).toBe(true);
    expect(sessionStorage.length).toBe(before.session);
  });
});

// Round one hundred and forty-one: when only one of the two moved tabs comes back, its place counts only the tabs in that
// pane's row then (the ones that stayed there, and the other tab only when it is there too), not the one that stays away.
describe("Undo's place when only one of the two comes back", () => {
  /** Another tab of view "b" between Ring buffers and Durable queues, not on their thread. */
  const OTHER: SbEntry = { appId: B, id: "tx", kind: "tab", title: "Other page", ownerInstance: "b", order: 1, lastActiveAt: 1 };
  const withOther = () => { sidebarEntries.value = [CHAT, TAB, OTHER, { ...TAB2, order: 2 }, { ...TAB3, order: 3 }]; };

  it("Ring buffers moved on to another view: Durable queues goes back first, before Queue intro", async () => {
    const { f2, saved } = pressThree();
    toastGone();
    heldBy("t1", "elsewhere");
    act(() => undoLayoutCommand());
    expect(params()).toEqual([{ tabId: "t2", adoptFrom: f2.id, moveTab: true, tabIndex: 0 }]);
    heldBy("t2", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe("Panes put back as they were. Durable queues is back in its Browser pane. Ring buffers is no longer where the press put it, so it stays where it is.");
  });

  it("Ring buffers already back in its pane: Durable queues still counts it, so its place is as noted on the press", async () => {
    const { f2 } = pressThree();
    toastGone();
    // The person put Ring buffers back in that pane by hand since.
    heldBy("t1", "b");
    act(() => undoLayoutCommand());
    expect(params()).toEqual([{ tabId: "t2", adoptFrom: f2.id, moveTab: true, tabIndex: 1 }]);
    heldBy("t2", "b");
    await act(() => wait(120));
  });

  it("a tab between them in the row still counts: both back as noted, and one place less only for the one that stays away", async () => {
    withOther();
    const { f1, f2 } = pressThree();
    act(() => must(lastToast().onAction)());
    // Both come back: each as noted on the press (Ring buffers 0, Durable queues 2), then Ring buffers in front again.
    expect(params()).toEqual([
      { tabId: "t1", adoptFrom: f1.id, moveTab: true, tabIndex: 0 },
      { tabId: "t2", adoptFrom: f2.id, moveTab: true, tabIndex: 2 },
      { tabId: "t1" },
    ]);
    heldBy("t1", "b");
    heldBy("t2", "b");
    await act(() => wait(120));
    // A new press; Ring buffers then moves on: Durable queues goes after Other page only.
    sent = [];
    const again = pressThree();
    toastGone();
    heldBy("t1", "elsewhere");
    act(() => undoLayoutCommand());
    expect(params()).toEqual([{ tabId: "t2", adoptFrom: again.f2.id, moveTab: true, tabIndex: 1 }]);
    heldBy("t2", "b");
    await act(() => wait(120));
  });

  it("Durable queues stays away: Ring buffers' place is as noted on the press, since nothing before it moved", async () => {
    withOther();
    const { f1 } = pressThree();
    toastGone();
    heldBy("t2", "elsewhere");
    act(() => undoLayoutCommand());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: f1.id, moveTab: true, tabIndex: 0 }]);
    heldBy("t1", "b");
    await act(() => wait(120));
  });

  it("the toast's Undo: Ring buffers closed since is still sent, and Durable queues' place no longer counts it", async () => {
    const { f1, f2 } = pressThree();
    sidebarEntries.value = sidebarEntries.value.filter((e) => e.id !== "t1");
    vi.useFakeTimers();
    act(() => must(lastToast().onAction)());
    expect(params().slice(0, 2)).toEqual([
      { tabId: "t1", adoptFrom: f1.id, moveTab: true, tabIndex: 0 },
      { tabId: "t2", adoptFrom: f2.id, moveTab: true, tabIndex: 0 },
    ]);
    heldBy("t2", "b");
    await vi.advanceTimersByTimeAsync(TAB_BACK_WAIT_MS + 100);
    expect(politeText.value).toBe("Panes put back as they were. Durable queues is back in its Browser pane. Ring buffers did not come back in time, so the Browser keeps it open where it can.");
  });

  it("a pinned tab keeps tabPinned beside its new place", async () => {
    sidebarEntries.value = [CHAT, TAB, { ...TAB2, pinned: true }, TAB3];
    const { f2 } = pressThree();
    toastGone();
    heldBy("t1", "elsewhere");
    act(() => undoLayoutCommand());
    expect(params()).toEqual([{ tabId: "t2", adoptFrom: f2.id, moveTab: true, tabIndex: 0, tabPinned: true }]);
    heldBy("t2", "b");
    await act(() => wait(120));
  });

  it("sends no place when the row did not say, as before", async () => {
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.appId === B ? { ...e, order: undefined } : e));
    const { f2 } = pressThree();
    toastGone();
    heldBy("t1", "elsewhere");
    act(() => undoLayoutCommand());
    expect(params()).toEqual([{ tabId: "t2", adoptFrom: f2.id, moveTab: true }]);
    heldBy("t2", "b");
    await act(() => wait(120));
  });

  it("with the lab off, nothing is sent", () => {
    pressThree();
    toastGone();
    heldBy("t1", "elsewhere");
    labKin.value = false;
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(0);
  });
});
