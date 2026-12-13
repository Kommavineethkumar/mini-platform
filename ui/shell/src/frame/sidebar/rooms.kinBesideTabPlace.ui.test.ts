// @vitest-environment happy-dom
// Kin round one hundred and twenty-nine (LABS-BUILT, round one hundred and twenty-six's gap): a press that moves a Browser tab
// to a new view (Open beside for two tabs of one Browser view, or "Open 3 side by side") also notes the tab's place in the row
// of tabs of the pane it leaves (the Browser's tab rows that name that pane, in the Browser's order), and every Undo that
// brings the tab back sends that place with the take-over params (`tabIndex`), which the Browser clamps to the row it has
// then. When the row does not say (a tab of that pane without its place), the params are as before. Lab off: nothing changes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { columnSlots, type ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { clearPlacePanes } from "../../state/gravityPlacePane";
import { emptyHistory } from "../../state/layoutHistory";
import { labKin, resetLabsForTest } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import { __resetRoomsForTests } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, layoutHistory, sidebarSheet, toasts, winW } from "../../state/store";
import { frameById } from "../bridge";
import { undoLayoutCommand } from "../paneCommands";
import { BESIDE_UNDO_MS, openKinBeside, openThreeBeside, tabMovesFor, threeBesideFor } from "./kinBeside";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
vi.mock("../focusReturn", () => ({ focusFrontView: vi.fn() }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
const B = "dev.mini.browser";
const A = "dev.mini.agent";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// Browser view "b" holds three tabs, in this order: Queue intro, Ring buffers and Durable queues (opened from Ring buffers);
// a tab of another Browser view ("z") stands between the first two in the Browser's list. An Agent run found the last two.
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", state: { active: true }, lastActiveAt: 6 };
const INTRO: SbEntry = { appId: B, id: "t0", kind: "tab", title: "Queue intro", ownerInstance: "b", order: 0, lastActiveAt: 1 };
const ELSE: SbEntry = { appId: B, id: "y", kind: "tab", title: "Elsewhere", ownerInstance: "z", order: 1, lastActiveAt: 1 };
const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b", order: 2, from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 5 };
const TAB2: SbEntry = { appId: B, id: "t2", kind: "tab", title: "Durable queues", ownerInstance: "b", order: 3, from: [{ rel: "opened", id: "t1" }, { rel: "found", id: "c1", appId: A }], lastActiveAt: 4 };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const relOf = (entry: SbEntry, dir: "from" | "to", rel: KinRelative["rel"]): KinRelative =>
  ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null, depth: 1 });
/** Open beside from Durable queues' thread: Ring buffers, which it was opened from, goes on the left and moves. */
const OPENER = () => relOf(TAB, "from", "opened");
const CHAT_THREAD = () => [relOf(TAB, "to", "found"), relOf(TAB2, "to", "found")];

let sent: { type?: string; name?: string; args?: Record<string, unknown> }[] = [];
let now = 0;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor"), app(A, "Agent")];
  sidebarEntries.value = [CHAT, INTRO, ELSE, TAB, TAB2];
  folded.value = new Set();
  layout.value = { mode: 2, items: [v("b", B), v("e", "editor"), v("a", A)] };
  focusedId.value = "b";
  toasts.value = [];
  sidebarSheet.value = false;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  __resetRoomsForTests("");
  clearPlacePanes();
  sent = [];
  vi.mocked(frameById).mockImplementation(((id: string) => (id === "b" ? { ready: true, win: { postMessage: (m: never) => sent.push(m) } } : {})) as never);
  now = Date.now();
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); resetLabsForTest(); __resetRoomsForTests(""); clearPlacePanes(); layoutHistory.value = emptyHistory; });
const shownCols = () => columnSlots(layout.value, layout.value.mode).map((i) => i?.id ?? "");
const lastToast = () => must(toasts.value.at(-1));
const params = () => sent.map((m) => m.args?.params);
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const heldBy = (id: string, owner: string) => { sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === id ? { ...e, ownerInstance: owner } : e)); };
/** The Browser says the tab is back in view "b"; the bring-back then ends (so no later test finds it still waiting). */
const backHome = async () => { heldBy("t1", "b"); await act(() => wait(120)); };
const inFront = (id: string) => { sidebarEntries.value = sidebarEntries.value.map((e) => (e.kind === "tab" && e.ownerInstance === "b" ? { ...e, state: { active: e.id === id } } : e)); };

