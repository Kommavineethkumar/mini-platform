// @vitest-environment happy-dom
// Kin round one hundred and seventy-seven: "Undo layout change" (and every Undo through `undoLayoutStep`, the desk's own
// included) for an Open beside press that moved no tab asks a pane of another app than the Browser that was open already for
// the row it showed before, as the toast's Undo does (round one hundred and seventy-one), also once the toast is gone and after
// later changes were stepped back. Only while the panes are still the ones the press made; nothing with Kin off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { politeText } from "../../state/announce";
import { clearPlacePanes } from "../../state/gravityPlacePane";
import { columnSlots, type ShellLayout, type ViewItem } from "../../state/layout";
import { labKin, resetLabsForTest } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import { __resetRoomsForTests } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, swapItems, toasts, undoLayoutStep, winW } from "../../state/store";
import { frameById } from "../bridge";
import { sidebarCommand } from "./commands";
import { openKinBeside, openThreeBeside } from "./kinBeside";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));

const B = "dev.mini.browser";
const N = "dev.mini.notes";
const A = "dev.mini.agent";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// An Agent run in "Ring buffers chat" made "Queue notes". The Notes pane shows "Shopping list" and the Agent pane "Older chat".
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "aa", lastActiveAt: 2 };
const OLD_CHAT: SbEntry = { appId: A, id: "c0", kind: "chat", title: "Older chat", ownerInstance: "aa", state: { active: true }, lastActiveAt: 0 };
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", from: [{ rel: "made", id: "c1", appId: A }], lastActiveAt: 3 };
const SHOPPING: SbEntry = { appId: N, id: "n0", kind: "item", title: "Shopping list", ownerInstance: "nn", state: { active: true }, lastActiveAt: 0 };
const ROWS: SbEntry[] = [NOTE, SHOPPING, CHAT, OLD_CHAT];
// The Notes and Agent panes on screen, the Notes pane on the left; an Editor open as a hidden column.
const START: ShellLayout = { mode: 2, items: [v("nn", N), v("aa", A), v("e", "editor")] };
const cols = () => columnSlots(layout.value, layout.value.mode).map((c) => c?.id ?? "");
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const asks = () => vi.mocked(sidebarCommand).mock.calls.filter((c) => c[1] === "activate").map((c) => [c[0].id, c[3]]);
const relOf = (entry: SbEntry, dir: "from" | "to", rel: KinRelative["rel"] = "made"): KinRelative =>
  ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null, depth: 1 });
/** The apps answered: each pane of another app than the Browser now shows the row it was asked for. */
const shownAsAsked = (ids: readonly string[]) => {
  sidebarEntries.value = sidebarEntries.value.map((e) => (e.appId === B ? e : { ...e, state: { active: ids.includes(e.id) } }));
};
/** Open beside for the note and its chat, the apps answer, and the toast is gone. */
const pressed = async () => {
  expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(true);
  await flush();
  expect(cols()).toEqual(["aa", "nn"]);
  shownAsAsked(["c1", "n1"]);
  vi.mocked(sidebarCommand).mockClear();
  toasts.value = [];
};
const undoStep = async () => { await act(async () => { await undoLayoutStep(); }); await flush(); };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent")];
  sidebarEntries.value = ROWS;
  folded.value = new Set();
  layout.value = START;
  focusedId.value = "nn";
  toasts.value = [];
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  __resetRoomsForTests("");
  clearPlacePanes();
  vi.mocked(sidebarCommand).mockReset();
  // Showing a row in a pane focuses that pane, as the real command does.
  vi.mocked(sidebarCommand).mockImplementation(async (_e, cmd, _extra, into) => { if (cmd === "activate" && into) focusedId.value = into; return null; });
  vi.mocked(frameById).mockImplementation(() => ({}) as never);
});
afterEach(() => { resetLabsForTest(); __resetRoomsForTests(""); clearPlacePanes(); });

describe("Undo layout change puts back what a pane showed, for a press that moved no tab", () => {
  it("asks both panes, one at a time, once the toast is gone, with focus back where it was", async () => {
    await pressed();
    await undoStep();
    expect(layout.value).toEqual(START);
    expect(asks()).toEqual([["c0", "aa"], ["n0", "nn"]]);
    expect(focusedId.value).toBe("nn");
    expect(politeText.value).toBe("Panes put back as they were.");

    // The press is let go once its step is undone: a second Undo asks nothing more.
    vi.mocked(sidebarCommand).mockClear();
    await undoStep();
    expect(asks()).toEqual([]);
  });

  it("asks them after a later change was stepped back first", async () => {
    await pressed();
    // A later layout change (the two swapped), stepped back by its own Undo: no pane is asked for that one.
    act(() => swapItems(0, 1));
    expect(cols()).toEqual(["nn", "aa"]);
    await undoStep();
    expect(cols()).toEqual(["aa", "nn"]);
    expect(asks()).toEqual([]);
    // Then the press's own step: both panes are asked.
    await undoStep();
    expect(layout.value).toEqual(START);
    expect(asks()).toEqual([["c0", "aa"], ["n0", "nn"]]);
  });

  it("leaves a pane where the person picked another row since, and one whose earlier row is gone", async () => {
    const OTHER: SbEntry = { appId: N, id: "n2", kind: "item", title: "Reading list", ownerInstance: "nn", lastActiveAt: 0 };
    sidebarEntries.value = [...ROWS, OTHER];
    await pressed();
    shownAsAsked(["c1", "n2"]);
    sidebarEntries.value = sidebarEntries.value.filter((e) => e.id !== "c0");
    await undoStep();
    expect(layout.value).toEqual(START);
    expect(asks()).toEqual([]);
  });

  it("asks only the Notes pane after Open 3 side by side with no tab moved, never the Browser pane or a hidden column", async () => {
    const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 5 };
    sidebarEntries.value = [...ROWS, TAB];
    layout.value = { mode: 2, items: [v("nn", N), v("e", "editor"), v("aa", A), v("b", B)] };
    const start = layout.value;
    focusedId.value = "aa";
    expect(openThreeBeside(CHAT, [relOf(TAB, "to", "found"), relOf(NOTE, "to", "made")])).toBe(true);
    await flush();
    shownAsAsked(["c1", "n1"]);
    vi.mocked(sidebarCommand).mockClear();
    toasts.value = [];
    await undoStep();
    expect(layout.value).toEqual(start);
    // The Agent pane is a hidden column again, so it is left; the Browser pane is never asked this way.
    expect(asks()).toEqual([["n0", "nn"]]);
    expect(focusedId.value).toBe("aa");
  });

  it("asks nothing once the panes changed, with Kin turned off before the Undo, or with Kin off at the press", async () => {
    await pressed();
    // The person put the Notes pane alone on screen, with no layout step of its own: Undo still steps back, asking nothing.
    const changed: ShellLayout = { mode: 1, items: [v("nn", N), ...layout.value.items.filter((i) => i.id !== "nn")] };
    layout.value = changed;
    await undoStep();
    expect(layout.value).toEqual(START);
    expect(asks()).toEqual([]);

    // Kin turned off before the Undo: the panes go back, but no pane is asked.
    sidebarEntries.value = ROWS;
    await pressed();
    labKin.value = false;
    await undoStep();
    expect(layout.value).toEqual(START);
    expect(asks()).toEqual([]);
    expect(politeText.value).not.toBe("Panes put back as they were.");

    // Kin off at the press: nothing is opened, so nothing is asked.
    expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(false);
    await flush();
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([]);
    expect(layout.value).toEqual(START);
  });
});
