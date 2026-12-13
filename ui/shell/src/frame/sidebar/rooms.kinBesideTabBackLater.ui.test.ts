// @vitest-environment happy-dom
// Kin round one hundred and twenty-six (LABS-BUILT, round one hundred and twenty-three's gap): a press that moved a Browser tab
// to a new view is kept with the layout step it made (in memory, the last few), so "Undo layout change" brings the tab back
// too once the toast is gone, or when it reaches that step by stepping back past later changes, while nothing changed since
// the press (its panes on screen, both views here, the tab's row still in the new view). Otherwise the step undoes as any
// other and nothing is sent.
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
import { apps, focusedId, layout, layoutHistory, sidebarSheet, swapItems, toasts, winW } from "../../state/store";
import { frameById } from "../bridge";
import { focusFrontView } from "../focusReturn";
import { undoLayoutCommand } from "../paneCommands";
import { sidebarCommand } from "./commands";
import { BESIDE_UNDO_MS, TAB_BACK_KEEP, openKinBeside } from "./kinBeside";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
vi.mock("../focusReturn", () => ({ focusFrontView: vi.fn() }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
const B = "dev.mini.browser";
const A = "dev.mini.agent";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// "Ring buffers" and "Durable queues" (opened from it) are both tabs of Browser view "b".
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", state: { active: true }, lastActiveAt: 6 };
const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 5 };
const TAB2: SbEntry = { appId: B, id: "t2", kind: "tab", title: "Durable queues", ownerInstance: "b", from: [{ rel: "opened", id: "t1" }], lastActiveAt: 4 };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const OPENER = (): KinRelative => ({ key: keyOf(TAB), rel: "opened", dir: "from", entry: TAB, title: TAB.title, private: false, room: null, depth: 1 });

let sent: { type?: string; name?: string; args?: Record<string, unknown> }[] = [];
let now = 0;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor"), app(A, "Agent")];
  sidebarEntries.value = [CHAT, TAB, TAB2];
  folded.value = new Set();
  layout.value = { mode: 2, items: [v("b", B), v("e", "editor"), v("a", A)] };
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
  vi.mocked(frameById).mockImplementation(((id: string) => (id === "b" ? { ready: true, win: { postMessage: (m: never) => sent.push(m) } } : {})) as never);
  now = Date.now();
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); resetLabsForTest(); __resetRoomsForTests(""); clearPlacePanes(); layoutHistory.value = emptyHistory; });
const shownCols = () => columnSlots(layout.value, layout.value.mode).map((i) => i?.id ?? "");
const params = () => sent.map((m) => m.args?.params);
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const heldBy = (id: string, owner: string) => { sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === id ? { ...e, ownerInstance: owner } : e)); };
const inFront = (id: string) => { sidebarEntries.value = sidebarEntries.value.map((e) => (e.kind === "tab" ? { ...e, state: { active: e.id === id } } : e)); };
/** The press's toast is gone: its ten seconds are over. */
const toastGone = () => { vi.spyOn(Date, "now").mockReturnValue(now + BESIDE_UNDO_MS + 1000); };

/** Press Open beside for Ring buffers on Durable queues' thread; the new view then takes Ring buffers over. */
function pressBeside() {
  const saved = layout.value;
  expect(openKinBeside(TAB2, OPENER())).toBe(true);
  const fresh = must(layout.value.items.find((i) => !saved.items.some((s) => s.id === i.id)));
  expect(shownCols()).toEqual([fresh.id, "b"]);
  heldBy("t1", fresh.id);
  return { fresh, saved };
}

