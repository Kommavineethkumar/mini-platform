// @vitest-environment happy-dom
// Kin round one hundred and eighty: when a stack's press put its note and chat beside it in panes that were open already,
// "Undo layout change" (and every Undo through `undoLayoutStep`, the desk's own included) asks those panes for the rows they
// showed before, as the stack's own toast does (round one hundred and sixty-eight), also once the toast is gone and after
// later changes were stepped back. Round one hundred and eighty-three: it now takes the stack apart too (that round's own
// tests are in rooms.kinStackBesideApart.ui.test.ts). Only while the panes are still the ones the press made; nothing with
// Kin off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { politeText } from "../../state/announce";
import { columnSlots, type ShellLayout, type ViewItem } from "../../state/layout";
import { labKin, resetLabsForTest } from "../../state/labs";
import { kinGraph, kinThreadListed } from "../../state/rooms";
import { __resetRoomsForTests, roomsState } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, swapItems, toasts, undoLayoutStep, winW } from "../../state/store";
import { frameById } from "../bridge";
import { sidebarCommand } from "./commands";
import { STACK_APART_BACK, STACK_PANES_BACK } from "./kinBeside";
import { KIN_STACK_ACTION, KIN_UNSTACK_ACTION, makeKinStack } from "./kinStack";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const B = "dev.mini.browser";
const N = "dev.mini.notes";
const A = "dev.mini.agent";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ownerInstance: "b", ...extra });
// The chat c1 found "Ring buffers"; "Durable queues" (in front) was opened from it; "Queue notes" cites "Durable queues".
// The Notes pane shows "Shopping list" and the Agent pane "Older chat", neither on this thread.
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "aa", lastActiveAt: 1 };
const OLD_CHAT: SbEntry = { appId: A, id: "c0", kind: "chat", title: "Older chat", ownerInstance: "aa", state: { active: true }, lastActiveAt: 0 };
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", from: [{ rel: "cites", id: "t2", appId: B }], lastActiveAt: 2 };
const SHOPPING: SbEntry = { appId: N, id: "n0", kind: "item", title: "Shopping list", ownerInstance: "nn", state: { active: true }, lastActiveAt: 0 };
const ROWS: SbEntry[] = [
  tab("t1", { title: "Ring buffers", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 5 }),
  tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], state: { active: true }, lastActiveAt: 6 }),
  tab("t3", { title: "Backpressure", from: [{ rel: "opened", id: "t2" }], lastActiveAt: 3 }),
  NOTE, SHOPPING, CHAT, OLD_CHAT,
];
// Three panes on screen: the Browser, Notes and the Agent, so both are on screen again once the stack's columns go back.
const START: ShellLayout = { mode: 3, items: [v("b", B), v("nn", N), v("aa", A)] };
const cols = () => columnSlots(layout.value, layout.value.mode).map((c) => c?.id ?? "");
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const calls = () => vi.mocked(sidebarCommand).mock.calls;
const asks = () => calls().filter((c) => c[1] === "activate").map((c) => [c[0].id, c[3]]);
const unstacked = () => calls().some((c) => (c[2] as { action?: string } | undefined)?.action?.startsWith(KIN_UNSTACK_ACTION));
/** The thread of the tab in front ("Durable queues"), as the palette reads it. */
const threadList = () => kinThreadListed(kinGraph(sidebarEntries.value, roomsState.value.rooms), keyOf({ appId: B, id: "t2" }), false).list;
/** The apps answered: each pane now shows the row it was asked for. */
const shownAsAsked = (ids: readonly string[]) => {
  sidebarEntries.value = sidebarEntries.value.map((e) => (e.appId === B ? e : { ...e, state: { active: ids.includes(e.id) } }));
};
/** Stack the thread: the chat and the note go beside the stack, the apps answer, and the toast is gone. */
const stacked = async (): Promise<ShellLayout> => {
  const before = layout.value;
  expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(true);
  await flush();
  expect(cols()).toEqual(["b", "aa", "nn"]);
  shownAsAsked(["c1", "n1"]);
  vi.mocked(sidebarCommand).mockClear();
  toasts.value = [];
  return before;
};
const undoStep = async () => { await act(async () => { await undoLayoutStep(); }); await flush(); };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app(N, "Notes"), app(A, "Agent")];
  sidebarEntries.value = ROWS;
  folded.value = new Set();
  layout.value = START;
  focusedId.value = "b";
  toasts.value = [];
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarCommand).mockImplementation(async (_e, cmd, extra, into) => {
    const a = (extra as { action?: string } | undefined)?.action;
    // Showing a row focuses its pane, as the real command does.
    if (cmd === "activate" && into) focusedId.value = into;
    return a === KIN_STACK_ACTION ? { ok: true, groupId: "g_k", ids: ["t1", "t2", "t3"] } : a?.startsWith(KIN_UNSTACK_ACTION) ? { ok: true } : null;
  });
  vi.mocked(frameById).mockImplementation(() => ({}) as never);
});
afterEach(() => { resetLabsForTest(); __resetRoomsForTests(""); });

