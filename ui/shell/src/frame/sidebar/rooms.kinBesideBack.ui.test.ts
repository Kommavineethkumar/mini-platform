// @vitest-environment happy-dom
// Kin round one hundred and seventy-one: Open beside's own Undo, as the stack's did in round one hundred and sixty-eight, asks a
// pane of another app than the Browser that was open already, and that the press asked to show a row, for the row it showed
// before, while it is on screen and still shows what the press asked for. One pane at a time, focus back where it was;
// Browser panes keep their own path; nothing with Kin off.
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
import { apps, focusedId, layout, toasts, undoLayoutStep, winW } from "../../state/store";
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
// The Notes and Agent panes on screen, the Notes pane on the left; an Editor open as a hidden column.
const START: ShellLayout = { mode: 2, items: [v("nn", N), v("aa", A), v("e", "editor")] };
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

describe("Open beside's Undo puts back what a pane showed", () => {
  it("asks both panes, one at a time, for the rows they showed before, and focus goes back where it was", async () => {
    expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(true);
    await flush();
    expect(cols()).toEqual(["aa", "nn"]);
    expect(asks()).toEqual([["c1", "aa"], ["n1", "nn"]]);
    expect(focusedId.value).toBe("nn");
    shownAsAsked(["c1", "n1"]);
    vi.mocked(sidebarCommand).mockClear();

    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(layout.value).toEqual(START);
    expect(asks()).toEqual([["c0", "aa"], ["n0", "nn"]]);
    expect(focusedId.value).toBe("nn");
    expect(politeText.value).toBe("Panes put back as they were.");
  });

  it("leaves a pane where the person picked another row since, one whose earlier row is gone, and a private one", async () => {
    const OTHER: SbEntry = { appId: N, id: "n2", kind: "item", title: "Reading list", ownerInstance: "nn", lastActiveAt: 0 };
    sidebarEntries.value = [...ROWS, OTHER];
    expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(true);
    await flush();
    // The person picked "Reading list" in the Notes pane; the older chat was closed since.
    shownAsAsked(["c1", "n2"]);
    sidebarEntries.value = sidebarEntries.value.filter((e) => e.id !== "c0");
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(layout.value).toEqual(START);
    expect(asks()).toEqual([]);

    // A private note shown before is never noted, so never asked for, even once it is no longer private.
    sidebarEntries.value = ROWS.map((e) => (e.id === "n0" ? { ...e, private: true } : e));
    vi.mocked(sidebarCommand).mockClear();
    expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(true);
    await flush();
    shownAsAsked(["c1", "n1"]);
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "n0" ? { ...e, private: false } : e));
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(asks()).toEqual([["c0", "aa"]]);
  });

  it("asks only the other app's pane beside a tab, never the Browser pane", async () => {
    const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b", state: { active: true }, lastActiveAt: 5 };
    const OLD_TAB: SbEntry = { appId: B, id: "t0", kind: "tab", title: "Old page", ownerInstance: "b", lastActiveAt: 1 };
    const CITES: SbEntry = { ...NOTE, from: [{ rel: "cites", id: "t1", appId: B }] };
    sidebarEntries.value = [CITES, SHOPPING, TAB, OLD_TAB];
    layout.value = { mode: 2, items: [v("nn", N), v("e", "editor"), v("b", B)] };
    const start = layout.value;
    expect(openKinBeside(CITES, relOf(TAB, "from", "cites"))).toBe(true);
    await flush();
    expect(cols()).toEqual(["b", "nn"]);
    shownAsAsked(["n1"]);
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(layout.value).toEqual(start);
    expect(asks()).toEqual([["n0", "nn"]]);
  });

  it("asks the Notes pane after Open 3 side by side, from the toast's Undo and from Undo layout change once a tab moved", async () => {
    const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 5 };
    const TAB2: SbEntry = { appId: B, id: "t2", kind: "tab", title: "Durable queues", ownerInstance: "b", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 4 };
    // A chat, the tab its run found and the note it made: no tab moves.
    sidebarEntries.value = [...ROWS, TAB];
    layout.value = { mode: 2, items: [v("nn", N), v("e", "editor"), v("aa", A), v("b", B)] };
    const start = layout.value;
    focusedId.value = "aa";
    const thread = [relOf(TAB, "to", "found"), relOf(NOTE, "to", "made")];
    expect(must(threeBesideFor(CHAT, thread)).map((e) => e.id).sort()).toEqual(["c1", "n1", "t1"]);
    expect(openThreeBeside(CHAT, thread)).toBe(true);
    await flush();
    shownAsAsked(["c1", "n1"]);
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(layout.value).toEqual(start);
    // The Agent pane is a hidden column again, so it is left; the Browser pane is never asked this way.
    expect(asks()).toEqual([["n0", "nn"]]);
    expect(focusedId.value).toBe("aa");

    // Two tabs of one Browser view and the note: the left tab moves to a new Browser view, and the press keeps its record, so
    // Undo layout change, after the toast, asks the Notes pane too once the panes are put back.
    sidebarEntries.value = [...ROWS, TAB, TAB2];
    layout.value = { mode: 2, items: [v("nn", N), v("e", "editor"), v("b", B)] };
    const before = layout.value;
    vi.mocked(sidebarCommand).mockClear();
    const tabs = [relOf(TAB, "from", "cites"), relOf(TAB2, "from", "cites")];
    const CITES: SbEntry = { ...NOTE, from: [{ rel: "cites", id: "t1", appId: B }, { rel: "cites", id: "t2", appId: B }] };
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "n1" ? CITES : e));
    expect(must(threeBesideFor(CITES, tabs)).map((e) => e.id).sort()).toEqual(["n1", "t1", "t2"]);
    expect(openThreeBeside(CITES, tabs)).toBe(true);
    await flush();
    shownAsAsked(["n1"]);
    vi.mocked(sidebarCommand).mockClear();
    toasts.value = [];
    await act(async () => { await undoLayoutStep(); });
    await flush();
    expect(layout.value).toEqual(before);
    expect(asks()).toEqual([["n0", "nn"]]);
  });

  it("asks nothing once the person changed the panes, and nothing with Kin off", async () => {
    expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(true);
    await flush();
    shownAsAsked(["c1", "n1"]);
    const changed: ShellLayout = { mode: 1, items: [v("nn", N), ...layout.value.items.filter((i) => i.id !== "nn")] };
    layout.value = changed;
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(layout.value).toEqual(changed);
    expect(asks()).toEqual([]);

    // Kin turned off before the Undo: the panes go back, but no pane is asked.
    layout.value = START;
    sidebarEntries.value = ROWS;
    expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(true);
    await flush();
    shownAsAsked(["c1", "n1"]);
    labKin.value = false;
    vi.mocked(sidebarCommand).mockClear();
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    expect(layout.value).toEqual(START);
    expect(asks()).toEqual([]);

    // Kin off at the press: nothing at all.
    vi.mocked(sidebarCommand).mockClear();
    expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(false);
    await flush();
    expect(vi.mocked(sidebarCommand).mock.calls).toEqual([]);
    expect(layout.value).toEqual(START);
  });
});