describe("Undo layout change brings a moved tab back later (round one hundred and twenty-six)", () => {
  it("once the toast is gone: the tab first, then the panes, with the words, and focus given back", async () => {
    inFront("t2");
    const { fresh, saved } = pressBeside();
    toastGone();
    act(() => undoLayoutCommand());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true }, { tabId: "t2" }]);
    expect(sent.every((m) => m.type === "command" && m.name === "view.params")).toBe(true);
    expect(shownCols()).toEqual([fresh.id, "b"]);
    // The command again while it waits sends nothing more and undoes nothing else.
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(2);
    heldBy("t1", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers is back in its Browser pane.");
    expect(vi.mocked(focusFrontView)).toHaveBeenCalledTimes(1);
    // The press is done with.
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(2);
    await settle();
    expect(politeText.value).toBe("No layout change to undo.");
  });

  it("when stepping back past later changes reaches the press's step, while the toast is up or after", async () => {
    inFront("t2");
    const { fresh, saved } = pressBeside();
    act(() => swapItems(0, 1));
    act(() => undoLayoutCommand());
    // The later change is undone as before, and nothing is sent.
    expect(sent).toHaveLength(0);
    expect(shownCols()).toEqual([fresh.id, "b"]);
    await settle();
    expect(politeText.value).toBe("Layout change undone.");
    // The next step back is the press's own: the tab comes back first.
    act(() => undoLayoutCommand());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true }, { tabId: "t2" }]);
    heldBy("t1", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers is back in its Browser pane.");

    // Two later changes, stepped back once the toast is gone.
    sent = [];
    const again = pressBeside();
    act(() => swapItems(0, 1));
    act(() => swapItems(0, 1));
    toastGone();
    act(() => undoLayoutCommand());
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(0);
    act(() => undoLayoutCommand());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: again.fresh.id, moveTab: true }, { tabId: "t2" }]);
    heldBy("t1", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(again.saved);
  });

  it("puts the panes back at once and says so when the pane's frame is not up", async () => {
    const { saved } = pressBeside();
    toastGone();
    vi.mocked(frameById).mockImplementation((() => ({})) as never);
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(0);
    expect(layout.value).toEqual(saved);
    await settle();
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers could not be moved back, so the Browser keeps it open where it can.");
  });
});

describe("Undo layout change later undoes as before when the press changed since", () => {
  const plainUndo = async (saved: unknown) => {
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(0);
    expect(layout.value).toEqual(saved);
    await settle();
    expect(politeText.value).toBe("Layout change undone.");
    // The press is forgotten: nothing is left to bring back.
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(0);
  };

  it("the tab is no longer in the view the press put it in", async () => {
    const { saved } = pressBeside();
    toastGone();
    heldBy("t1", "b");
    await plainUndo(saved);
  });

  it("the tab was closed", async () => {
    const { saved } = pressBeside();
    toastGone();
    sidebarEntries.value = sidebarEntries.value.filter((e) => e.id !== "t1");
    await plainUndo(saved);
  });

  it("the panes on screen changed without a step of their own", async () => {
    const { fresh, saved } = pressBeside();
    toastGone();
    // The press's two panes are no longer the ones side by side (a change that left no undo step).
    layout.value = { ...layout.value, items: [v("e", "editor"), ...layout.value.items.filter((i) => i.id !== "e")] };
    expect(shownCols()).not.toEqual([fresh.id, "b"]);
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(0);
    expect(layout.value).toEqual(saved);
  });

  it("the lab was turned off", async () => {
    const { saved } = pressBeside();
    toastGone();
    labKin.value = false;
    await plainUndo(saved);
  });
});

describe("Only the last few presses are kept", () => {
  it(`keeps ${TAB_BACK_KEEP}: stepping back to an older press undoes it as before`, async () => {
    const presses: { fresh: ViewItem; saved: unknown }[] = [];
    for (let i = 0; i <= TAB_BACK_KEEP; i++) {
      heldBy("t1", "b");
      presses.push(pressBeside());
    }
    toastGone();
    // Step back through the newer presses: each brings its tab back (here the tab is in that press's view each time).
    for (let i = TAB_BACK_KEEP; i >= 1; i--) {
      const p = must(presses[i]);
      heldBy("t1", p.fresh.id);
      sent = [];
      act(() => undoLayoutCommand());
      expect(params()).toEqual([{ tabId: "t1", adoptFrom: p.fresh.id, moveTab: true }]);
      heldBy("t1", "b");
      await act(() => wait(120));
      expect(layout.value).toEqual(p.saved);
    }
    // The oldest press is no longer kept: its step undoes as any other, and nothing is sent.
    const first = must(presses[0]);
    heldBy("t1", first.fresh.id);
    sent = [];
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(0);
    expect(layout.value).toEqual(first.saved);
  });

  it("stores nothing on disk", () => {
    const before = { local: localStorage.length, session: sessionStorage.length };
    pressBeside();
    const keys = [...Array(localStorage.length).keys()].map((i) => localStorage.key(i) ?? "");
    expect(keys.some((k) => /tab.?back/i.test(k))).toBe(false);
    expect(sessionStorage.length).toBe(before.session);
  });
});
