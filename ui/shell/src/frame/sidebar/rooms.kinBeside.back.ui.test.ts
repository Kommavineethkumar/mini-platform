// @vitest-environment happy-dom
// Consolidated Rooms sidebar UI suite (back, shown back, step back, stack beside, stack beside apart, stack beside back, stack beside step back) using roomsSidebarHarness.
import { politeText } from "../../state/announce";
import { labCustoms, labKin } from "../../state/labs";
import { columnSlots, type ShellLayout } from "../../state/layout";
import { kinGraph, kinThreadListed, type KinRelative, type Room } from "../../state/rooms";
import { roomsState } from "../../state/roomsStore";
import { sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, swapItems, toasts, undoLayoutStep, winW } from "../../state/store";
import { frameById } from "../bridge";
import { ROOMS_COMMANDS, ROOMS_PALETTE_COMMANDS, kinStackTarget } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { STACK_APART_BACK, STACK_PANES_BACK, openKinBeside, openThreeBeside, threeBesideFor } from "./kinBeside";
import { KIN_STACK_ACTION, KIN_UNSTACK_ACTION, makeKinStack } from "./kinStack";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useRoomsSidebarEnv, paneItem as v, mockSidebarApp as app, must, pressKey as press, lastToast } from "./roomsSidebar.fixture";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));

const env = useRoomsSidebarEnv();
const { draw, rowOf } = env;
beforeEach(() => { vi.mocked(sidebarCommand).mockClear(); vi.mocked(frameById).mockImplementation(() => ({}) as never); });
describe("Rooms · back", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const A = "dev.mini.agent";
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
    apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent")];
    sidebarEntries.value = ROWS;
    layout.value = START;
    focusedId.value = "nn";
    labKin.value = true;
    vi.mocked(sidebarCommand).mockReset();
    // Showing a row in a pane focuses that pane, as the real command does.
    vi.mocked(sidebarCommand).mockImplementation(async (_e, cmd, _extra, into) => { if (cmd === "activate" && into) focusedId.value = into; return null; });
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
  });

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
});

describe("Rooms · shown back", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const A = "dev.mini.agent";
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
    apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent")];
    sidebarEntries.value = ROWS;
    layout.value = START;
    focusedId.value = "nn";
    labKin.value = true;
    vi.mocked(sidebarCommand).mockReset();
    // Showing a row in a pane focuses that pane, as the real command does.
    vi.mocked(sidebarCommand).mockImplementation(async (_e, cmd, _extra, into) => { if (cmd === "activate" && into) focusedId.value = into; return null; });
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
  });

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
});

describe("Rooms · step back", () => {
  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const A = "dev.mini.agent";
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
    apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent")];
    sidebarEntries.value = ROWS;
    layout.value = START;
    focusedId.value = "nn";
    labKin.value = true;
    vi.mocked(sidebarCommand).mockReset();
    // Showing a row in a pane focuses that pane, as the real command does.
    vi.mocked(sidebarCommand).mockImplementation(async (_e, cmd, _extra, into) => { if (cmd === "activate" && into) focusedId.value = into; return null; });
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
  });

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
});

