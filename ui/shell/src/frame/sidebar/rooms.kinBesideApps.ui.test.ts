// @vitest-environment happy-dom
// Kin crosses apps (sidebar.html#kin, "Open app & split panes"): from a pulled thread, "Open beside" also puts an open tab and
// an open row of another app on its thread (the note that cites it, the chat whose run found it) in two panes, on the
// person's press, with Undo. The app is asked to show the row once its pane's frame is up, and focus stays with the row.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { columnSlots, type ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, sidebarSheet, toasts, winW } from "../../state/store";
import { frameById } from "../bridge";
import { sidebarCommand } from "./commands";
import { canOpenBeside, openKinBeside } from "./kinBeside";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const A = "dev.mini.agent";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ownerInstance: "b", ...extra });
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "cites", id: "t1", appId: B }], lastActiveAt: 3 };
const T1 = tab("t1", { title: "Ring buffers", state: { active: true }, lastActiveAt: 5 });
const ROWS: SbEntry[] = [T1, NOTE, tab("t9", { title: "Lunch menu", lastActiveAt: 2 })];
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const START = { mode: 2 as const, items: [v("b", B), v("e", "editor")] };

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent")];
  sidebarEntries.value = ROWS;
  folded.value = new Set();
  layout.value = START;
  focusedId.value = "b";
  toasts.value = [];
  sidebarSheet.value = false;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockClear();
  vi.mocked(frameById).mockImplementation(() => ({}) as never);
});
afterEach(() => { vi.useRealTimers(); act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); });
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const rowOf = (id: string, appId = B) => must(root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`));
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const shown = () => columnSlots(layout.value, layout.value.mode).flatMap((i) => (i ? [i] : []));
const shownCols = () => shown().map((i) => i.id);
const beside = () => [...root.querySelectorAll<HTMLButtonElement>(".rm-kin-beside")];
const lastToast = () => must(toasts.value.at(-1));
const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c]) => `${e.id}:${c}`);
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const relOf = (entry: SbEntry, dir: "from" | "to") => ({ key: keyOf(entry), rel: "cites" as const, dir, entry, title: entry.title, private: false, room: null });

describe("Open beside, across apps", () => {
  it("puts the tab and the note that cites it in two panes, tab on the left, and Undo puts the panes back", async () => {
    draw();
    press(must(rowOf("t1").querySelector(".sb-r")), "k");
    expect(beside().map((b) => b.getAttribute("aria-label"))).toEqual(["Open Queue notes beside Ring buffers"]);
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
