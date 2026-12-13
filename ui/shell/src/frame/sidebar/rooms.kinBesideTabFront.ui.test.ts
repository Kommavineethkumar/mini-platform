// @vitest-environment happy-dom
// Kin round one hundred and thirty-two (LABS-BUILT, round one hundred and twenty-nine's gap): when no row of the pane a moved
// tab leaves says which tab is in front there (each Browser view marks only its own front tab, and the last to publish wins),
// the press reads it from the tab the Browser showed last among that pane's tabs (`lastActiveAt`), and every Undo that brings
// the tab back then asks that pane to show it again, as when a row said so. A pinned tab is sent with `tabPinned: true` beside
// its place, so the Browser puts it back among the pinned. When neither says, the params are as before. Lab off: nothing changes.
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
// No row says which tab is in front in "b": the one row that says so is the tab of view "z" (the last view to publish).
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", state: { active: true }, lastActiveAt: 6 };
const INTRO: SbEntry = { appId: B, id: "t0", kind: "tab", title: "Queue intro", ownerInstance: "b", order: 0, lastActiveAt: 1 };
const ELSE: SbEntry = { appId: B, id: "y", kind: "tab", title: "Elsewhere", ownerInstance: "z", order: 1, lastActiveAt: 9, state: { active: true } };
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
/** The Browser last showed `id` among view "b"'s tabs (its `lastActiveAt` is the newest of them); no row of "b" says it is in front. */
const shownLast = (id: string) => { sidebarEntries.value = sidebarEntries.value.map((e) => (e.ownerInstance === "b" ? { ...e, lastActiveAt: e.id === id ? 7 : (e.lastActiveAt ?? 0) % 6 } : e)); };
const patch = (id: string, p: Partial<SbEntry>) => { sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === id ? { ...e, ...p } : e)); };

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

describe("Undo puts back the tab that was in front when no row said so", () => {
  it("re-fronts the tab the Browser showed last in that pane, after the take-over params", async () => {
    shownLast("t2");
    const { fresh, saved } = pressBeside();
    act(() => must(lastToast().onAction)());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true, tabIndex: 1 }, { tabId: "t2" }]);
    expect(sent.every((m) => m.type === "command" && m.name === "view.params")).toBe(true);
    heldBy("t1", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers is back in its Browser pane.");
  });

  it("reads it on the press, whatever the times say later", async () => {
    shownLast("t0");
    const { fresh } = pressBeside();
    // The press itself shows Durable queues in view "b"; Undo still brings Queue intro back to the front.
    shownLast("t2");
    act(() => must(lastToast().onAction)());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true, tabIndex: 1 }, { tabId: "t0" }]);
    await backHome();
  });

  it("sends only the tab when it was the one shown last (the Browser brings a tab it takes forward)", async () => {
    shownLast("t1");
    const { fresh } = pressBeside();
    act(() => must(lastToast().onAction)());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true, tabIndex: 1 }]);
    await backHome();
  });

  it("goes by a row that says so over the times", async () => {
    shownLast("t2");
    patch("t0", { state: { active: true } });
    const { fresh } = pressBeside();
    act(() => must(lastToast().onAction)());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true, tabIndex: 1 }, { tabId: "t0" }]);
    await backHome();
  });

  it("sends only the tab, as before, when the times do not say (one missing, or two newest alike) or the tab shown last is private", async () => {
    for (const change of [() => patch("t0", { lastActiveAt: undefined }), () => patch("t0", { lastActiveAt: 7 }), () => patch("t2", { private: true })]) {
      sent = [];
      sidebarEntries.value = [CHAT, INTRO, ELSE, TAB, TAB2];
      layout.value = { mode: 2, items: [v("b", B), v("e", "editor"), v("a", A)] };
      shownLast("t2");
      change();
      const { fresh } = pressBeside();
      act(() => must(lastToast().onAction)());
      expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true, tabIndex: 1 }]);
      await backHome();
    }
  });

  it("does the same for Undo layout change once the toast is gone", async () => {
    shownLast("t2");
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
    shownLast("t2");
    expect(must(tabMovesFor(must(threeBesideFor(CHAT, CHAT_THREAD())))).id).toBe("t1");
    const before = layout.value;
    expect(openThreeBeside(CHAT, CHAT_THREAD())).toBe(true);
    const fresh3 = must(layout.value.items.find((i) => !before.items.some((s) => s.id === i.id)));
    heldBy("t1", fresh3.id);
    act(() => must(lastToast().onAction)());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh3.id, moveTab: true, tabIndex: 1 }, { tabId: "t2" }]);
    await backHome();
  });
});

describe("Undo puts a pinned tab back among the pinned", () => {
  it("sends tabPinned beside the place when the tab was pinned on the press", async () => {
    patch("t0", { pinned: true });
    patch("t1", { pinned: true });
    shownLast("t2");
    const { fresh } = pressBeside();
    // Unpinned while it was away: the press noted it pinned, so Undo still says so.
    patch("t1", { pinned: undefined });
    act(() => must(lastToast().onAction)());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true, tabIndex: 1, tabPinned: true }, { tabId: "t2" }]);
    await backHome();
  });

  it("sends no tabPinned for a tab that was not pinned, nor without a place", async () => {
    shownLast("t2");
    const first = pressBeside();
    patch("t1", { pinned: true });
    act(() => must(lastToast().onAction)());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: first.fresh.id, moveTab: true, tabIndex: 1 }, { tabId: "t2" }]);
    await backHome();

    sent = [];
    sidebarEntries.value = [CHAT, INTRO, ELSE, TAB, TAB2];
    layout.value = { mode: 2, items: [v("b", B), v("e", "editor"), v("a", A)] };
    patch("t1", { pinned: true });
    patch("t0", { order: undefined });
    shownLast("t2");
    const { fresh } = pressBeside();
    act(() => must(lastToast().onAction)());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true }, { tabId: "t2" }]);
    await backHome();
  });
});

describe("with the lab off", () => {
  it("Undo layout change is the plain one and sends nothing, and nothing is stored on disk", async () => {
    shownLast("t2");
    patch("t1", { pinned: true });
    const before = sessionStorage.length;
    const { saved } = pressBeside();
    const keys = [...Array(localStorage.length).keys()].map((i) => localStorage.key(i) ?? "");
    expect(keys.some((k) => /tab.?(back|place|index|front|pin)/i.test(k))).toBe(false);
    expect(sessionStorage.length).toBe(before);
    labKin.value = false;
    act(() => undoLayoutCommand());
    await settle();
    expect(sent).toHaveLength(0);
    expect(layout.value).toEqual(saved);
  });
});