describe("Rooms · stack beside", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const A = "dev.mini.agent";
  const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ownerInstance: "b", ...extra });
  // The chat c1 found "Ring buffers"; "Durable queues" (in front) was opened from it; "Queue notes" cites "Durable queues".
  const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "aa", lastActiveAt: 1 };
  const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "cites", id: "t2", appId: B }], lastActiveAt: 2 };
  const ROWS: SbEntry[] = [
    tab("t1", { title: "Ring buffers", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 5 }),
    tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], state: { active: true }, lastActiveAt: 6 }),
    tab("t3", { title: "Backpressure", from: [{ rel: "opened", id: "t2" }], lastActiveAt: 3 }),
    NOTE,
    CHAT,
  ];
  // The Browser and the Editor on screen, the Agent open as a hidden column; no Notes pane yet.
  const START: ShellLayout = { mode: 2, items: [v("b", B), v("e", "editor"), v("aa", A)] };
  const cols = () => columnSlots(layout.value, layout.value.mode).map((c) => c?.id ?? "");

  beforeEach(() => {
    apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent")];
    sidebarEntries.value = ROWS;
    layout.value = START;
    focusedId.value = "b";
    labKin.value = true;
    vi.mocked(sidebarCommand).mockReset();
    vi.mocked(sidebarCommand).mockImplementation(async (_e, _cmd, extra) => ((extra as { action?: string } | undefined)?.action === KIN_STACK_ACTION ? { ok: true, groupId: "g_k", ids: ["t1", "t2", "t3"] } : null));
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
  });
  const rowOf = (id: string) => must(env.root.querySelector<HTMLElement>(`[data-entry="${B}\u001f${id}"]`), `row ${id}`);
  const stackBtn = () => env.root.querySelector<HTMLButtonElement>(".rm-kin-stack");
  const lastToast = () => must(toasts.value.at(-1), "toast");
  const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const paletteRow = () => must(ROOMS_PALETTE_COMMANDS.find((c) => c.name === "rooms.kinStack"), "rooms.kinStack");
  const calls = () => vi.mocked(sidebarCommand).mock.calls;

  describe("Stack a thread with its notes and chats beside it", () => {
    it("names what it gathers, on the thread's button and in the palette", () => {
      draw();
      press(must(rowOf("t2").querySelector(".sb-r"), "row button"), "k");
      expect(must(stackBtn(), "group button").textContent).toBe("Group 3 tabs, a note and a chat");
      expect(must(stackBtn(), "group button").getAttribute("aria-label")).toBe("Group 3 tabs, a note and a chat from this thread: the tabs in one group, with a note and a chat beside them");
      expect(paletteRow().title).toBe("Group 3 tabs, a note and a chat from this thread");
      sidebarEntries.value = ROWS.filter((e) => e !== CHAT);
      expect(paletteRow().title).toBe("Group 3 tabs and a note from this thread");
      // Nothing is sent or moved before the press.
      expect(calls()).toEqual([]);
      expect(layout.value).toEqual(START);
    });

    it("after the Browser made the stack, opens the chat and the note beside it, each pane asked for its own row", async () => {
      act(() => must(ROOMS_COMMANDS["rooms.kinStack"], "handler")());
      await flush();
      const [e, cmd, extra] = must(calls()[0], "group call");
      expect([e.id, cmd, extra]).toEqual(["t1", "action", { action: KIN_STACK_ACTION, with: ["t2", "t3"] }]);
      // The stack's Browser pane on the left, then the chat's own Agent pane, then a new Notes pane, in the thread's order.
      const [b, aa, nn] = cols();
      expect([layout.value.mode, b, aa]).toEqual([3, "b", "aa"]);
      const notesPane = must(layout.value.items.find((i) => i.id === nn), "notes pane");
      expect(notesPane.appId).toBe(N);
      expect(layout.value.items.some((i) => i.id === "e")).toBe(true);
      expect(focusedId.value).toBe("b");
      const shown = calls().filter((c) => c[1] === "activate").map((c) => [c[0].id, c[3]]);
      expect(shown).toEqual([["c1", "aa"], ["n1", nn]]);
      expect(politeText.value).toBe("Grouped 3 tabs from this thread, with a note and a chat beside them.");
      expect(lastToast()).toMatchObject({ action: "Undo", icon: "layers", ttl: 10_000 });

      // Undo: the stack is taken apart and the layout is as it was, so only the Notes pane it opened is closed.
      act(() => must(lastToast().onAction, "undo")());
      await flush();
      expect(layout.value.items.map((i) => i.id)).toEqual(["b", "e", "aa"]);
      expect(layout.value.mode).toBe(2);
      expect(layout.value.items.some((i) => i.appId === N)).toBe(false);
      const undo = must(calls().find((c) => (c[2] as { action?: string } | undefined)?.action?.startsWith(KIN_UNSTACK_ACTION)), "unstack");
      expect(undo[2]).toEqual({ action: `${KIN_UNSTACK_ACTION}g_k`, expect: ["t1", "t2", "t3"] });
    });

    it("leaves the panes alone on Undo once the person changed them, and still takes the stack apart", async () => {
      vi.mocked(sidebarCommand).mockImplementation(async (_e, _cmd, extra) => {
        const a = (extra as { action?: string } | undefined)?.action;
        return a === KIN_STACK_ACTION ? { ok: true, groupId: "g_k", ids: ["t1", "t2", "t3"] } : a?.startsWith(KIN_UNSTACK_ACTION) ? { ok: true } : null;
      });
      expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(true);
      await flush();
      const changed: ShellLayout = { mode: 1, items: [v("b", B), ...layout.value.items.filter((i) => i.id !== "b")] };
      layout.value = changed;
      act(() => must(lastToast().onAction, "undo")());
      await flush();
      expect(layout.value).toEqual(changed);
      expect(politeText.value).toBe("The tabs are ungrouped.");
    });

    it("never brings a private note or a chat walled in another Room, and takes one only when two columns fit", () => {
      sidebarEntries.value = ROWS.map((e) => (e === NOTE ? { ...e, private: true } : e));
      expect(must(kinStackTarget(), "plan").beside?.map((e) => e.id)).toEqual(["c1"]);
      expect(paletteRow().title).toBe("Group 3 tabs and a chat from this thread");

      // With Customs on, a chat kept in a Room is walled from this window (the hallway).
      sidebarEntries.value = ROWS;
      const room = { id: "rm_walled01", name: "Work", layout: {}, tabs: {}, members: [{ appId: A, id: "c1" }], focus: "c0", zoom: null, origin: "saved", pinned: false, visitedAt: 0, visits: [] } as unknown as Room;
      roomsState.value = { ...roomsState.value, rooms: [room] };
      labCustoms.value = true;
      expect(must(kinStackTarget(), "plan").beside?.map((e) => e.id)).toEqual(["n1"]);
      labCustoms.value = false;
      roomsState.value = { ...roomsState.value, rooms: [] };

      // A window with room for two panes: one comes along, the first on the thread.
      winW.value = 1150;
      expect(must(kinStackTarget(), "plan").beside?.map((e) => e.id)).toEqual(["c1"]);
      winW.value = 900;
      expect(must(kinStackTarget(), "plan").beside).toBeUndefined();
      expect(paletteRow().title).toBe("Group 3 tabs from this thread");
    });

    it("does nothing with Kin off: no offer, nothing sent, no pane opened", async () => {
      labKin.value = false;
      expect(kinStackTarget()).toBeNull();
      expect(paletteRow().available()).toBe(false);
      act(() => must(ROOMS_COMMANDS["rooms.kinStack"], "handler")());
      expect(await makeKinStack(must(ROWS[1], "t2"), threadList())).toBe(false);
      await flush();
      expect(calls()).toEqual([]);
      expect(layout.value).toEqual(START);
    });
  });

  /** The thread of the tab in front ("Durable queues"), as the palette reads it. */
  function threadList() {
    return kinThreadListed(kinGraph(sidebarEntries.value, roomsState.value.rooms), keyOf({ appId: B, id: "t2" }), false).list;
  }
});

