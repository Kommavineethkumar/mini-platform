// @vitest-environment happy-dom
// Consolidated Rooms sidebar UI suite (two apps, one app, two open apps, palette, three, three tab, three two tabs, label in name) using roomsSidebarHarness.
import { politeText } from "../../state/announce";
import { placeShown } from "../../state/gravityPlacePane";
import { sideBySideLabel, sideBySideTitle, sideBySideWords } from "../../state/kinThree";
import { labCustoms, labKin } from "../../state/labs";
import { columnSlots } from "../../state/layout";
import type { KinRelative } from "../../state/rooms";
import { kinShown, saveAsRoom } from "../../state/roomsStore";
import { buildCatalog, findActions } from "../../state/shortcutsModel";
import { now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, toasts, winW } from "../../state/store";
import { frameById } from "../bridge";
import { ROOMS_COMMANDS, ROOMS_PALETTE_COMMANDS, kinBesideTarget, kinBesideTitle, kinStackTarget, kinTarget } from "../roomsCommands";
import { sidebarCommand, sidebarQuery } from "./commands";
import { TAB_BACK_WAIT_MS, canOpenBeside, kinBesidePlan, openKinBeside, openKinBesidePlan, openThreeBeside, tabMovesFor, threeBesideFor } from "./kinBeside";
import { kinKept, kinNotKept } from "./kinReopen";
import { kinStackTitle, kinStackWords, stackLabel } from "./kinStack";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRoomsSidebarEnv, paneItem as v, mockSidebarApp as app, must, pressKey as press, shownPanes as shown, shownCols, lastToast, settle } from "./roomsSidebar.fixture";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null), sidebarQuery: vi.fn() }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));

