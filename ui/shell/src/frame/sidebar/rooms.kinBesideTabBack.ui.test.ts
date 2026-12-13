// @vitest-environment happy-dom
// Kin round one hundred and twenty (LABS-BUILT, round one hundred and seventeen's gap): Open beside for two tabs of one Browser
// view moves the left tab to a new Browser view, as "Open 3 side by side" does; its toast's Undo now brings that tab back into
// the pane it left before the panes go back (`bringTabBack`, the same fallbacks and words). And the shell's own "Undo layout
// change", run while such a toast is up on the step that press made, does the same first; anything else undoes as before.
// Round one hundred and twenty-three (round one hundred and twenty's gap): every other Undo that steps back that press's change
// goes the same way, through the store's one `undoLayoutStep` (here: it called directly, and Desk Tape's Undo toast).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { columnSlots, type ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { clearPlacePanes } from "../../state/gravityPlacePane";
import { TAPE_KEY } from "../../state/deskTape";
import { __resetTapeForTests, restoreMoment } from "../../state/deskTapeStore";
import { labKin, labTape, resetLabsForTest } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import { __resetRoomsForTests } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, sidebarSheet, swapItems, toasts, undoLayoutStep, winW } from "../../state/store";
import { frameById } from "../bridge";
import { focusFrontView } from "../focusReturn";
import { undoLayoutCommand } from "../paneCommands";
import { sidebarCommand } from "./commands";
import { BESIDE_UNDO_MS, TAB_BACK_WAIT_MS, openKinBeside, openThreeBeside, tabMovesFor, threeBesideFor } from "./kinBeside";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
vi.mock("../focusReturn", () => ({ focusFrontView: vi.fn() }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
const B = "dev.mini.browser";
const A = "dev.mini.agent";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// "Ring buffers" and "Durable queues" (opened from it) are both tabs of Browser view "b"; an Agent run in "Ring buffers chat" found both.
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", state: { active: true }, lastActiveAt: 6 };
const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 5 };
const TAB2: SbEntry = { appId: B, id: "t2", kind: "tab", title: "Durable queues", ownerInstance: "b", from: [{ rel: "opened", id: "t1" }], lastActiveAt: 4 };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const relOf = (entry: SbEntry, dir: "from" | "to", rel: KinRelative["rel"] = "opened"): KinRelative =>
  ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null, depth: 1 });
/** Open beside from Durable queues' thread: Ring buffers, which it was opened from, goes on the left. */
const OPENER = () => relOf(TAB, "from");

let sent: { type?: string; name?: string; args?: Record<string, unknown> }[] = [];
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor"), app(A, "Agent")];
  sidebarEntries.value = [CHAT, TAB, TAB2];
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
  vi.mocked(sidebarCommand).mockClear();
  vi.mocked(focusFrontView).mockClear();
  // Browser view "b" is up and posts what the shell sends it; the other frames are there but not ready.
  sent = [];
  vi.mocked(frameById).mockImplementation(((id: string) => (id === "b" ? { ready: true, win: { postMessage: (m: never) => sent.push(m) } } : {})) as never);
});
afterEach(() => { vi.useRealTimers(); resetLabsForTest(); __resetRoomsForTests(""); clearPlacePanes(); __resetTapeForTests(); });
const shownCols = () => columnSlots(layout.value, layout.value.mode).map((i) => i?.id ?? "");
const lastToast = () => must(toasts.value.at(-1));
const params = () => sent.map((m) => m.args?.params);
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** The Browser says which view holds a tab now (its row's owner), as it does once a take-over is done. */
const heldBy = (id: string, owner: string) => { sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === id ? { ...e, ownerInstance: owner } : e)); };
/** Which tab view "b" shows in front before the press. */
const inFront = (id: string) => { sidebarEntries.value = sidebarEntries.value.map((e) => (e.kind === "tab" ? { ...e, state: { active: e.id === id } } : e)); };

/** Press Open beside for Ring buffers on Durable queues' thread; the new view then takes Ring buffers over. */
function pressBeside() {
  const saved = layout.value;
  expect(openKinBeside(TAB2, OPENER())).toBe(true);
  const fresh = must(layout.value.items.find((i) => !saved.items.some((s) => s.id === i.id)));
  expect(fresh.params).toEqual({ tabId: "t1", adoptFrom: "b", moveTab: true });
  expect(shownCols()).toEqual([fresh.id, "b"]);
  heldBy("t1", fresh.id);
  return { fresh, saved };
}

