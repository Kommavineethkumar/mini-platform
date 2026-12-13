// @vitest-environment happy-dom
// Kin round one hundred and seventy-four: when the panes were already the ones on screen, Open beside (and "Open 3 side by
// side") changed no layout and only brought the rows forward, with no toast, so a pane of another app than the Browser that it
// asked to show another row could not be put back. Now such a press offers a toast with Undo, which asks each such pane, one at
// a time, for the row it showed before, with no layout change, while the panes are still the ones on screen. No toast when no
// pane showed another row; Browser panes are never asked this way; nothing with Kin off.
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
import { apps, focusedId, layout, toasts, winW } from "../../state/store";
import { frameById } from "../bridge";
import { sidebarCommand } from "./commands";
import { openKinBeside, openThreeBeside, threeBesideFor } from "./kinBeside";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const B = "dev.mini.browser";
const N = "dev.mini.notes";
const A = "dev.mini.agent";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// An Agent run in "Ring buffers chat" made "Queue notes". The Notes pane shows "Shopping list" and the Agent pane "Older chat",
// neither on this thread.
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "aa", lastActiveAt: 2 };
const OLD_CHAT: SbEntry = { appId: A, id: "c0", kind: "chat", title: "Older chat", ownerInstance: "aa", state: { active: true }, lastActiveAt: 0 };
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", from: [{ rel: "made", id: "c1", appId: A }], lastActiveAt: 3 };
const SHOPPING: SbEntry = { appId: N, id: "n0", kind: "item", title: "Shopping list", ownerInstance: "nn", state: { active: true }, lastActiveAt: 0 };
const ROWS: SbEntry[] = [NOTE, SHOPPING, CHAT, OLD_CHAT];
// The Agent and Notes panes already on screen in the order Open beside puts them (the chat, further back, on the left), and an
// Editor open as a hidden column.
const START: ShellLayout = { mode: 2, items: [v("aa", A), v("nn", N), v("e", "editor")] };
const cols = () => columnSlots(layout.value, layout.value.mode).map((c) => c?.id ?? "");
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const lastToast = () => must(toasts.value.at(-1), "toast");
const asks = () => vi.mocked(sidebarCommand).mock.calls.filter((c) => c[1] === "activate").map((c) => [c[0].id, c[3]]);
const relOf = (entry: SbEntry, dir: "from" | "to", rel: KinRelative["rel"] = "made", o: Partial<KinRelative> = {}): KinRelative =>
  ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null, depth: 1, ...o });
/** The apps answered: each pane of another app than the Browser now shows the row it was asked for. */
const shownAsAsked = (ids: readonly string[]) => {
  sidebarEntries.value = sidebarEntries.value.map((e) => (e.appId === B ? e : { ...e, state: { active: ids.includes(e.id) } }));
};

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

