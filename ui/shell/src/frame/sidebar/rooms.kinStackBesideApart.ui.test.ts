// @vitest-environment happy-dom
// Kin round one hundred and eighty-three: when "Stack 3 tabs and a note" changed the layout to put the thread's note and chat
// beside the stack, "Undo layout change" (and every Undo through `undoLayoutStep`, the desk's own included) puts the panes back
// and takes the stack apart too, as the stack's own toast does, also once the toast is gone and after later changes were
// stepped back. The Browser still checks the group, so a stack changed since stays; the stack is asked about once, whichever
// Undo comes first. Only while the panes are still the ones the press made; nothing with Kin off.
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
// No Notes or Agent pane is open, so the press opens new ones and no pane was showing another row before it.
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", lastActiveAt: 1 };
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "cites", id: "t2", appId: B }], lastActiveAt: 2 };
const ROWS: SbEntry[] = [
  tab("t1", { title: "Ring buffers", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 5 }),
  tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], state: { active: true }, lastActiveAt: 6 }),
  tab("t3", { title: "Backpressure", from: [{ rel: "opened", id: "t2" }], lastActiveAt: 3 }),
  NOTE, CHAT,
];
const START: ShellLayout = { mode: 1, items: [v("b", B)] };
const cols = () => columnSlots(layout.value, layout.value.mode).map((c) => c?.id ?? "");
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const calls = () => vi.mocked(sidebarCommand).mock.calls;
const unstacks = () => calls().filter((c) => (c[2] as { action?: string } | undefined)?.action?.startsWith(KIN_UNSTACK_ACTION));
/** The thread of the tab in front ("Durable queues"), as the palette reads it. */
const threadList = () => kinThreadListed(kinGraph(sidebarEntries.value, roomsState.value.rooms), keyOf({ appId: B, id: "t2" }), false).list;
/** Whether the Browser takes the stack apart when asked (false: the group changed since, so it refuses). */
let browserTakesApart = true;
/** Stack the thread with its note and chat beside it in new panes; the toast is gone unless `keepToast`. */
const stacked = async (keepToast = false): Promise<ShellLayout> => {
  const before = layout.value;
  expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(true);
  await flush();
  expect(cols()).toHaveLength(3);
  expect(cols()[0]).toBe("b");
  expect(layout.value).not.toEqual(before);
  vi.mocked(sidebarCommand).mockClear();
  if (!keepToast) toasts.value = [];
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
  browserTakesApart = true;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarCommand).mockImplementation(async (_e, cmd, extra, into) => {
    const a = (extra as { action?: string } | undefined)?.action;
    if (cmd === "activate" && into) focusedId.value = into;
    if (a === KIN_STACK_ACTION) return { ok: true, groupId: "g_k", ids: ["t1", "t2", "t3"] };
    return a?.startsWith(KIN_UNSTACK_ACTION) ? (browserTakesApart ? { ok: true } : null) : null;
  });
  vi.mocked(frameById).mockImplementation(() => ({}) as never);
});
afterEach(() => { resetLabsForTest(); __resetRoomsForTests(""); });

describe("Undo layout change takes a stack apart", () => {
  it("puts the panes back and takes the stack apart once the toast is gone, then lets the press go", async () => {
    const start = await stacked();
    await undoStep();
    expect(layout.value).toEqual(start);
    expect(unstacks().map((c) => c[2])).toEqual([{ action: `${KIN_UNSTACK_ACTION}g_k`, expect: ["t1", "t2", "t3"] }]);
    // Asked through a tab of the stack that is still open.
    expect(unstacks()[0]?.[0].id).toBe("t1");
    expect(politeText.value).toBe(STACK_APART_BACK);

    vi.mocked(sidebarCommand).mockClear();
    await undoStep();
    expect(unstacks()).toEqual([]);
  });

  it("takes it apart after a later change was stepped back first", async () => {
    const start = await stacked();
    act(() => swapItems(0, 1));
    await undoStep();
    expect(cols()[0]).toBe("b");
    expect(unstacks()).toEqual([]);
    await undoStep();
    expect(layout.value).toEqual(start);
    expect(unstacks()).toHaveLength(1);
    expect(politeText.value).toBe(STACK_APART_BACK);
  });

  it("says the stack stays when the Browser refuses, since the stack changed since", async () => {
    const start = await stacked();
    browserTakesApart = false;
    await undoStep();
    expect(layout.value).toEqual(start);
    expect(unstacks()).toHaveLength(1);
    expect(politeText.value).toBe(STACK_PANES_BACK);
  });

  it("asks the Browser once: the toast's Undo after Undo layout change does not ask again", async () => {
    const start = await stacked(true);
    const toast = must(toasts.value.at(-1), "toast");
    await undoStep();
    expect(layout.value).toEqual(start);
    expect(unstacks()).toHaveLength(1);
    vi.mocked(sidebarCommand).mockClear();
    act(() => toast.onAction?.());
    await flush();
    expect(unstacks()).toEqual([]);
    expect(layout.value).toEqual(start);
    expect(politeText.value).toBe("The stack was taken apart already.");
  });

  it("asks the Browser once: Undo layout change after the toast's Undo does not ask again", async () => {
    const start = await stacked(true);
    act(() => must(toasts.value.at(-1), "toast").onAction?.());
    await flush();
    expect(layout.value).toEqual(start);
    expect(unstacks()).toHaveLength(1);
    vi.mocked(sidebarCommand).mockClear();
    await undoStep();
    expect(unstacks()).toEqual([]);
  });

  it("leaves the stack once the panes changed, with Kin turned off before the Undo, or for a stack with nothing beside it", async () => {
    const start = await stacked();
    layout.value = { mode: 1, items: [...layout.value.items] };
    await undoStep();
    expect(layout.value).toEqual(start);
    expect(unstacks()).toEqual([]);

    await stacked();
    labKin.value = false;
    await undoStep();
    expect(layout.value).toEqual(start);
    expect(unstacks()).toEqual([]);
    expect(politeText.value).not.toBe(STACK_APART_BACK);

    // No note or chat on the thread: the stack made no layout step, so Undo layout change cannot reach it (not built).
    labKin.value = true;
    sidebarEntries.value = ROWS.filter((e) => e.appId === B);
    expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(true);
    await flush();
    expect(layout.value).toEqual(start);
    vi.mocked(sidebarCommand).mockClear();
    await undoStep();
    expect(unstacks()).toEqual([]);
  });
});