describe("Open beside's Undo brings a moved tab back", () => {
  it("sends the tab back to the pane it left, brings the front tab forward there, then puts the panes back", async () => {
    inFront("t2");
    const { fresh, saved } = pressBeside();
    expect(lastToast()).toMatchObject({ text: "Ring buffers and Durable queues side by side.", action: "Undo", ttl: BESIDE_UNDO_MS });
    act(() => must(lastToast().onAction)());
    // A second press while it waits sends nothing more.
    act(() => must(lastToast().onAction)());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true }, { tabId: "t2" }]);
    expect(sent.every((m) => m.type === "command" && m.name === "view.params")).toBe(true);
    // The panes stay until the Browser says the tab is back, so the new view does not close before it lets the tab go.
    expect(shownCols()).toEqual([fresh.id, "b"]);
    heldBy("t1", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers is back in its Browser pane.");
    expect(vi.mocked(sidebarCommand).mock.calls.filter(([e]) => e.id === "t1")).toHaveLength(0);
  });

  it("sends only the tab when it was the one in front", async () => {
    inFront("t1");
    const { fresh, saved } = pressBeside();
    act(() => must(lastToast().onAction)());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true }]);
    heldBy("t1", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(saved);
  });

  it("puts the panes back anyway when the tab does not come back in time, and says so", async () => {
    inFront("t2");
    vi.useFakeTimers();
    const { saved } = pressBeside();
    act(() => must(lastToast().onAction)());
    await vi.advanceTimersByTimeAsync(TAB_BACK_WAIT_MS - 100);
    expect(layout.value).not.toEqual(saved);
    await vi.advanceTimersByTimeAsync(200);
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers did not come back in time, so the Browser keeps it open where it can.");
  });

  it("says the tab could not be moved back when the pane's frame is not up", async () => {
    vi.mocked(frameById).mockImplementation((() => ({})) as never);
    const { saved } = pressBeside();
    act(() => must(lastToast().onAction)());
    expect(sent).toHaveLength(0);
    expect(layout.value).toEqual(saved);
    await settle();
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers could not be moved back, so the Browser keeps it open where it can.");
  });

  it("is as before when the tabs are already in two Browser panes here (no tab moves)", async () => {
    sidebarEntries.value = [TAB, { ...TAB2, ownerInstance: "b2" }];
    layout.value = { mode: 2, items: [v("b", B), v("e", "editor"), v("b2", B)] };
    const saved = layout.value;
    expect(openKinBeside({ ...TAB2, ownerInstance: "b2" }, OPENER())).toBe(true);
    expect(shownCols()).toEqual(["b", "b2"]);
    act(() => must(lastToast().onAction)());
    expect(sent).toHaveLength(0);
    expect(layout.value).toEqual(saved);
    await settle();
    expect(politeText.value).toBe("Panes put back as they were.");
  });
});

describe("Undo layout change after a press that moved a tab", () => {
  it("brings the tab back first after Open beside, then puts the panes back, says so and gives focus back", async () => {
    inFront("t2");
    const { fresh, saved } = pressBeside();
    act(() => undoLayoutCommand());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true }, { tabId: "t2" }]);
    expect(shownCols()).toEqual([fresh.id, "b"]);
    // The command again, or the toast's Undo, while it waits sends nothing more.
    act(() => undoLayoutCommand());
    act(() => must(lastToast().onAction)());
    expect(sent).toHaveLength(2);
    heldBy("t1", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers is back in its Browser pane.");
    expect(vi.mocked(focusFrontView)).toHaveBeenCalledTimes(1);
    // The press is done with: a later Undo layout change undoes as before.
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(2);
  });

  it("brings the tab back first after Open 3 side by side", async () => {
    layout.value = { mode: 2, items: [v("a", A), v("e", "editor"), v("b", B)] };
    focusedId.value = "a";
    const thread = [relOf(TAB, "to", "found"), relOf({ ...TAB2, from: [{ rel: "found", id: "c1", appId: A }] }, "to", "found")];
    const rows = must(threeBesideFor(CHAT, thread));
    const moves = must(tabMovesFor(rows));
    const stays = must(rows.find((e) => e.kind === "tab" && e !== moves));
    inFront(stays.id);
    const saved = layout.value;
    expect(openThreeBeside(CHAT, thread)).toBe(true);
    const fresh = must(layout.value.items.find((i) => !saved.items.some((s) => s.id === i.id)));
    heldBy(moves.id, fresh.id);
    act(() => undoLayoutCommand());
    expect(params()).toEqual([{ tabId: moves.id, adoptFrom: fresh.id, moveTab: true }, { tabId: stays.id }]);
    heldBy(moves.id, "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe(`Panes put back as they were. ${moves.title} is back in its Browser pane.`);
  });

  it("puts the panes back at once and says so when the pane's frame is not up", async () => {
    vi.mocked(frameById).mockImplementation((() => ({})) as never);
    const { saved } = pressBeside();
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(0);
    expect(layout.value).toEqual(saved);
    await settle();
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers could not be moved back, so the Browser keeps it open where it can.");
  });

  it("undoes as before once the toast's time is up, after a later layout change, or with the lab off", async () => {
    // The toast's time is up.
    const now = Date.now();
    pressBeside();
    const later = vi.spyOn(Date, "now").mockReturnValue(now + BESIDE_UNDO_MS + 1000);
    act(() => undoLayoutCommand());
    later.mockRestore();
    expect(sent).toHaveLength(0);
    await settle();
    expect(politeText.value).toBe("Layout change undone.");
    // A layout change made since: the command undoes that one, as before, and sends nothing.
    sidebarEntries.value = [CHAT, TAB, TAB2];
    layout.value = { mode: 2, items: [v("b", B), v("e", "editor"), v("a", A)] };
    const { fresh } = pressBeside();
    act(() => swapItems(0, 1));
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(0);
    expect(shownCols()).toEqual([fresh.id, "b"]);
    await settle();
    expect(politeText.value).toBe("Layout change undone.");
    politeText.value = "";
    // The lab turned off.
    sidebarEntries.value = [CHAT, TAB, TAB2];
    layout.value = { mode: 2, items: [v("b", B), v("e", "editor"), v("a", A)] };
    const saved = layout.value;
    pressBeside();
    labKin.value = false;
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(0);
    expect(layout.value).toEqual(saved);
    await settle();
    expect(politeText.value).toBe("Layout change undone.");
  });
});

