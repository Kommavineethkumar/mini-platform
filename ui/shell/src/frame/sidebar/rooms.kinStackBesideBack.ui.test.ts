// @vitest-environment happy-dom
// Kin round one hundred and sixty-eight: when the person stacks a thread, a pane that was open already and is asked to show
// the thread's note or chat no longer keeps showing it after the stack's Undo: that pane is asked again for the row it showed
// before, while it is on screen and still shows what the press asked for. Focus stays where it was; nothing with Kin off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { politeText } from "../../state/announce";
import { columnSlots, type ShellLayout, type ViewItem } from "../../state/layout";
import { labKin, resetLabsForTest } from "../../state/labs";
import { kinGraph, kinThreadListed } from "../../state/rooms";
import { __resetRoomsForTests, roomsState } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, toasts, winW } from "../../state/store";
import { frameById } from "../bridge";
import { sidebarCommand } from "./commands";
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
// The Browser and Notes on screen, the Agent open as a hidden column.
const START: ShellLayout = { mode: 2, items: [v("b", B), v("nn", N), v("aa", A)] };
const cols = () => columnSlots(layout.value, layout.value.mode).map((c) => c?.id ?? "");
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const lastToast = () => must(toasts.value.at(-1), "toast");
const calls = () => vi.mocked(sidebarCommand).mock.calls;
const asks = () => calls().filter((c) => c[1] === "activate").map((c) => [c[0].id, c[3]]);
/** The thread of the tab in front ("Durable queues"), as the palette reads it. */
const threadList = () => kinThreadListed(kinGraph(sidebarEntries.value, roomsState.value.rooms), keyOf({ appId: B, id: "t2" }), false).list;
/** The apps answered: each pane now shows the row it was asked for. */
const shownAsAsked = (ids: readonly string[]) => {
  sidebarEntries.value = sidebarEntries.value.map((e) => (e.appId === B ? e : { ...e, state: { active: ids.includes(e.id) } }));
};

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

describe("The stack's Undo puts back what a pane showed", () => {
  it("asks the Notes pane on screen for the note it showed before, and focus stays on the stack's pane", async () => {
    expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(true);
    await flush();
    expect(cols()).toEqual(["b", "aa", "nn"]);
    expect(asks()).toEqual([["c1", "aa"], ["n1", "nn"]]);
    expect(focusedId.value).toBe("b");
    shownAsAsked(["c1", "n1"]);
    vi.mocked(sidebarCommand).mockClear();

    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(layout.value.items.map((i) => i.id)).toEqual(["b", "nn", "aa"]);
    expect(layout.value.mode).toBe(2);
    // Only the pane on screen again is asked, and only for its own row: the Agent is a hidden column again, so it is left.
    expect(asks()).toEqual([["n0", "nn"]]);
    expect(focusedId.value).toBe("b");
    expect(calls().some((c) => (c[2] as { action?: string } | undefined)?.action === `${KIN_UNSTACK_ACTION}g_k`)).toBe(true);
    expect(politeText.value).toBe("The stack was taken apart and the panes put back as they were. Its tabs are loose again.");
  });

  it("asks both panes again when they were already the columns on screen, with no layout change", async () => {
    const three: ShellLayout = { mode: 3, items: [v("b", B), v("aa", A), v("nn", N)] };
    layout.value = three;
    expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(true);
    await flush();
    expect(layout.value).toEqual(three);
    shownAsAsked(["c1", "n1"]);
    vi.mocked(sidebarCommand).mockClear();

    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(layout.value).toEqual(three);
    expect(asks()).toEqual([["c0", "aa"], ["n0", "nn"]]);
    expect(focusedId.value).toBe("b");
    expect(politeText.value).toBe("The stack was taken apart and the panes put back as they were. Its tabs are loose again.");
  });

  it("leaves a pane where the person picked another row since, and one whose earlier row is gone or private", async () => {
    const three: ShellLayout = { mode: 3, items: [v("b", B), v("aa", A), v("nn", N)] };
    layout.value = three;
    const OTHER: SbEntry = { appId: N, id: "n2", kind: "item", title: "Reading list", ownerInstance: "nn", lastActiveAt: 0 };
    sidebarEntries.value = [...ROWS, OTHER];
    expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(true);
    await flush();
    // The person picked "Reading list" in the Notes pane; the older chat was closed since.
    shownAsAsked(["c1", "n2"]);
    sidebarEntries.value = sidebarEntries.value.filter((e) => e.id !== "c0");
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(asks()).toEqual([]);
    expect(politeText.value).toBe("The stack was taken apart. Its tabs are loose again.");

    // A private note shown before is never asked for, and never noted.
    layout.value = three;
    sidebarEntries.value = ROWS.map((e) => (e.id === "n0" ? { ...e, private: true } : e.id === "c0" ? { ...e, state: { active: false } } : e));
    vi.mocked(sidebarCommand).mockClear();
    expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(true);
    await flush();
    shownAsAsked(["c1", "n1"]);
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "n0" ? { ...e, private: false } : e));
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(asks()).toEqual([]);
  });

  it("asks nothing again once the person changed the panes", async () => {
    expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(true);
    await flush();
    shownAsAsked(["c1", "n1"]);
    const changed: ShellLayout = { mode: 1, items: [v("nn", N), ...layout.value.items.filter((i) => i.id !== "nn")] };
    layout.value = changed;
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(layout.value).toEqual(changed);
    expect(asks()).toEqual([]);
  });

  it("does nothing with Kin off: no stack, no pane asked", async () => {
    labKin.value = false;
    expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(false);
    await flush();
    expect(calls()).toEqual([]);
    expect(layout.value).toEqual(START);
  });
});