describe("Rooms · stack beside apart", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const A = "dev.mini.agent";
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
    apps.value = [app(B, "Browser"), app(N, "Notes"), app(A, "Agent")];
    sidebarEntries.value = ROWS;
    layout.value = START;
    focusedId.value = "b";
    browserTakesApart = true;
    labKin.value = true;
    vi.mocked(sidebarCommand).mockReset();
    vi.mocked(sidebarCommand).mockImplementation(async (_e, cmd, extra, into) => {
      const a = (extra as { action?: string } | undefined)?.action;
      if (cmd === "activate" && into) focusedId.value = into;
      if (a === KIN_STACK_ACTION) return { ok: true, groupId: "g_k", ids: ["t1", "t2", "t3"] };
      return a?.startsWith(KIN_UNSTACK_ACTION) ? (browserTakesApart ? { ok: true } : null) : null;
    });
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
  });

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
      expect(politeText.value).toBe("The tabs were already ungrouped.");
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
});

describe("Rooms · stack beside back", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const A = "dev.mini.agent";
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
    apps.value = [app(B, "Browser"), app(N, "Notes"), app(A, "Agent")];
    sidebarEntries.value = ROWS;
    layout.value = START;
    focusedId.value = "b";
    labKin.value = true;
    vi.mocked(sidebarCommand).mockReset();
    vi.mocked(sidebarCommand).mockImplementation(async (_e, cmd, extra, into) => {
      const a = (extra as { action?: string } | undefined)?.action;
      // Showing a row focuses its pane, as the real command does.
      if (cmd === "activate" && into) focusedId.value = into;
      return a === KIN_STACK_ACTION ? { ok: true, groupId: "g_k", ids: ["t1", "t2", "t3"] } : a?.startsWith(KIN_UNSTACK_ACTION) ? { ok: true } : null;
    });
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
  });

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
      expect(politeText.value).toBe("The tabs are ungrouped, and the panes are back as they were.");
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
      expect(politeText.value).toBe("The tabs are ungrouped, and the panes are back as they were.");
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
      expect(politeText.value).toBe("The tabs are ungrouped.");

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
});

describe("Rooms · stack beside step back", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const A = "dev.mini.agent";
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
    apps.value = [app(B, "Browser"), app(N, "Notes"), app(A, "Agent")];
    sidebarEntries.value = ROWS;
    layout.value = START;
    focusedId.value = "b";
    labKin.value = true;
    vi.mocked(sidebarCommand).mockReset();
    vi.mocked(sidebarCommand).mockImplementation(async (_e, cmd, extra, into) => {
      const a = (extra as { action?: string } | undefined)?.action;
      // Showing a row focuses its pane, as the real command does.
      if (cmd === "activate" && into) focusedId.value = into;
      return a === KIN_STACK_ACTION ? { ok: true, groupId: "g_k", ids: ["t1", "t2", "t3"] } : a?.startsWith(KIN_UNSTACK_ACTION) ? { ok: true } : null;
    });
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
  });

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
});