describe("Undo layout change puts back what a pane beside a stack showed", () => {
  it("asks both panes, one at a time, once the toast is gone, with focus back on the stack's pane", async () => {
    const start = await stacked();
    await undoStep();
    expect(layout.value).toEqual(start);
    expect(asks()).toEqual([["c0", "aa"], ["n0", "nn"]]);
    expect(focusedId.value).toBe("b");
    // Round one hundred and eighty-three: the stack is taken apart too (it was left made, with STACK_PANES_BACK, before).
    expect(unstacked()).toBe(true);
    expect(politeText.value).toBe(STACK_APART_BACK);

    // The press is let go once its step is undone: a second Undo asks nothing more.
    vi.mocked(sidebarCommand).mockClear();
    await undoStep();
    expect(asks()).toEqual([]);
  });

  it("asks only the pane on screen again, never one that is a hidden column", async () => {
    layout.value = { mode: 2, items: [v("b", B), v("nn", N), v("aa", A)] };
    const start = await stacked();
    await undoStep();
    expect(layout.value).toEqual(start);
    expect(asks()).toEqual([["n0", "nn"]]);
    expect(focusedId.value).toBe("b");
  });

  it("asks them after a later change was stepped back first", async () => {
    const start = await stacked();
    act(() => swapItems(0, 1));
    expect(cols()).toEqual(["aa", "b", "nn"]);
    await undoStep();
    expect(cols()).toEqual(["b", "aa", "nn"]);
    expect(asks()).toEqual([]);
    await undoStep();
    expect(layout.value).toEqual(start);
    expect(asks()).toEqual([["c0", "aa"], ["n0", "nn"]]);
  });

  it("leaves a pane where the person picked another row since, and one whose earlier row is gone", async () => {
    const OTHER: SbEntry = { appId: N, id: "n2", kind: "item", title: "Reading list", ownerInstance: "nn", lastActiveAt: 0 };
    sidebarEntries.value = [...ROWS, OTHER];
    const start = await stacked();
    shownAsAsked(["c1", "n2"]);
    sidebarEntries.value = sidebarEntries.value.filter((e) => e.id !== "c0");
    await undoStep();
    expect(layout.value).toEqual(start);
    expect(asks()).toEqual([]);
  });

  it("asks nothing more after the stack's own toast Undo already put the panes back", async () => {
    expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(true);
    await flush();
    shownAsAsked(["c1", "n1"]);
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(toasts.value.at(-1), "toast").onAction?.());
    await flush();
    expect(asks()).toEqual([["c0", "aa"], ["n0", "nn"]]);
    expect(unstacked()).toBe(true);
    shownAsAsked(["c0", "n0"]);
    vi.mocked(sidebarCommand).mockClear();
    await undoStep();
    expect(asks()).toEqual([]);
  });

  it("keeps nothing when the columns were already on screen, since the press made no layout step", async () => {
    const three: ShellLayout = { mode: 3, items: [v("b", B), v("aa", A), v("nn", N)] };
    layout.value = three;
    expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(true);
    await flush();
    expect(layout.value).toEqual(three);
    shownAsAsked(["c1", "n1"]);
    vi.mocked(sidebarCommand).mockClear();
    toasts.value = [];
    await undoStep();
    expect(asks()).toEqual([]);
    expect(politeText.value).not.toBe(STACK_PANES_BACK);
    expect(politeText.value).not.toBe(STACK_APART_BACK);
  });

  it("asks nothing once the panes changed, with Kin turned off before the Undo, or with Kin off at the press", async () => {
    const start = await stacked();
    const changed: ShellLayout = { mode: 1, items: [v("nn", N), ...layout.value.items.filter((i) => i.id !== "nn")] };
    layout.value = changed;
    await undoStep();
    expect(layout.value).toEqual(start);
    expect(asks()).toEqual([]);

    sidebarEntries.value = ROWS;
    await stacked();
    labKin.value = false;
    await undoStep();
    expect(layout.value).toEqual(start);
    expect(asks()).toEqual([]);
    expect(unstacked()).toBe(false);
    expect(politeText.value).not.toBe(STACK_PANES_BACK);

    expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(false);
    await flush();
    expect(calls()).toEqual([]);
    expect(layout.value).toEqual(start);
  });
});