const env = useRoomsSidebarEnv();
const { draw, rowOf, beside } = env;
beforeEach(() => { vi.mocked(sidebarCommand).mockClear(); vi.mocked(sidebarQuery).mockReset(); vi.mocked(frameById).mockImplementation(() => ({}) as never); });
describe("Rooms · two apps", () => {
  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const A = "dev.mini.agent";
  const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ownerInstance: "b", ...extra });
  const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "cites", id: "t1", appId: B }], lastActiveAt: 3 };
  const T1 = tab("t1", { title: "Ring buffers", state: { active: true }, lastActiveAt: 5 });
  const ROWS: SbEntry[] = [T1, NOTE, tab("t9", { title: "Lunch menu", lastActiveAt: 2 })];
  const START = { mode: 2 as const, items: [v("b", B), v("e", "editor")] };

  beforeEach(() => {
    apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent")];
    sidebarEntries.value = ROWS;
    layout.value = START;
    focusedId.value = "b";
    labKin.value = true;
    vi.mocked(sidebarCommand).mockClear();
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
  });
  const rowOf = (id: string, appId = B) => must(env.root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`));
  const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c]) => `${e.id}:${c}`);
  const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  const relOf = (entry: SbEntry, dir: "from" | "to") => ({ key: keyOf(entry), rel: "cites" as const, dir, entry, title: entry.title, private: false, room: null });

  describe("Open beside, across apps", () => {
    it("puts the tab and the note that cites it in two panes, tab on the left, and Undo puts the panes back", async () => {
      draw();
      press(must(rowOf("t1").querySelector(".sb-r")), "k");
      expect(beside().map((b) => b.getAttribute("aria-label"))).toEqual(["Open Queue notes beside this"]);
      act(() => must(beside()[0]).click());
      const cols = shown();
      expect(cols.map((c) => c.appId)).toEqual([B, N]);
      expect(cols[0]?.id).toBe("b");
      expect(layout.value.items.some((i) => i.id === "e")).toBe(true); // the Editor is a hidden column, not closed
      await settle();
      expect(calls()).toEqual(["t1:activate", "n1:activate"]);
      expect(focusedId.value).toBe("b"); // focus stays with the tab whose thread is shown
      expect(politeText.value).toBe("Ring buffers and Queue notes side by side.");
      expect(lastToast()).toMatchObject({ text: "Ring buffers and Queue notes side by side.", action: "Undo" });
      act(() => must(lastToast().onAction)());
      expect(shownCols()).toEqual(["b", "e"]);
      await settle();
      expect(politeText.value).toBe("Panes put back as they were.");
    });

    it("from the note's own thread, the tab it cites still goes on the left and focus stays on the note", async () => {
      // A note is a row in a room that has a Notes pane; its thread is pulled the same way there.
      expect(openKinBeside(NOTE, relOf(T1, "from"))).toBe(true);
      const cols = shown();
      expect(cols.map((c) => c.appId)).toEqual([B, N]);
      await settle();
      expect(focusedId.value).toBe(cols[1]?.id);
    });

    it("uses the pane that published the row, and a chat whose run found the tab goes on the left", async () => {
      const chat: SbEntry = { appId: A, id: "c1", kind: "item", title: "Ring buffers chat", ownerInstance: "a", lastActiveAt: 4 };
      const found = tab("t3", { title: "Found page", from: [{ rel: "found", id: "c1", appId: A }] });
      sidebarEntries.value = [chat, found];
      layout.value = { mode: 2, items: [v("b", B), v("e", "editor"), v("a", A)] };
      expect(openKinBeside(found, relOf(chat, "from"))).toBe(true);
      expect(shownCols()).toEqual(["a", "b"]);
      await settle();
      expect(calls()).toEqual(["t3:activate", "c1:activate"]);
      expect(focusedId.value).toBe("b");
    });

    it("when the two panes are already on screen, only brings the rows forward, with no layout change or toast", async () => {
      layout.value = { mode: 2, items: [v("b", B), v("nn", N)] };
      const before = layout.value;
      expect(openKinBeside(T1, relOf(NOTE, "to"))).toBe(false);
      expect(layout.value).toBe(before);
      expect(toasts.value).toHaveLength(0);
      await settle();
      expect(calls()).toEqual(["t1:activate", "n1:activate"]);
    });

    it("waits for a new pane's frame, and asks nothing once the panes changed meanwhile", async () => {
      vi.useFakeTimers();
      vi.mocked(frameById).mockImplementation(() => undefined);
      expect(openKinBeside(T1, relOf(NOTE, "to"))).toBe(true);
      await vi.advanceTimersByTimeAsync(200);
      expect(calls()).toEqual(["t1:activate"]);
      layout.value = { ...layout.value, mode: 1 };
      vi.mocked(frameById).mockImplementation(() => ({}) as never);
      await vi.advanceTimersByTimeAsync(200);
      expect(calls()).toEqual(["t1:activate"]);
    });

    it("is not offered for a private row, a session the app never published, with the lab off or too narrow", () => {
      const t1 = T1;
      expect(canOpenBeside(t1, { entry: NOTE, private: false })).toBe(true);
      expect(canOpenBeside(NOTE, { entry: t1, private: false })).toBe(true);
      expect(canOpenBeside(t1, { entry: { ...NOTE, private: true }, private: true })).toBe(false);
      expect(canOpenBeside(t1, { entry: { ...NOTE, redacted: true }, private: false })).toBe(false);
      expect(canOpenBeside({ ...t1, private: true }, { entry: NOTE, private: false })).toBe(false);
      expect(canOpenBeside(t1, { entry: { appId: "dev.mini.terminal", id: "pty:9", kind: "session", title: "zsh" }, private: false })).toBe(false);
      // Two rows of one app are offered since round seventy-six (rooms.kinBesideOneApp.ui.test.ts), and rows of two other apps
      // since round ninety-nine (rooms.kinBesideTwoApps.ui.test.ts).
      expect(canOpenBeside(NOTE, { entry: { appId: A, id: "c9", kind: "item", title: "Other chat" }, private: false })).toBe(true);
      apps.value = [app(B, "Browser"), { ...(app(N, "Notes") as object), enabled: false } as never];
      expect(canOpenBeside(t1, { entry: NOTE, private: false })).toBe(false);
      apps.value = [app(B, "Browser"), app(N, "Notes")];
      winW.value = 900;
      expect(canOpenBeside(t1, { entry: NOTE, private: false })).toBe(false);
      winW.value = 1400;
      labKin.value = false;
      expect(canOpenBeside(t1, { entry: NOTE, private: false })).toBe(false);
      expect(openKinBeside(t1, relOf(NOTE, "to"))).toBe(false);
      expect(layout.value).toBe(START);
    });
  });
});

describe("Rooms · one app", () => {
  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const A = "dev.mini.agent";
  // "Queue notes" (shown in the Notes pane now) cites "Durable queues", so "Durable queues" is further back on the thread.
  const OLD: SbEntry = { appId: N, id: "n2", kind: "item", title: "Durable queues", lastActiveAt: 2 };
  const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "cites", id: "n2", appId: N }], state: { active: true }, lastActiveAt: 3 };
  const ROWS: SbEntry[] = [NOTE, OLD];
  const START = { mode: 2 as const, items: [v("nn", N), v("e", "editor")] };

  beforeEach(() => {
    apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent")];
    sidebarEntries.value = ROWS;
    layout.value = START;
    focusedId.value = "nn";
    labKin.value = true;
    vi.mocked(sidebarCommand).mockClear();
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
  });
  /** Each ask as row id, command and the one pane it was sent to. */
  const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c, , into]) => `${e.id}:${c}@${into ?? "-"}`);
  const relOf = (entry: SbEntry, dir: "from" | "to") => ({ key: keyOf(entry), rel: "cites" as const, dir, entry, title: entry.title, private: false, room: null });

  describe("Open beside, two rows of one app", () => {
    it("puts a note and the note it cites in two Notes panes, the cited one on the left in a second view, and Undo puts the panes back", async () => {
      // A note is a row in a room that has a Notes pane; its thread is pulled there.
      saveAsRoom({ name: "Research" });
      const saved = layout.value;
      draw();
      press(must(rowOf("n1", N).querySelector(".sb-r")), "k");
      expect(beside().map((b) => b.getAttribute("aria-label"))).toEqual(["Open Durable queues beside this"]);
      act(() => must(beside()[0]).click());
      const cols = shown();
      expect(cols.map((c) => c.appId)).toEqual([N, N]);
      // The Notes pane keeps the note it shows; the cited note gets a new view of Notes on the left.
      expect(cols[1]?.id).toBe("nn");
      const fresh = must(cols[0]).id;
      expect(fresh).not.toBe("nn");
      expect(layout.value.items.some((i) => i.id === "e")).toBe(true); // the Editor is a hidden column, not closed
      await settle();
      expect(calls()).toEqual([`n2:activate@${fresh}`, "n1:activate@nn"]);
      expect(focusedId.value).toBe("nn"); // focus stays with the note whose thread is shown
      expect(politeText.value).toBe("Durable queues and Queue notes side by side.");
      expect(lastToast()).toMatchObject({ text: "Durable queues and Queue notes side by side.", action: "Undo", ttl: 10_000 });
      act(() => must(lastToast().onAction)());
      expect(layout.value).toEqual(saved);
      expect(shownCols()).toEqual(["nn", "e"]);
      expect(layout.value.items.some((i) => i.id === fresh)).toBe(false);
      await settle();
      expect(politeText.value).toBe("Panes put back as they were.");
    });

    it("uses the app's two open panes in their order before opening a new one", async () => {
      layout.value = { mode: 2, items: [v("e", "editor"), v("b", B), v("n_a", N), v("n_b", N)] };
      expect(openKinBeside(NOTE, relOf(OLD, "from"))).toBe(true);
      expect(shownCols()).toEqual(["n_a", "n_b"]);
      expect(layout.value.items.filter((i) => i.appId === N)).toHaveLength(2);
      await settle();
      expect(calls()).toEqual(["n2:activate@n_a", "n1:activate@n_b"]);
      expect(focusedId.value).toBe("n_b");
    });

    it("keeps a row in the pane that holds it: two Agent chats swap sides so the older one is on the left", async () => {
      const older: SbEntry = { appId: A, id: "c1", kind: "item", title: "Ring buffers chat", ownerInstance: "a2", lastActiveAt: 1 };
      const newer: SbEntry = { appId: A, id: "c2", kind: "item", title: "Queue chat", ownerInstance: "a1", from: [{ rel: "forked", id: "c1", appId: A }], lastActiveAt: 4 };
      sidebarEntries.value = [older, newer];
      layout.value = { mode: 2, items: [v("a1", A), v("a2", A)] };
      expect(openKinBeside(newer, relOf(older, "from"))).toBe(true);
      expect(shownCols()).toEqual(["a2", "a1"]);
      await settle();
      expect(calls()).toEqual(["c1:activate@a2", "c2:activate@a1"]);
      expect(focusedId.value).toBe("a1");
    });

    it("with Gravity, a note goes to the pane that says it shows it", async () => {
      layout.value = { mode: 2, items: [v("n_a", N), v("n_b", N)] };
      placeShown("n_b", N, "n2");
      expect(openKinBeside(NOTE, relOf(OLD, "from"))).toBe(true);
      expect(shownCols()).toEqual(["n_b", "n_a"]);
      await settle();
      expect(calls()).toEqual(["n2:activate@n_b", "n1:activate@n_a"]);
    });

    it("when the two panes are already on screen in that order, only brings the rows forward, with no layout change or toast", async () => {
      layout.value = { mode: 2, items: [v("n_a", N), v("n_b", N)] };
      const before = layout.value;
      expect(openKinBeside(NOTE, relOf(OLD, "from"))).toBe(false);
      expect(layout.value).toBe(before);
      expect(toasts.value).toHaveLength(0);
      await settle();
      expect(calls()).toEqual(["n2:activate@n_a", "n1:activate@n_b"]);
    });

    it("waits for the new pane's frame, and asks nothing once the panes changed meanwhile", async () => {
      vi.useFakeTimers();
      vi.mocked(frameById).mockImplementation(() => undefined);
      expect(openKinBeside(NOTE, relOf(OLD, "from"))).toBe(true);
      await vi.advanceTimersByTimeAsync(200);
      expect(calls()).toEqual([]);
      layout.value = { ...layout.value, mode: 1 };
      vi.mocked(frameById).mockImplementation(() => ({}) as never);
      await vi.advanceTimersByTimeAsync(200);
      expect(calls()).toEqual([]);
    });

    it("is not offered for a private or redacted row, an unpublished session, with the lab off or too narrow", () => {
      expect(canOpenBeside(NOTE, { entry: OLD, private: false })).toBe(true);
      expect(canOpenBeside(OLD, { entry: NOTE, private: false })).toBe(true);
      expect(canOpenBeside(NOTE, { entry: { ...OLD, private: true }, private: true })).toBe(false);
      expect(canOpenBeside(NOTE, { entry: { ...OLD, redacted: true }, private: false })).toBe(false);
      expect(canOpenBeside({ ...NOTE, redacted: true }, { entry: OLD, private: false })).toBe(false);
      const T = "dev.mini.terminal";
      apps.value = [...apps.value, app(T, "Terminal")];
      const pub: SbEntry = { appId: T, id: "pty:1", kind: "session", title: "zsh" };
      sidebarEntries.value = [...ROWS, pub];
      expect(canOpenBeside(pub, { entry: { appId: T, id: "pty:2", kind: "session", title: "bash" }, private: false })).toBe(false);
      // Two different apps are offered too since round ninety-nine (rooms.kinBesideTwoApps.ui.test.ts).
      expect(canOpenBeside(NOTE, { entry: { appId: A, id: "c1", kind: "item", title: "Chat" }, private: false })).toBe(true);
      apps.value = [app(B, "Browser"), { ...(app(N, "Notes") as object), enabled: false } as never];
      expect(canOpenBeside(NOTE, { entry: OLD, private: false })).toBe(false);
      apps.value = [app(N, "Notes")];
      expect(canOpenBeside(NOTE, { entry: OLD, private: false })).toBe(true); // the Browser is not needed for two notes
      winW.value = 900;
      expect(canOpenBeside(NOTE, { entry: OLD, private: false })).toBe(false);
      winW.value = 1400;
      labKin.value = false;
      expect(canOpenBeside(NOTE, { entry: OLD, private: false })).toBe(false);
      expect(openKinBeside(NOTE, relOf(OLD, "from"))).toBe(false);
      expect(layout.value).toBe(START);
    });
  });
});

describe("Rooms · two open apps", () => {
  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const A = "dev.mini.agent";
  const T = "dev.mini.terminal";
  // An Agent run in "Ring buffers chat" made "Queue notes", so the chat is further back on the note's thread.
  const CHAT: SbEntry = { appId: A, id: "c1", kind: "item", title: "Ring buffers chat", lastActiveAt: 2 };
  const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "made", id: "c1", appId: A }], state: { active: true }, lastActiveAt: 3 };
  const ROWS: SbEntry[] = [NOTE, CHAT];
  const START = { mode: 2 as const, items: [v("nn", N), v("e", "editor")] };

  beforeEach(() => {
    apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent"), app(T, "Terminal")];
    sidebarEntries.value = ROWS;
    layout.value = START;
    focusedId.value = "nn";
    labKin.value = true;
    vi.mocked(sidebarCommand).mockClear();
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
  });
  /** Each ask as row id, command and the one pane it was sent to. */
  const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c, , into]) => `${e.id}:${c}@${into ?? "-"}`);
  const relOf = (entry: SbEntry, dir: "from" | "to", rel: "made" | "opened" = "made") => ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null });

  describe("Open beside, rows of two other apps", () => {
    it("puts a note beside the chat that made it, the chat on the left in a new Agent pane, and Undo puts the panes back", async () => {
      // A note is a row in a room that has a Notes pane; its thread is pulled there.
      saveAsRoom({ name: "Research" });
      const saved = layout.value;
      draw();
      press(must(rowOf("n1", N).querySelector(".sb-r")), "k");
      expect(beside().map((b) => b.getAttribute("aria-label"))).toEqual(["Open Ring buffers chat beside this"]);
      act(() => must(beside()[0]).click());
      const cols = shown();
      expect(cols.map((c) => c.appId)).toEqual([A, N]);
      // The Notes pane keeps the note it shows; the chat gets a new view of the Agent on the left.
      expect(cols[1]?.id).toBe("nn");
      const fresh = must(cols[0]).id;
      expect(layout.value.items.some((i) => i.id === "e")).toBe(true); // the Editor is a hidden column, not closed
      await settle();
      expect(calls()).toEqual([`c1:activate@${fresh}`, "n1:activate@nn"]);
      expect(focusedId.value).toBe("nn"); // focus stays with the note whose thread is shown
      expect(politeText.value).toBe("Ring buffers chat and Queue notes side by side.");
      expect(lastToast()).toMatchObject({ text: "Ring buffers chat and Queue notes side by side.", action: "Undo", ttl: 10_000 });
      act(() => must(lastToast().onAction)());
      expect(layout.value).toEqual(saved);
      expect(shownCols()).toEqual(["nn", "e"]);
      expect(layout.value.items.some((i) => i.id === fresh)).toBe(false);
      await settle();
      expect(politeText.value).toBe("Panes put back as they were.");
    });

    it("uses the pane that published each row: a Terminal session beside the chat it was started from", async () => {
      const chat: SbEntry = { ...CHAT, ownerInstance: "a" };
      const pty: SbEntry = { appId: T, id: "pty:1", kind: "session", title: "zsh", ownerInstance: "t", from: [{ rel: "opened", id: "c1", appId: A }], lastActiveAt: 5 };
      sidebarEntries.value = [chat, pty];
      layout.value = { mode: 2, items: [v("e", "editor"), v("b", B), v("t", T), v("a", A)] };
      focusedId.value = "t";
      expect(openKinBeside(pty, relOf(chat, "from", "opened"))).toBe(true);
      expect(shownCols()).toEqual(["a", "t"]);
      expect(layout.value.items.filter((i) => i.appId === A || i.appId === T)).toHaveLength(2); // nothing new was opened
      await settle();
      expect(calls()).toEqual(["c1:activate@a", "pty:1:activate@t"]);
      expect(focusedId.value).toBe("t");
    });

    it("from the chat's own thread, the chat still goes on the left and focus stays on the chat", async () => {
      layout.value = { mode: 2, items: [v("nn", N), v("a1", A)] };
      expect(openKinBeside(CHAT, relOf(NOTE, "to"))).toBe(true);
      expect(shownCols()).toEqual(["a1", "nn"]);
      await settle();
      expect(calls()).toEqual(["c1:activate@a1", "n1:activate@nn"]);
      expect(focusedId.value).toBe("a1");
    });

    it("when the two panes are already on screen in that order, only brings the rows forward, with no layout change or toast", async () => {
      layout.value = { mode: 2, items: [v("a1", A), v("nn", N)] };
      const before = layout.value;
      expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(false);
      expect(layout.value).toBe(before);
      expect(toasts.value).toHaveLength(0);
      await settle();
      expect(calls()).toEqual(["c1:activate@a1", "n1:activate@nn"]);
      expect(politeText.value).toBe("Ring buffers chat and Queue notes side by side.");
    });

    it("waits for the new pane's frame, and asks nothing once the panes changed meanwhile", async () => {
      vi.useFakeTimers();
      vi.mocked(frameById).mockImplementation(() => undefined);
      expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(true);
      await vi.advanceTimersByTimeAsync(200);
      expect(calls()).toEqual([]);
      layout.value = { ...layout.value, mode: 1 };
      vi.mocked(frameById).mockImplementation(() => ({}) as never);
      await vi.advanceTimersByTimeAsync(200);
      expect(calls()).toEqual([]);
    });

    it("is not offered for a private or redacted row, an unpublished session, a disabled app, with the lab off or too narrow", () => {
      expect(canOpenBeside(NOTE, { entry: CHAT, private: false })).toBe(true);
      expect(canOpenBeside(CHAT, { entry: NOTE, private: false })).toBe(true);
      expect(canOpenBeside(NOTE, { entry: { ...CHAT, private: true }, private: true })).toBe(false);
      expect(canOpenBeside(NOTE, { entry: { ...CHAT, redacted: true }, private: false })).toBe(false);
      expect(canOpenBeside({ ...NOTE, private: true }, { entry: CHAT, private: false })).toBe(false);
      // A Terminal session that no view published (a pty: id with no row) has no pane to be shown in.
      expect(canOpenBeside(CHAT, { entry: { appId: T, id: "pty:9", kind: "session", title: "zsh" }, private: false })).toBe(false);
      apps.value = [app(N, "Notes"), { ...(app(A, "Agent") as object), enabled: false } as never];
      expect(canOpenBeside(NOTE, { entry: CHAT, private: false })).toBe(false);
      apps.value = [app(N, "Notes"), app(A, "Agent")];
      expect(canOpenBeside(NOTE, { entry: CHAT, private: false })).toBe(true); // the Browser is not needed
      winW.value = 900;
      expect(canOpenBeside(NOTE, { entry: CHAT, private: false })).toBe(false);
      winW.value = 1400;
      labKin.value = false;
      expect(canOpenBeside(NOTE, { entry: CHAT, private: false })).toBe(false);
      expect(openKinBeside(NOTE, relOf(CHAT, "from"))).toBe(false);
      expect(layout.value).toBe(START);
      expect(toasts.value).toHaveLength(0);
    });
  });
});

describe("Rooms · palette", () => {
  const N = "dev.mini.notes";
  const A = "dev.mini.agent";
  const T = "dev.mini.terminal";
  // An Agent run in "Ring buffers chat" made "Queue notes", and its "Open a terminal here" started "zsh" in the chat's folder.
  const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", state: { active: true }, lastActiveAt: 2 };
  const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", from: [{ rel: "made", id: "c1", appId: A }], lastActiveAt: 3 };
  const PTY: SbEntry = { appId: T, id: "pty:1", kind: "session", title: "zsh", ownerInstance: "t", from: [{ rel: "opened", id: "c1", appId: A }], lastActiveAt: 4 };
  // The chat and an Editor on screen; Notes and the Terminal open as hidden columns.
  const START = { mode: 2 as const, items: [v("a", A), v("e", "editor"), v("nn", N), v("t", T)] };

  beforeEach(() => {
    apps.value = [app("dev.mini.browser", "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent"), app(T, "Terminal")];
    sidebarEntries.value = [CHAT, NOTE, PTY];
    layout.value = START;
    focusedId.value = "a";
    labKin.value = true;
    vi.mocked(sidebarCommand).mockClear();
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
  });

  const cmd = () => must(ROOMS_PALETTE_COMMANDS.find((c) => c.name === "rooms.kinBeside"), "rooms.kinBeside");
  const run = () => act(() => must(ROOMS_COMMANDS["rooms.kinBeside"], "rooms.kinBeside handler")());
  const shownCols = () => columnSlots(layout.value, layout.value.mode).map((i) => i?.id ?? "");
  const lastToast = () => must(toasts.value.at(-1), "a toast");
  /** Each ask as row id, command and the one pane it was sent to. */
  const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c, , into]) => `${e.id}:${c}@${into ?? "-"}`);
  const relOf = (entry: SbEntry, dir: "from" | "to", rel: "made" | "opened" = "made", o: Partial<KinRelative> = {}): KinRelative =>
    ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null, depth: 1, ...o });

  describe("Open side by side from the palette", () => {
    it("offers three for the chat in front, by name, without pulling its thread", () => {
      expect(kinShown.value).toBeNull();
      expect(kinTarget()).toBe(keyOf(CHAT));
      expect(cmd().available()).toBe(true);
      expect(cmd().title).toBe("Open 3 side by side from this thread");
      expect(cmd().sub).toBe("Ring buffers chat, zsh and Queue notes, each in a pane of its own, with Undo");
      expect(cmd().icon).toBe("beside");
      // Plain words in front; the old name stays a search word.
      expect(cmd().title.toLowerCase()).not.toContain("kin");
      expect(cmd().keywords).toContain("kin");
      expect(must(kinBesideTarget(), "plan").rows.map((e) => e.id)).toEqual(["c1", "pty:1", "n1"]);
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    });

    it("closes the palette and does what the thread's Open 3 side by side does, with the same toast and Undo", async () => {
      paletteOpen.value = true;
      run();
      expect(paletteOpen.value).toBe(false);
      // Each row in the pane that published it, the chat on the left; nothing closed, and the thread stays as it was.
      expect(shownCols()).toEqual(["a", "t", "nn"]);
      expect(layout.value.items.map((i) => i.id).sort()).toEqual(["a", "e", "nn", "t"]);
      expect(kinShown.value).toBeNull();
      await settle();
      expect(calls()).toEqual(["c1:activate@a", "pty:1:activate@t", "n1:activate@nn"]);
      expect(focusedId.value).toBe("a");
      expect(lastToast()).toMatchObject({ text: "Ring buffers chat, zsh and Queue notes side by side.", action: "Undo", ttl: 10_000 });
      act(() => must(lastToast().onAction, "undo")());
      expect(layout.value).toEqual(START);
      await settle();
      expect(politeText.value).toBe("Panes put back as they were.");
    });

    it("offers two when only one relative can go beside: the note in front opens beside the chat that made it", async () => {
      sidebarEntries.value = [{ ...CHAT, state: {} }, { ...NOTE, state: { active: true } }, PTY];
      focusedId.value = "nn";
      layout.value = { mode: 2, items: [v("nn", N), v("e", "editor"), v("a", A)] };
      expect(cmd().title).toBe("Open 2 side by side from this thread");
      expect(cmd().sub).toBe("Ring buffers chat and Queue notes, each in a pane of its own, with Undo");
      run();
      // The chat, further back on the thread, on the left.
      expect(shownCols()).toEqual(["a", "nn"]);
      await settle();
      expect(calls()).toEqual(["c1:activate@a", "n1:activate@nn"]);
      expect(focusedId.value).toBe("nn");
      expect(lastToast()).toMatchObject({ text: "Ring buffers chat and Queue notes side by side.", action: "Undo" });
    });

    it("offers two when the window has room for two panes only, and picks the nearest relative", () => {
      winW.value = 1200;
      const plan = must(kinBesidePlan(CHAT, [relOf(NOTE, "to", "made", { depth: 2 }), relOf(PTY, "to", "opened")]), "plan");
      expect(plan.kind).toBe("two");
      expect(plan.rows.map((e) => e.id)).toEqual(["c1", "pty:1"]);
      // A tie goes to the relative the thread lists first.
      expect(must(kinBesidePlan(CHAT, [relOf(NOTE, "to"), relOf(PTY, "to", "opened")]), "plan").rows.map((e) => e.id)).toEqual(["c1", "n1"]);
      // From the chat in front, through the palette.
      expect(cmd().title).toBe("Open 2 side by side from this thread");
    });

    it("never picks a relative walled in another Room with Customs on, a private one or one no view published", () => {
      winW.value = 1200;
      const away = { id: "r9", name: "Elsewhere" } as KinRelative["room"];
      labCustoms.value = true;
      expect(must(kinBesidePlan(CHAT, [relOf(NOTE, "to", "made", { room: away }), relOf(PTY, "to", "opened")]), "plan").rows.map((e) => e.id)).toEqual(["c1", "pty:1"]);
      expect(kinBesidePlan(CHAT, [relOf(NOTE, "to", "made", { room: away })])).toBeNull();
      labCustoms.value = false;
      expect(kinBesidePlan(CHAT, [relOf(NOTE, "to", "made", { private: true })])).toBeNull();
      expect(kinBesidePlan(CHAT, [relOf({ ...PTY, id: "pty:9" }, "to", "opened")])).toBeNull();
      expect(kinBesidePlan({ ...CHAT, private: true }, [relOf(NOTE, "to")])).toBeNull();
    });

    it("is not offered with the lab off, a private row in front, no kin or another sidebar layout, and a key run then changes nothing", async () => {
      const off = async (said: string) => {
        politeText.value = "";
        expect(kinBesideTarget()).toBeNull();
        expect(cmd().available()).toBe(false);
        expect(cmd().title).toBe("Open this thread side by side");
        run();
        expect(layout.value).toBe(START);
        expect(toasts.value).toHaveLength(0);
        expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
        await settle();
        expect(politeText.value).toBe(said);
      };
      const nothing = "Nothing related to what is in front can open side by side here.";
      labKin.value = false;
      await off(""); // with the lab off, a recorded key says nothing about it
      labKin.value = true;

      sidebarEntries.value = [{ ...CHAT, private: true }, NOTE, PTY];
      await off(nothing);

      sidebarEntries.value = [CHAT];
      await off(nothing);

      sidebarEntries.value = [CHAT, NOTE, PTY];
      setSidebarLayout("browser", "window");
      await off(nothing);
    });

    it("can be found by search and given a key in Settings › General › Shortcuts", () => {
      const catalog = buildCatalog(ROOMS_PALETTE_COMMANDS, (n) => n in ROOMS_COMMANDS, []);
      const row = must(catalog.find((e) => e.cmd === "rooms.kinBeside"), "catalog row");
      expect(row.title).toBe("Open 3 side by side from this thread");
      expect(findActions(catalog, "side by side").map((e) => e.cmd)).toContain("rooms.kinBeside");
      expect(findActions(catalog, "related panes").map((e) => e.cmd)).toContain("rooms.kinBeside");
    });
  });
});

describe("Rooms · three", () => {
  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const A = "dev.mini.agent";
  const T = "dev.mini.terminal";
  // An Agent run in "Ring buffers chat" made "Queue notes", and its "Open a terminal here" started "zsh" in the chat's folder.
  const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", state: { active: true }, lastActiveAt: 2 };
  const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", from: [{ rel: "made", id: "c1", appId: A }], lastActiveAt: 3 };
  const PTY: SbEntry = { appId: T, id: "pty:1", kind: "session", title: "zsh", ownerInstance: "t", from: [{ rel: "opened", id: "c1", appId: A }], lastActiveAt: 4 };
  const ROWS: SbEntry[] = [CHAT, NOTE, PTY];
  // The chat and an Editor on screen; Notes and the Terminal open as hidden columns.
  const START = { mode: 2 as const, items: [v("a", A), v("e", "editor"), v("nn", N), v("t", T)] };

  beforeEach(() => {
    apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent"), app(T, "Terminal")];
    sidebarEntries.value = ROWS;
    layout.value = START;
    focusedId.value = "a";
    labKin.value = true;
    vi.mocked(sidebarCommand).mockClear();
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
  });
  const shownCols = () => columnSlots(layout.value, layout.value.mode).map((i) => i?.id ?? "");
  const three = () => env.root.querySelector<HTMLButtonElement>(".rm-kin-three");
  /** Each ask as row id, command and the one pane it was sent to. */
  const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c, , into]) => `${e.id}:${c}@${into ?? "-"}`);
  const relOf = (entry: SbEntry, dir: "from" | "to", rel: "made" | "opened" = "made", o: Partial<KinRelative> = {}): KinRelative =>
    ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null, depth: 1, ...o });
  /** The chat's thread: the note its run made and the shell started from it. */
  const CHAT_THREAD = () => [relOf(NOTE, "to"), relOf(PTY, "to", "opened")];

  describe("Open 3 side by side", () => {
    it("puts a chat, its note and its shell in three panes from the chat's thread, and Undo puts the panes back", async () => {
      saveAsRoom({ name: "Research" });
      const saved = layout.value;
      draw();
      press(must(rowOf("c1", A).querySelector(".sb-r")), "k");
      const btn = must(three());
      expect(btn.textContent).toBe("Open 3 side by side");
      // The thread's order: the chat, then what came from it, newest first (the shell, then the note).
      expect(btn.getAttribute("aria-label")).toBe("Open 3 side by side from this thread: Ring buffers chat, zsh and Queue notes");
      act(() => btn.click());
      // Each row in the pane that published it, the chat on the left; nothing new was opened and nothing closed.
      expect(shownCols()).toEqual(["a", "t", "nn"]);
      expect(layout.value.items.map((i) => i.id).sort()).toEqual(["a", "e", "nn", "t"]);
      await settle();
      expect(calls()).toEqual(["c1:activate@a", "pty:1:activate@t", "n1:activate@nn"]);
      expect(focusedId.value).toBe("a"); // focus stays with the chat whose thread is shown
      expect(politeText.value).toBe("Ring buffers chat, zsh and Queue notes side by side.");
      expect(lastToast()).toMatchObject({ text: "Ring buffers chat, zsh and Queue notes side by side.", action: "Undo", ttl: 10_000 });
      // The button stays, so the keyboard does not fall to the page.
      expect(three()?.isConnected).toBe(true);
      act(() => must(lastToast().onAction)());
      expect(layout.value).toEqual(saved);
      expect(shownCols()).toEqual(["a", "e"]);
      await settle();
      expect(politeText.value).toBe("Panes put back as they were.");
    });

    it("opens a new view of an app with no pane here, and keeps the panes that hold the others", async () => {
      sidebarEntries.value = [{ ...CHAT, ownerInstance: undefined }, NOTE, PTY];
      const chat = must(sidebarEntries.value[0]);
      layout.value = { mode: 2, items: [v("nn", N), v("t", T)] };
      focusedId.value = "nn";
      expect(openThreeBeside(chat, CHAT_THREAD())).toBe(true);
      const cols = shownCols();
      expect(cols.slice(1)).toEqual(["nn", "t"]);
      const fresh = must(cols[0]);
      expect(layout.value.items.find((i) => i.id === fresh)?.appId).toBe(A);
      await settle();
      expect(calls()).toEqual([`c1:activate@${fresh}`, "n1:activate@nn", "pty:1:activate@t"]);
      expect(focusedId.value).toBe(fresh);
    });

    it("gives two rows of one app two panes: a chat with two notes", async () => {
      const older: SbEntry = { ...NOTE, id: "n2", title: "Older notes", ownerInstance: undefined };
      sidebarEntries.value = [CHAT, NOTE, older];
      layout.value = { mode: 2, items: [v("a", A), v("nn", N), v("n9", N)] };
      expect(openThreeBeside(CHAT, [relOf(NOTE, "to"), relOf(older, "to")])).toBe(true);
      expect(shownCols()).toEqual(["a", "nn", "n9"]);
      await settle();
      expect(calls()).toEqual(["c1:activate@a", "n1:activate@nn", "n2:activate@n9"]);
    });

    it("when the three panes are already on screen in that order, only brings the rows forward, with no layout change or toast", async () => {
      layout.value = { mode: 3, items: [v("a", A), v("nn", N), v("t", T)] };
      const before = layout.value;
      expect(openThreeBeside(CHAT, CHAT_THREAD())).toBe(false);
      expect(layout.value).toBe(before);
      expect(toasts.value).toHaveLength(0);
      await settle();
      expect(calls()).toEqual(["c1:activate@a", "n1:activate@nn", "pty:1:activate@t"]);
      expect(politeText.value).toBe("Ring buffers chat, Queue notes and zsh side by side.");
    });

    it("asks nothing once the panes changed meanwhile, and Undo then changes nothing", async () => {
      vi.useFakeTimers();
      vi.mocked(frameById).mockImplementation(() => undefined);
      expect(openThreeBeside(CHAT, CHAT_THREAD())).toBe(true);
      await vi.advanceTimersByTimeAsync(200);
      expect(calls()).toEqual([]);
      const moved = { ...layout.value, mode: 1 as const };
      layout.value = moved;
      vi.mocked(frameById).mockImplementation(() => ({}) as never);
      await vi.advanceTimersByTimeAsync(200);
      expect(calls()).toEqual([]);
      act(() => must(lastToast().onAction)());
      expect(layout.value).toBe(moved);
      await vi.advanceTimersByTimeAsync(50);
      expect(politeText.value).toBe("The panes changed since, so nothing was put back.");
    });

    it("is not offered from a thread with only two such rows, or for a tab no Browser pane here holds", () => {
      // The note's thread lists the chat only (the shell is the chat's, a sibling, not on the note's thread).
      expect(threeBesideFor(NOTE, [relOf(CHAT, "from")])).toBeNull();
      // Its Browser view "b" is not in this window (a tab in a Browser pane here can be one: rooms.kinBesideThreeTab.ui.test.ts).
      const tab: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b" };
      expect(threeBesideFor(CHAT, [relOf(NOTE, "to"), relOf(tab, "to", "opened")])).toBeNull();
      expect(threeBesideFor(tab, [relOf(CHAT, "from"), relOf(NOTE, "to")])).toBeNull();
    });

    it("is not offered for a private, redacted or unpublished row, a turned-off app, a walled row, too narrow or with the lab off", () => {
      expect(threeBesideFor(CHAT, CHAT_THREAD())?.map((e) => e.id)).toEqual(["c1", "n1", "pty:1"]);
      expect(threeBesideFor(CHAT, [relOf(NOTE, "to"), relOf(PTY, "to", "opened", { private: true })])).toBeNull();
      expect(threeBesideFor(CHAT, [relOf(NOTE, "to"), relOf({ ...PTY, redacted: true }, "to", "opened")])).toBeNull();
      expect(threeBesideFor({ ...CHAT, private: true }, CHAT_THREAD())).toBeNull();
      // A Terminal session that no view published has no pane to be shown in.
      expect(threeBesideFor(CHAT, [relOf(NOTE, "to"), relOf({ ...PTY, id: "pty:9" }, "to", "opened")])).toBeNull();
      apps.value = [app(N, "Notes"), app(A, "Agent"), { ...(app(T, "Terminal") as object), enabled: false } as never];
      expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
      apps.value = [app(N, "Notes"), app(A, "Agent"), app(T, "Terminal")];
      expect(threeBesideFor(CHAT, CHAT_THREAD())).not.toBeNull(); // the Browser is not needed
      // With Customs on, a relative in another Room than this window's is walled off.
      labCustoms.value = true;
      const away = { id: "r9", name: "Elsewhere" } as KinRelative["room"];
      expect(threeBesideFor(CHAT, [relOf(NOTE, "to"), relOf(PTY, "to", "opened", { room: away })])).toBeNull();
      labCustoms.value = false;
      expect(threeBesideFor(CHAT, [relOf(NOTE, "to"), relOf(PTY, "to", "opened", { room: away })])).not.toBeNull();
      winW.value = 1200; // room for two panes only
      expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
      winW.value = 1400;
      labKin.value = false;
      expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
      expect(openThreeBeside(CHAT, CHAT_THREAD())).toBe(false);
      expect(layout.value).toBe(START);
      expect(toasts.value).toHaveLength(0);
    });

    it("draws no button on a thread with two such rows", () => {
      sidebarEntries.value = [CHAT, NOTE];
      saveAsRoom({ name: "Research" });
      draw();
      press(must(rowOf("c1", A).querySelector(".sb-r")), "k");
      expect(env.root.querySelector(".rm-kin")).not.toBeNull();
      expect(three()).toBeNull();
      // The per-row Open beside is still there for the two.
      expect(env.root.querySelectorAll(".rm-kin-beside")).toHaveLength(1);
    });
  });
});

describe("Rooms · three tab", () => {
  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const A = "dev.mini.agent";
  const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
  // An Agent run in "Ring buffers chat" found the page "Ring buffers" (a tab in Browser view "b") and made "Queue notes".
  const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", state: { active: true }, lastActiveAt: 2 };
  const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 5 };
  const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", from: [{ rel: "made", id: "c1", appId: A }], lastActiveAt: 3 };
  // The chat and an Editor on screen; the Browser and Notes open as hidden columns.
  const START = { mode: 2 as const, items: [v("a", A), v("e", "editor"), v("b", B), v("nn", N)] };

  beforeEach(() => {
    apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent")];
    sidebarEntries.value = [CHAT, TAB, NOTE];
    layout.value = START;
    focusedId.value = "a";
    labKin.value = true;
    vi.mocked(sidebarCommand).mockClear();
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
  });
  const shownCols = () => columnSlots(layout.value, layout.value.mode).map((i) => i?.id ?? "");
  const three = () => env.root.querySelector<HTMLButtonElement>(".rm-kin-three");
  /** Each ask as row id, command and the one pane it was sent to. */
  const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c, , into]) => `${e.id}:${c}@${into ?? "-"}`);
  const relOf = (entry: SbEntry, dir: "from" | "to", rel: KinRelative["rel"] = "made", o: Partial<KinRelative> = {}): KinRelative =>
    ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null, depth: 1, ...o });
  /** The chat's thread: the tab its run found and the note it made. */
  const CHAT_THREAD = () => [relOf(TAB, "to", "found"), relOf(NOTE, "to")];
  const ids = (rows: SbEntry[] | null) => rows?.map((e) => e.id) ?? null;

  describe("Open 3 side by side with a Browser tab", () => {
    it("puts a chat, the tab its run found and the note it made in three panes, the tab in its own Browser pane, with Undo", async () => {
      saveAsRoom({ name: "Research" });
      const saved = layout.value;
      draw();
      press(must(rowOf("c1", A).querySelector(".sb-r")), "k");
      const btn = must(three());
      expect(btn.textContent).toBe("Open 3 side by side");
      // The thread's order: the chat, then what came from it, newest first (the tab, then the note).
      expect(btn.getAttribute("aria-label")).toBe("Open 3 side by side from this thread: Ring buffers chat, Ring buffers and Queue notes");
      act(() => btn.click());
      // The tab in the Browser pane that holds it; nothing new was opened and nothing closed.
      expect(shownCols()).toEqual(["a", "b", "nn"]);
      expect(layout.value.items.map((i) => i.id).sort()).toEqual(["a", "b", "e", "nn"]);
      await settle();
      expect(calls()).toEqual(["c1:activate@a", "t1:activate@b", "n1:activate@nn"]);
      expect(focusedId.value).toBe("a"); // focus stays with the chat whose thread is shown
      expect(politeText.value).toBe("Ring buffers chat, Ring buffers and Queue notes side by side.");
      expect(lastToast()).toMatchObject({ text: "Ring buffers chat, Ring buffers and Queue notes side by side.", action: "Undo", ttl: 10_000 });
      expect(three()?.isConnected).toBe(true);
      act(() => must(lastToast().onAction)());
      expect(layout.value).toEqual(saved);
      expect(shownCols()).toEqual(["a", "e"]);
    });

    it("from the tab's own thread: the chat that found it, the tab and the note that cites it, focus on the tab's pane", async () => {
      const cites: SbEntry = { ...NOTE, id: "n2", title: "Ring buffer notes", from: [{ rel: "cites", id: "t1", appId: B }] };
      sidebarEntries.value = [CHAT, TAB, cites];
      focusedId.value = "b";
      const list = [relOf(CHAT, "from", "found"), relOf(cites, "to", "cites")];
      expect(ids(threeBesideFor(TAB, list))).toEqual(["c1", "t1", "n2"]);
      expect(openThreeBeside(TAB, list)).toBe(true);
      expect(shownCols()).toEqual(["a", "b", "nn"]);
      await settle();
      expect(calls()).toEqual(["c1:activate@a", "t1:activate@b", "n2:activate@nn"]);
      expect(focusedId.value).toBe("b");
    });

    it("takes the nearest of two tabs found beside a note, and both tabs when the rest are tabs", () => {
      const TAB2: SbEntry = { ...TAB, id: "t2", title: "Durable queues", lastActiveAt: 6 };
      sidebarEntries.value = [CHAT, TAB, TAB2, NOTE];
      const list = [relOf(TAB2, "to", "found"), relOf(TAB, "to", "found"), relOf(NOTE, "to", "made", { depth: 2 })];
      expect(ids(threeBesideFor(CHAT, list))).toEqual(["c1", "t2", "n1"]);
      // Since round one hundred and eleven two tabs may be among the three (rooms.kinBesideThreeTwoTabs.ui.test.ts).
      expect(ids(threeBesideFor(CHAT, [relOf(TAB2, "to", "found"), relOf(TAB, "to", "found")]))).toEqual(["c1", "t2", "t1"]);
    });

    it("when the three panes are already on screen in that order, only brings the rows forward", async () => {
      layout.value = { mode: 3, items: [v("a", A), v("b", B), v("nn", N)] };
      const before = layout.value;
      expect(openThreeBeside(CHAT, CHAT_THREAD())).toBe(false);
      expect(layout.value).toBe(before);
      expect(toasts.value).toHaveLength(0);
      await settle();
      expect(calls()).toEqual(["c1:activate@a", "t1:activate@b", "n1:activate@nn"]);
    });

    it("is not offered for a tab no Browser pane here holds, a private or redacted tab, the Browser turned off, too narrow or the lab off", () => {
      expect(ids(threeBesideFor(CHAT, CHAT_THREAD()))).toEqual(["c1", "t1", "n1"]);
      // A tab whose Browser view is in another window, or that names none: a new Browser view would not hold it.
      expect(threeBesideFor(CHAT, [relOf({ ...TAB, ownerInstance: "b9" }, "to", "found"), relOf(NOTE, "to")])).toBeNull();
      expect(threeBesideFor(CHAT, [relOf({ ...TAB, ownerInstance: undefined }, "to", "found"), relOf(NOTE, "to")])).toBeNull();
      // A Browser whose only view cannot be a column (it lives in the sidebar panel): not offered.
      apps.value = [{ ...(app(B, "Browser") as object), manifest: { name: "Browser", capabilities: [], views: [{ id: "main", title: "Browser", slots: ["sidebar-panel"] }] } } as never, app(N, "Notes"), app(A, "Agent")];
      layout.value = { mode: 2, items: [v("a", A), v("nn", N), v("b", B, "sidebar-panel")] };
      expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
      apps.value = [app(B, "Browser"), app(N, "Notes"), app(A, "Agent")];
      layout.value = START;
      expect(threeBesideFor(CHAT, [relOf(TAB, "to", "found", { private: true }), relOf(NOTE, "to")])).toBeNull();
      expect(threeBesideFor(CHAT, [relOf({ ...TAB, private: true }, "to", "found"), relOf(NOTE, "to")])).toBeNull();
      expect(threeBesideFor(CHAT, [relOf({ ...TAB, redacted: true }, "to", "found"), relOf(NOTE, "to")])).toBeNull();
      expect(threeBesideFor({ ...TAB, private: true }, [relOf(CHAT, "from", "found"), relOf(NOTE, "to", "cites")])).toBeNull();
      // A row of another app that only calls itself a tab is not the Browser's.
      expect(threeBesideFor(CHAT, [relOf({ ...TAB, appId: N, ownerInstance: "nn" }, "to", "found"), relOf(NOTE, "to")])).toBeNull();
      apps.value = [app(B, "Browser", false), app(N, "Notes"), app(A, "Agent")];
      expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
      apps.value = [app(B, "Browser"), app(N, "Notes"), app(A, "Agent")];
      winW.value = 1200; // room for two panes only
      expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
      winW.value = 1400;
      labKin.value = false;
      expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
      expect(openThreeBeside(CHAT, CHAT_THREAD())).toBe(false);
      expect(layout.value).toBe(START);
      expect(toasts.value).toHaveLength(0);
    });

    it("is what the palette's side by side offers for the chat in front", () => {
      const plan = kinBesidePlan(CHAT, CHAT_THREAD());
      expect(plan?.kind).toBe("three");
      expect(ids(plan?.rows ?? null)).toEqual(["c1", "t1", "n1"]);
    });
  });
});

describe("Rooms · three two tabs", () => {
  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const A = "dev.mini.agent";
  const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
  // An Agent run in "Ring buffers chat" found two pages, "Ring buffers" and "Durable queues", both tabs of Browser view "b".
  const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", state: { active: true }, lastActiveAt: 2 };
  const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 5 };
  const TAB2: SbEntry = { appId: B, id: "t2", kind: "tab", title: "Durable queues", ownerInstance: "b", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 4 };
  const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", from: [{ rel: "cites", id: "t1", appId: B }], lastActiveAt: 3 };
  // The chat and an Editor on screen; the Browser open as a hidden column.
  const START = { mode: 2 as const, items: [v("a", A), v("e", "editor"), v("b", B)] };

  beforeEach(() => {
    apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent")];
    sidebarEntries.value = [CHAT, TAB, TAB2];
    layout.value = START;
    focusedId.value = "a";
    labKin.value = true;
    vi.mocked(sidebarCommand).mockClear();
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
  });
  const shownCols = () => columnSlots(layout.value, layout.value.mode).map((i) => i?.id ?? "");
  const three = () => env.root.querySelector<HTMLButtonElement>(".rm-kin-three");
  /** Each ask as row id, command and the one pane it was sent to. */
  const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c, , into]) => `${e.id}:${c}@${into ?? "-"}`);
  const relOf = (entry: SbEntry, dir: "from" | "to", rel: KinRelative["rel"] = "found", o: Partial<KinRelative> = {}): KinRelative =>
    ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null, depth: 1, ...o });
  /** The chat's thread: the two pages its run found. */
  const CHAT_THREAD = () => [relOf(TAB, "to"), relOf(TAB2, "to")];
  const ids = (rows: SbEntry[] | null) => rows?.map((e) => e.id) ?? null;
  /** The views this press added to the layout. */
  const added = () => layout.value.items.filter((i) => !START.items.some((s) => s.id === i.id));

  describe("Open 3 side by side with two Browser tabs", () => {
    it("moves the left of two tabs one Browser pane holds to a new Browser pane, says so, and Undo puts the panes back", async () => {
      saveAsRoom({ name: "Research" });
      const saved = layout.value;
      draw();
      press(must(rowOf("c1", A).querySelector(".sb-r")), "k");
      const btn = must(three());
      expect(btn.textContent).toBe("Open 3 side by side");
      const names = must(btn.getAttribute("aria-label")).replace(/^Open 3 side by side from this thread: /, "");
      const rows = must(threeBesideFor(CHAT, CHAT_THREAD()));
      expect(rows.map((e) => e.id).sort()).toEqual(["c1", "t1", "t2"]);
      const [, left, right] = rows as [SbEntry, SbEntry, SbEntry];
      expect(names).toBe(`Ring buffers chat, ${left.title} and ${right.title}`);
      // The tooltip says which tab moves; the spoken name stays short.
      expect(btn.title).toBe(`Open 3 side by side from this thread: ${names}. ${left.title} moves to a new Browser pane`);
      act(() => btn.click());
      // One new Browser view, taking the left tab over from view "b"; "b" keeps the right tab; nothing closed.
      const [fresh] = added();
      expect(added()).toHaveLength(1);
      expect(fresh).toMatchObject({ appId: B, viewId: "main", slot: "pane", params: { tabId: left.id, adoptFrom: "b", moveTab: true } });
      expect(shownCols()).toEqual(["a", must(fresh).id, "b"]);
      expect(layout.value.items.map((i) => i.id)).toEqual(expect.arrayContaining(["a", "b", "e"]));
      await settle();
      // The moving tab is not asked (its new view shows it); the tab that stays is brought forward in "b".
      expect(calls()).toEqual(["c1:activate@a", `${right.id}:activate@b`]);
      expect(vi.mocked(sidebarCommand).mock.calls.some(([, c]) => c === "close")).toBe(false);
      expect(focusedId.value).toBe("a");
      const words = `Ring buffers chat, ${left.title} and ${right.title} side by side. ${left.title} moved to a new Browser pane.`;
      expect(politeText.value).toBe(words);
      expect(lastToast()).toMatchObject({ text: words, action: "Undo", ttl: 10_000 });
      // With the shared pane's frame not up, nothing can be sent to it: the panes go back at once and Undo says so.
      act(() => must(lastToast().onAction)());
      expect(layout.value).toEqual(saved);
      await settle();
      expect(politeText.value).toBe(`Panes put back as they were. ${left.title} could not be moved back, so the Browser keeps it open where it can.`);
    });

    it("from a tab's own thread: the tab it was opened from moves out of the shared pane, the row keeps it and focus", async () => {
      const opened: SbEntry = { ...TAB2, from: [{ rel: "opened", id: "t1" }] };
      const note: SbEntry = { ...NOTE };
      sidebarEntries.value = [TAB, opened, note];
      layout.value = { mode: 2, items: [v("b", B), v("e", "editor"), v("nn", N)] };
      focusedId.value = "b";
      // TAB2 was opened from TAB; pulling TAB2's thread lists TAB back and the note that cites TAB further on.
      const list = [relOf(TAB, "from", "opened"), relOf(note, "to", "cites", { depth: 2 })];
      const rows = must(threeBesideFor(opened, list));
      expect(ids(rows)).toEqual(["t1", "t2", "n1"]);
      expect(tabMovesFor(rows)?.id).toBe("t1");
      expect(openThreeBeside(opened, list)).toBe(true);
      const fresh = must(layout.value.items.find((i) => !["b", "e", "nn"].includes(i.id)));
      expect(fresh.params).toEqual({ tabId: "t1", adoptFrom: "b", moveTab: true });
      expect(shownCols()).toEqual([fresh.id, "b", "nn"]);
      await settle();
      expect(calls()).toEqual(["t2:activate@b", "n1:activate@nn"]);
      expect(focusedId.value).toBe("b");
    });

    it("keeps each tab's own Browser pane when two panes here hold them, and opens no new view", async () => {
      const other: SbEntry = { ...TAB2, ownerInstance: "b2" };
      sidebarEntries.value = [CHAT, TAB, other];
      layout.value = { mode: 2, items: [v("a", A), v("e", "editor"), v("b", B), v("b2", B)] };
      const list = [relOf(TAB, "to"), relOf(other, "to")];
      const rows = must(threeBesideFor(CHAT, list));
      expect(tabMovesFor(rows)).toBeNull();
      expect(openThreeBeside(CHAT, list)).toBe(true);
      expect(layout.value.items.map((i) => i.id).sort()).toEqual(["a", "b", "b2", "e"]);
      const want = rows.map((e) => (e.id === "c1" ? "a" : e.id === "t1" ? "b" : "b2"));
      expect(shownCols()).toEqual(want);
      expect(lastToast().text).toBe(`Ring buffers chat, ${rows[1]?.title} and ${rows[2]?.title} side by side.`);
      await settle();
      expect(calls()).toEqual(want.map((p, i) => `${rows[i]?.id}:activate@${p}`));
    });

    it("takes two tabs beside the chat, and is never a tab no Browser pane here holds, too narrow or with the lab off", () => {
      const TAB3: SbEntry = { ...TAB, id: "t3", title: "Ring buffers, part 3" };
      // Round one hundred and thirty-eight: three tabs may now be the three (rooms.kinThreeTabs.ui.test.ts).
      expect(ids(threeBesideFor(TAB, [relOf(TAB2, "from", "opened"), relOf(TAB3, "to", "opened")]))).toEqual(["t2", "t1", "t3"]);
      expect(threeBesideFor(CHAT, [relOf(TAB, "to"), relOf(TAB2, "to"), relOf(TAB3, "to")])?.filter((e) => e.kind === "tab")).toHaveLength(2);
      // The second tab's Browser view is in another window: no three, so nothing moves.
      expect(threeBesideFor(CHAT, [relOf(TAB, "to"), relOf({ ...TAB2, ownerInstance: "b9" }, "to")])).toBeNull();
      expect(threeBesideFor(CHAT, [relOf(TAB, "to"), relOf({ ...TAB2, private: true }, "to")])).toBeNull();
      winW.value = 1200;
      expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
      winW.value = 1400;
      labKin.value = false;
      expect(threeBesideFor(CHAT, CHAT_THREAD())).toBeNull();
      expect(openThreeBeside(CHAT, CHAT_THREAD())).toBe(false);
      expect(layout.value).toBe(START);
      expect(toasts.value).toHaveLength(0);
    });

    it("is what the palette's side by side offers and does for the chat in front", () => {
      const plan = kinBesidePlan(CHAT, CHAT_THREAD());
      expect(plan?.kind).toBe("three");
      expect(ids(plan?.rows ?? null)?.sort()).toEqual(["c1", "t1", "t2"]);
      expect(openKinBesidePlan(CHAT, CHAT_THREAD())).toBe(true);
      expect(added()).toHaveLength(1);
      expect(added()[0]?.params).toMatchObject({ adoptFrom: "b", moveTab: true });
    });
  });

  // Round one hundred and seventeen: the toast's Undo brings the moved tab back into the Browser pane it left.
  describe("Undo after two Browser tabs were put side by side", () => {
    /** What the shell posted to Browser view "b" (its frame is up; the others' frames are there but not ready). */
    let sent: { type?: string; name?: string; args?: Record<string, unknown> }[] = [];
    beforeEach(() => {
      sent = [];
      vi.mocked(frameById).mockImplementation(((id: string) => (id === "b" ? { ready: true, win: { postMessage: (m: never) => sent.push(m) } } : {})) as never);
    });
    afterEach(() => { vi.useRealTimers(); });
    /** The Browser says which view holds a tab now (its row's owner), as it does once a take-over is done. */
    const heldBy = (id: string, owner: string) => { sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === id ? { ...e, ownerInstance: owner } : e)); };
    const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    /** Press "Open 3 side by side" from the chat's thread, with `frontOf` the tab view "b" shows in front. */
    function pressThree(frontOf: "moves" | "stays") {
      const rows = must(threeBesideFor(CHAT, CHAT_THREAD()));
      const moves = must(tabMovesFor(rows));
      const stays = must(rows.find((e) => e.kind === "tab" && e !== moves));
      const front = frontOf === "moves" ? moves : stays;
      sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === front.id ? { ...e, state: { active: true } } : e));
      const saved = layout.value;
      expect(openThreeBeside(CHAT, CHAT_THREAD())).toBe(true);
      const fresh = must(added()[0]);
      // The new view takes the tab over.
      heldBy(moves.id, fresh.id);
      return { moves, stays, fresh, saved };
    }

    it("sends the tab back to the pane it left, brings the front tab forward there, then puts the panes back", async () => {
      const { moves, stays, fresh, saved } = pressThree("stays");
      act(() => must(lastToast().onAction)());
      // A second press while it waits sends nothing more.
      act(() => must(lastToast().onAction)());
      // The same take-over params a tab drop sends, now from the new view, then the tab that was in front; both only to "b".
      expect(sent.map((m) => m.args?.params)).toEqual([{ tabId: moves.id, adoptFrom: fresh.id, moveTab: true }, { tabId: stays.id }]);
      expect(sent.every((m) => m.type === "command" && m.name === "view.params")).toBe(true);
      // The panes stay until the Browser says the tab is back, so the new view does not close before it lets the tab go.
      expect(shownCols()).toEqual(["a", fresh.id, "b"]);
      heldBy(moves.id, "b");
      await act(() => wait(120));
      expect(layout.value).toEqual(saved);
      expect(politeText.value).toBe(`Panes put back as they were. ${moves.title} is back in its Browser pane.`);
      // Nothing was asked by a row press, so focus and the other panes are as before.
      expect(vi.mocked(sidebarCommand).mock.calls.filter(([e]) => e.id === moves.id)).toHaveLength(0);
    });

    it("sends only the tab when it was the one in front", async () => {
      const { moves, fresh, saved } = pressThree("moves");
      act(() => must(lastToast().onAction)());
      expect(sent.map((m) => m.args?.params)).toEqual([{ tabId: moves.id, adoptFrom: fresh.id, moveTab: true }]);
      heldBy(moves.id, "b");
      await act(() => wait(120));
      expect(layout.value).toEqual(saved);
    });

    it("puts the panes back anyway when the tab does not come back in time, and says so", async () => {
      const { moves, saved } = pressThree("stays");
      vi.useFakeTimers();
      act(() => must(lastToast().onAction)());
      await vi.advanceTimersByTimeAsync(TAB_BACK_WAIT_MS - 100);
      expect(layout.value).not.toEqual(saved);
      await vi.advanceTimersByTimeAsync(200);
      expect(layout.value).toEqual(saved);
      expect(politeText.value).toBe(`Panes put back as they were. ${moves.title} did not come back in time, so the Browser keeps it open where it can.`);
    });

    it("does not put the panes back when they changed while it waited, but says the tab is back", async () => {
      const { moves, fresh } = pressThree("stays");
      act(() => must(lastToast().onAction)());
      const changed = { ...layout.value, mode: 2 as const };
      layout.value = changed;
      heldBy(moves.id, "b");
      await act(() => wait(120));
      expect(layout.value).toBe(changed);
      expect(layout.value.items.some((i) => i.id === fresh.id)).toBe(true);
      expect(politeText.value).toBe(`${moves.title} is back in its Browser pane. The panes changed since, so they were not put back.`);
    });

    it("sends nothing when the panes changed before Undo, and is as before when no tab moved", async () => {
      pressThree("stays");
      layout.value = { ...layout.value, mode: 2 };
      act(() => must(lastToast().onAction)());
      expect(sent).toHaveLength(0);
      await settle();
      expect(politeText.value).toBe("The panes changed since, so nothing was put back.");
      // Two tabs in two Browser panes: nothing moved, so Undo only puts the panes back.
      const other: SbEntry = { ...TAB2, ownerInstance: "b2" };
      sidebarEntries.value = [CHAT, TAB, other];
      layout.value = { mode: 2, items: [v("a", A), v("e", "editor"), v("b", B), v("b2", B)] };
      const saved = layout.value;
      expect(openThreeBeside(CHAT, [relOf(TAB, "to"), relOf(other, "to")])).toBe(true);
      act(() => must(lastToast().onAction)());
      expect(sent).toHaveLength(0);
      expect(layout.value).toEqual(saved);
      await settle();
      expect(politeText.value).toBe("Panes put back as they were.");
    });
  });
});

describe("Rooms · label in name", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const A = "dev.mini.agent";
  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const T = "dev.mini.terminal";
  const NOW = 1_800_000_000_000;
  const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ownerInstance: "b", ...extra });

  beforeEach(() => {
    labKin.value = true;
    kinNotKept.value = new Set();
    kinKept.value = null;
    vi.mocked(sidebarCommand).mockReset();
    vi.mocked(sidebarQuery).mockReset();
    vi.mocked(frameById).mockImplementation(() => ({}) as never);
  });
  const pull = (e: SbEntry) => act(() => { kinShown.value = keyOf(e); });
  const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
  /** One animation frame, inside act: the thread moves the keyboard a frame after a press. */
  const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
  /** Every button on the pulled thread whose words are drawn: its name must start with them (WCAG 2.5.3). */
  const wordedButtons = () => [...must(env.root.querySelector(".rm-kin"), "thread").querySelectorAll<HTMLButtonElement>("button")].filter((b) => (b.textContent ?? "").trim() && !b.classList.contains("rm-kin-item"));

  describe("Stack N tabs: named by the words it shows", () => {
    const ROWS: SbEntry[] = [
      tab("t1", { title: "Ring buffers", lastActiveAt: 5 }),
      tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], state: { active: true }, lastActiveAt: 4 }),
      tab("t3", { title: "Backpressure", from: [{ rel: "opened", id: "t2" }], lastActiveAt: 3 }),
    ];
    beforeEach(() => {
      apps.value = [app(B, "Browser")];
      sidebarEntries.value = ROWS;
      layout.value = { mode: 1, items: [v("b", B)] };
      focusedId.value = "b";
    });

    it("starts its name with its visible words, reads the same as its tooltip, and the palette row starts the same way", () => {
      draw();
      pull(must(ROWS[1]));
      const btn = must(env.root.querySelector<HTMLButtonElement>(".rm-kin-stack"), "group button");
      const shown = (btn.textContent ?? "").trim();
      const name = must(btn.getAttribute("aria-label"));
      expect(shown).toBe("Group 3 tabs");
      expect(name).toBe("Group 3 tabs from this thread");
      expect(name.startsWith(shown)).toBe(true);
      expect(btn.title).toBe(name);
      // The palette's row for the same act, for the same row in front, is the same phrase.
      const target = must(kinStackTarget(), "group target");
      const row = must(ROOMS_PALETTE_COMMANDS.find((c) => c.name === "rooms.kinStack"), "palette row");
      expect(row.title).toBe(kinStackTitle(target));
      expect(row.title).toBe(name);
      for (const b of wordedButtons()) expect(must(b.getAttribute("aria-label")).startsWith((b.textContent ?? "").trim())).toBe(true);
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    });

    it("says where notes and chats go after the words it shows, never the old wording", () => {
      const note: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes" };
      const chat: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat" };
      const tabs = [must(ROWS[0]), must(ROWS[1]), must(ROWS[2])];
      const plan = { anchor: must(ROWS[0]), tabs, left: 0, beside: [note, chat] };
      const words = kinStackWords(plan);
      expect(words.startsWith(stackLabel(plan))).toBe(true);
      expect(words).toBe("Group 3 tabs, a note and a chat from this thread: the tabs in one group, with a note and a chat beside them");
      expect(words).not.toContain("Make a group");
      expect(kinStackWords({ anchor: must(ROWS[0]), tabs, left: 0 })).toBe("Group 3 tabs from this thread");
    });

    it("offers nothing with the lab off", () => {
      labKin.value = false;
      draw();
      pull(must(ROWS[1]));
      expect(env.root.querySelector(".rm-kin")).toBeNull();
      expect(kinStackTarget()).toBeNull();
    });
  });

  describe("Open 3 side by side: named by the words it shows", () => {
    // An Agent run in "Ring buffers chat" made "Queue notes", and "zsh" was started from the chat's folder.
    const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", state: { active: true }, lastActiveAt: 2 };
    const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", from: [{ rel: "made", id: "c1", appId: A }], lastActiveAt: 3 };
    const PTY: SbEntry = { appId: T, id: "pty:1", kind: "session", title: "zsh", ownerInstance: "t", from: [{ rel: "opened", id: "c1", appId: A }], lastActiveAt: 4 };
    beforeEach(() => {
      apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent"), app(T, "Terminal")];
      sidebarEntries.value = [CHAT, NOTE, PTY];
      layout.value = { mode: 2, items: [v("a", A), v("e", "editor"), v("nn", N), v("t", T)] };
      focusedId.value = "a";
    });

    it("starts its name with its visible words, then names the three; its tooltip starts with that name", () => {
      saveAsRoom({ name: "Research" });
      draw();
      pull(CHAT);
      const btn = must(env.root.querySelector<HTMLButtonElement>(".rm-kin-three"), "three button");
      const shown = (btn.textContent ?? "").trim();
      const name = must(btn.getAttribute("aria-label"));
      expect(shown).toBe(sideBySideLabel(3));
      expect(name).toBe("Open 3 side by side from this thread: Ring buffers chat, zsh and Queue notes");
      expect(name.startsWith(shown)).toBe(true);
      expect(btn.title.startsWith(name)).toBe(true);
      // The palette's row for that act starts with the same words, from the same place.
      const rows = [CHAT, PTY, NOTE];
      expect(kinBesideTitle({ kind: "three", rows })).toBe(sideBySideTitle(3));
      expect(name).toBe(sideBySideWords(rows));
      expect(name.startsWith(kinBesideTitle({ kind: "three", rows }))).toBe(true);
      for (const b of wordedButtons()) expect(must(b.getAttribute("aria-label")).startsWith((b.textContent ?? "").trim())).toBe(true);
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    });
  });

  describe("a cited page's button: named as its tooltip reads", () => {
    const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", lastActiveAt: NOW - 100 };
    const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: "https://www.example.com/queues/durable", parentId: "c1", lastActiveAt: NOW - 200, from: [{ rel: "found", id: "c1" }] };
    beforeEach(() => {
      apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes")];
      sidebarEntries.value = [CHAT, PAGE];
      now.value = NOW;
      layout.value = { mode: 2, items: [v("a", A), v("n", N)] };
      focusedId.value = "a";
    });

    it("says its site in its name as its tooltip does, and every icon button on the line is named exactly by its tooltip", () => {
      saveAsRoom({ name: "Research" });
      draw();
      pull(CHAT);
      const btn = must(env.root.querySelector<HTMLButtonElement>(".rm-kin-page"), "page button");
      expect(btn.title).toBe("Open Durable queues in the Browser (example.com)");
      expect(btn.getAttribute("aria-label")).toBe(btn.title);
      for (const b of env.root.querySelectorAll<HTMLButtonElement>(".rm-kin-beside")) expect(b.getAttribute("aria-label")).toBe(b.title);
    });
  });

  describe("a second Reopen while one is under way keeps the keyboard where it is", () => {
    // A note citing two tabs that are both closed now: its thread has two closed Browser tabs, each with Reopen.
    const ROWS: SbEntry[] = [tab("t2", { title: "Durable queues", state: { active: true }, lastActiveAt: 4 })];
    const note: SbEntry = { appId: N, id: "n1", kind: "item", title: "Ring buffer notes", lastActiveAt: 9, from: [{ rel: "cites", id: "t0", appId: B }, { rel: "cites", id: "t1", appId: B }] };
    const reopenBtns = () => [...env.root.querySelectorAll<HTMLButtonElement>(".rm-kin-reopen")];
    const itemOf = (btn: Element) => must(btn.closest("li")?.querySelector<HTMLElement>(".rm-kin-item"), "item");
    const pressBtn = (btn: HTMLButtonElement) => act(() => { btn.focus(); btn.click(); });
    beforeEach(() => {
      apps.value = [app(B, "Browser"), app(N, "Notes")];
      sidebarEntries.value = [...ROWS, note];
      layout.value = { mode: 2, items: [v("b", B), v("n", N)] };
      focusedId.value = "b";
      saveAsRoom({ name: "Research" });
      vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, kept: ["t0", "t1"] });
    });

    it("leaves the keyboard on the second Reopen, which stays, and the first one's answer does not take it away", async () => {
      let done: (v: unknown) => void = () => {};
      vi.mocked(sidebarCommand).mockImplementationOnce(() => new Promise((r) => { done = r; }));
      draw();
      pull(note);
      await flush();
      const [first, second] = reopenBtns();
      pressBtn(must(first, "first reopen"));
      pressBtn(must(second, "second reopen"));
      await flush();
      await frame();
      expect(politeText.value.startsWith("Still reopening")).toBe(true);
      expect(reopenBtns()).toContain(second);
      expect(document.activeElement).toBe(second);
      // Only the first press asked the Browser.
      expect(vi.mocked(sidebarCommand)).toHaveBeenCalledTimes(1);

      // The first one is reopened: its own move waits for its button, and the keyboard was moved away from it, so it stays.
      done({ ok: true, ids: ["t0"], undo: "kin:reclose:1" });
      await flush();
      await frame();
      expect(document.activeElement).toBe(second);
    });

    it("the same press pressed again while it is under way keeps the keyboard on it; a refusal that takes it away moves it to its line", async () => {
      let done: (v: unknown) => void = () => {};
      vi.mocked(sidebarCommand).mockImplementationOnce(() => new Promise((r) => { done = r; }));
      draw();
      pull(note);
      await flush();
      const btn = must(reopenBtns()[0], "reopen");
      const item = itemOf(btn);
      pressBtn(btn);
      pressBtn(btn);
      await flush();
      await frame();
      expect(btn.isConnected).toBe(true);
      expect(document.activeElement).toBe(btn);

      // The Browser no longer keeps it: the button goes, and the keyboard goes to its line, not the page.
      done(null);
      await flush();
      await frame();
      expect(btn.isConnected).toBe(false);
      expect(document.activeElement).toBe(item);
    });
  });
});