/** Press Open beside for Ring buffers on Durable queues' thread; the new view then takes Ring buffers over. */
function pressBeside() {
  const saved = layout.value;
  expect(openKinBeside(TAB2, OPENER())).toBe(true);
  const fresh = must(layout.value.items.find((i) => !saved.items.some((s) => s.id === i.id)));
  // The press itself is as before: the new view gets the plain take-over params.
  expect(fresh.params).toEqual({ tabId: "t1", adoptFrom: "b", moveTab: true });
  expect(shownCols()).toEqual([fresh.id, "b"]);
  heldBy("t1", fresh.id);
  return { fresh, saved };
}

describe("Undo puts a moved tab back at its place in its pane's row", () => {
  it("sends the tab's place in the row of the pane it left, then the tab that was in front there", async () => {
    inFront("t0");
    const { fresh, saved } = pressBeside();
    act(() => must(lastToast().onAction)());
    // Ring buffers was the second of view "b"'s tabs (the tab of view "z" between them does not count).
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true, tabIndex: 1 }, { tabId: "t0" }]);
    expect(sent.every((m) => m.type === "command" && m.name === "view.params")).toBe(true);
    heldBy("t1", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers is back in its Browser pane.");
  });

  it("sends only the tab, with its place, when it was the one in front (the Browser brings a tab it takes forward)", async () => {
    inFront("t1");
    const { fresh } = pressBeside();
    act(() => must(lastToast().onAction)());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true, tabIndex: 1 }]);
    await backHome();
  });

  it("notes the place as it was on the press, whatever the row says later (the Browser clamps it to the row it has then)", async () => {
    inFront("t2");
    const { fresh } = pressBeside();
    // Queue intro closes while Ring buffers is away; the place sent is still the one from the press.
    sidebarEntries.value = sidebarEntries.value.filter((e) => e.id !== "t0");
    act(() => must(lastToast().onAction)());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true, tabIndex: 1 }, { tabId: "t2" }]);
    await backHome();
  });

  it("sends the params as before when the row does not say where the tab was", async () => {
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "t0" ? { ...e, order: undefined } : e));
    inFront("t2");
    const { fresh } = pressBeside();
    act(() => must(lastToast().onAction)());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true }, { tabId: "t2" }]);
    await backHome();
  });

  it("does the same for Undo layout change once the toast is gone (round one hundred and twenty-six)", async () => {
    inFront("t2");
    const { fresh, saved } = pressBeside();
    vi.spyOn(Date, "now").mockReturnValue(now + BESIDE_UNDO_MS + 1000);
    act(() => undoLayoutCommand());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true, tabIndex: 1 }, { tabId: "t2" }]);
    heldBy("t1", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(saved);
  });

  it("does the same for Open 3 side by side", async () => {
    layout.value = { mode: 2, items: [v("a", A), v("e", "editor"), v("b", B)] };
    focusedId.value = "a";
    inFront("t2");
    const rows = must(threeBesideFor(CHAT, CHAT_THREAD()));
    const moves = must(tabMovesFor(rows));
    expect(moves.id).toBe("t1");
    const before = layout.value;
    expect(openThreeBeside(CHAT, CHAT_THREAD())).toBe(true);
    const fresh = must(layout.value.items.find((i) => !before.items.some((s) => s.id === i.id)));
    heldBy("t1", fresh.id);
    act(() => must(lastToast().onAction)());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true, tabIndex: 1 }, { tabId: "t2" }]);
    heldBy("t1", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(before);
  });

  it("with the lab off, Undo layout change is the plain one and sends nothing", async () => {
    inFront("t2");
    const { saved } = pressBeside();
    labKin.value = false;
    act(() => undoLayoutCommand());
    await settle();
    expect(sent).toHaveLength(0);
    expect(layout.value).toEqual(saved);
  });

  it("stores nothing on disk", () => {
    const before = sessionStorage.length;
    pressBeside();
    const keys = [...Array(localStorage.length).keys()].map((i) => localStorage.key(i) ?? "");
    expect(keys.some((k) => /tab.?(back|place|index)/i.test(k))).toBe(false);
    expect(sessionStorage.length).toBe(before);
  });
});