describe("Every other Undo of that press's change (round one hundred and twenty-three)", () => {
  it("the store's shared undo brings the tab back first, once, whichever Undo asks while it waits", async () => {
    inFront("t2");
    const { fresh, saved } = pressBeside();
    const r = undoLayoutStep();
    expect(typeof r).not.toBe("boolean");
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true }, { tabId: "t2" }]);
    expect(shownCols()).toEqual([fresh.id, "b"]);
    // Asked again, by the command or by the toast's Undo, while it waits: nothing more is sent and no other change is undone.
    expect(typeof undoLayoutStep()).not.toBe("boolean");
    act(() => undoLayoutCommand());
    act(() => must(lastToast().onAction)());
    expect(sent).toHaveLength(2);
    expect(shownCols()).toEqual([fresh.id, "b"]);
    heldBy("t1", "b");
    await act(async () => { await expect(r).resolves.toBe(true); });
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers is back in its Browser pane.");
    // The press is done with: the next one undoes as before and sends nothing.
    expect(undoLayoutStep()).toBe(false);
    expect(sent).toHaveLength(2);
  });

  it("Desk Tape's Undo, pressed after the press while its toast is up, brings the tab back first", async () => {
    labTape.value = true;
    const now = Date.now();
    localStorage.setItem(TAPE_KEY, JSON.stringify({ moments: [{ id: "m1", at: now - 60_000, until: now - 30_000, mode: 2, weights: [1, 1], workspace: "",
      panes: [{ col: 0, appId: "editor", viewId: "main", app: "Editor" }, { col: 1, appId: B, viewId: "main", app: "Browser" }] }] }));
    expect(restoreMoment("m1", now)).toBe(true);
    const tape = must(toasts.value.find((t) => t.text.startsWith("Put the desk back like")));
    inFront("t2");
    const { fresh, saved } = pressBeside();
    // The tape's toast steps back whatever change is last, which is now the press's: the tab goes back before the panes do.
    act(() => must(tape.onAction)());
    expect(params()).toEqual([{ tabId: "t1", adoptFrom: fresh.id, moveTab: true }, { tabId: "t2" }]);
    expect(shownCols()).toEqual([fresh.id, "b"]);
    act(() => must(tape.onAction)());
    act(() => undoLayoutCommand());
    expect(sent).toHaveLength(2);
    heldBy("t1", "b");
    await act(() => wait(120));
    expect(layout.value).toEqual(saved);
    expect(politeText.value).toBe("Panes put back as they were. Ring buffers is back in its Browser pane.");
  });

  it("undoes as before when the change is not the press's, the toast's time is up, or the lab is off", async () => {
    // No press: the shared undo is the plain one.
    const saved = layout.value;
    act(() => swapItems(0, 1));
    expect(undoLayoutStep()).toBe(true);
    expect(layout.value).toEqual(saved);
    expect(undoLayoutStep()).toBe(false);
    // The toast's time is up.
    const now = Date.now();
    pressBeside();
    const later = vi.spyOn(Date, "now").mockReturnValue(now + BESIDE_UNDO_MS + 1000);
    expect(undoLayoutStep()).toBe(true);
    later.mockRestore();
    expect(sent).toHaveLength(0);
    // The lab turned off.
    sidebarEntries.value = [CHAT, TAB, TAB2];
    layout.value = { mode: 2, items: [v("b", B), v("e", "editor"), v("a", A)] };
    const before = layout.value;
    pressBeside();
    labKin.value = false;
    expect(undoLayoutStep()).toBe(true);
    expect(sent).toHaveLength(0);
    expect(layout.value).toEqual(before);
  });
});