describe("Open beside on panes already on screen offers Undo for what they showed", () => {
  it("offers Undo, which asks both panes, one at a time, for the rows they showed before, with no layout change", async () => {
    expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(false);
    await flush();
    expect(layout.value).toBe(START);
    expect(asks()).toEqual([["c1", "aa"], ["n1", "nn"]]);
    expect(focusedId.value).toBe("nn");
    expect(toasts.value).toHaveLength(1);
    expect(lastToast().text).toBe("Ring buffers chat and Queue notes side by side.");
    expect(lastToast().action).toBe("Undo");
    shownAsAsked(["c1", "n1"]);
    vi.mocked(sidebarCommand).mockClear();

    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(layout.value).toBe(START);
    expect(asks()).toEqual([["c0", "aa"], ["n0", "nn"]]);
    expect(focusedId.value).toBe("nn");
    expect(politeText.value).toBe("The panes show what they showed before.");
  });

  it("offers no toast when each pane already showed its row, as before", async () => {
    shownAsAsked(["c1", "n1"]);
    expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(false);
    await flush();
    expect(layout.value).toBe(START);
    expect(toasts.value).toHaveLength(0);
    expect(asks()).toEqual([["c1", "aa"], ["n1", "nn"]]);
    expect(politeText.value).toBe("Ring buffers chat and Queue notes side by side.");

    // Only the Notes pane showed another note: the toast's Undo asks only that pane.
    sidebarEntries.value = ROWS.map((e) => (e.appId === A ? { ...e, state: { active: e.id === "c1" } } : e));
    vi.mocked(sidebarCommand).mockClear();
    expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(false);
    await flush();
    shownAsAsked(["c1", "n1"]);
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(asks()).toEqual([["n0", "nn"]]);
  });

  it("leaves a pane where the person picked another row since, and says so when nothing was asked", async () => {
    const OTHER: SbEntry = { appId: N, id: "n2", kind: "item", title: "Reading list", ownerInstance: "nn", lastActiveAt: 0 };
    const OTHER_CHAT: SbEntry = { appId: A, id: "c2", kind: "chat", title: "Third chat", ownerInstance: "aa", lastActiveAt: 0 };
    sidebarEntries.value = [...ROWS, OTHER, OTHER_CHAT];
    expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(false);
    await flush();
    // The person picked "Reading list" in the Notes pane: only the Agent pane is asked for its earlier chat.
    shownAsAsked(["c1", "n2"]);
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(asks()).toEqual([["c0", "aa"]]);

    // Both panes show something else now: nothing is asked, and the words say why.
    sidebarEntries.value = [...ROWS, OTHER, OTHER_CHAT];
    toasts.value = [];
    expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(false);
    await flush();
    shownAsAsked(["c2", "n2"]);
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(asks()).toEqual([]);
    expect(politeText.value).toBe("Nothing was put back, since the panes show other rows now.");
  });

  it("asks only the Notes pane beside a tab, never the Browser pane", async () => {
    const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b", lastActiveAt: 5 };
    const OLD_TAB: SbEntry = { appId: B, id: "t0", kind: "tab", title: "Old page", ownerInstance: "b", state: { active: true }, lastActiveAt: 1 };
    const CITES: SbEntry = { ...NOTE, from: [{ rel: "cites", id: "t1", appId: B }] };
    sidebarEntries.value = [CITES, SHOPPING, TAB, OLD_TAB];
    layout.value = { mode: 2, items: [v("b", B), v("nn", N), v("e", "editor")] };
    const start = layout.value;
    expect(openKinBeside(CITES, relOf(TAB, "from", "cites"))).toBe(false);
    await flush();
    expect(layout.value).toBe(start);
    expect(toasts.value).toHaveLength(1);
    shownAsAsked(["n1"]);
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(layout.value).toBe(start);
    expect(asks()).toEqual([["n0", "nn"]]);
  });

  it("offers the same after Open 3 side by side on three panes already on screen", async () => {
    const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 5 };
    sidebarEntries.value = [...ROWS, TAB];
    const thread = [relOf(TAB, "to", "found"), relOf(NOTE, "to", "made")];
    // The tab's Browser pane is here, so the tab can be one of the three; then the three panes are put on screen in their order.
    layout.value = { mode: 3, items: [v("aa", A), v("nn", N), v("b", B), v("e", "editor")] };
    const rows = must(threeBesideFor(CHAT, thread), "three");
    const paneOf: Record<string, string> = { c1: "aa", n1: "nn", t1: "b" };
    layout.value = { mode: 3, items: [...rows.map((e) => v(must(paneOf[e.id]), e.appId)), v("e", "editor")] };
    const start = layout.value;
    focusedId.value = "aa";
    expect(openThreeBeside(CHAT, thread)).toBe(false);
    await flush();
    expect(layout.value).toBe(start);
    expect(cols()).toEqual(rows.map((e) => paneOf[e.id]));
    expect(toasts.value).toHaveLength(1);
    shownAsAsked(["c1", "n1"]);
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(layout.value).toBe(start);
    // Each pane of another app is asked for its earlier row, in the order of the three; the Browser pane never is.
    const want = rows.flatMap((e) => (e.id === "c1" ? [["c0", "aa"]] : e.id === "n1" ? [["n0", "nn"]] : []));
    expect(asks()).toEqual(want);
    expect(focusedId.value).toBe("aa");
  });

  it("asks nothing once the panes changed, with Kin turned off before the Undo, or with Kin off at the press", async () => {
    expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(false);
    await flush();
    shownAsAsked(["c1", "n1"]);
    const changed: ShellLayout = { ...START, mode: 1 };
    layout.value = changed;
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(layout.value).toBe(changed);
    expect(asks()).toEqual([]);
    expect(politeText.value).toBe("The panes changed since, so nothing was put back.");

    // Kin turned off before the Undo: no pane is asked.
    layout.value = START;
    sidebarEntries.value = ROWS;
    toasts.value = [];
    expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(false);
    await flush();
    shownAsAsked(["c1", "n1"]);
    labKin.value = false;
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(asks()).toEqual([]);

    // Kin off at the press: nothing at all.
    sidebarEntries.value = ROWS;
    toasts.value = [];
    vi.mocked(sidebarCommand).mockClear();
    expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(false);
    await flush();
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([]);
    expect(toasts.value).toHaveLength(0);
    expect(layout.value).toBe(START);
  });
});
