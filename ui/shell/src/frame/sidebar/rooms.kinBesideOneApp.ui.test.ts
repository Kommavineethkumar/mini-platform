// @vitest-environment happy-dom
// Kin, two rows of one app (LABS-BUILT round seventy-six): from a pulled thread, "Open beside" also puts two open rows of one
// app other than the Browser (a note and the note it cites, two Agent chats) in two panes of that app, the one further back on
// the thread on the left, on the person's press, with Undo. Each pane is asked to show its own row, and only that pane.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { columnSlots, type ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { clearPlacePanes, placeShown } from "../../state/gravityPlacePane";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, saveAsRoom } from "../../state/roomsStore";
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
// "Queue notes" (shown in the Notes pane now) cites "Durable queues", so "Durable queues" is further back on the thread.
const OLD: SbEntry = { appId: N, id: "n2", kind: "item", title: "Durable queues", lastActiveAt: 2 };
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "cites", id: "n2", appId: N }], state: { active: true }, lastActiveAt: 3 };
const ROWS: SbEntry[] = [NOTE, OLD];
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const START = { mode: 2 as const, items: [v("nn", N), v("e", "editor")] };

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
  focusedId.value = "nn";
  toasts.value = [];
  sidebarSheet.value = false;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  __resetRoomsForTests("");
  clearPlacePanes();
  vi.mocked(sidebarCommand).mockClear();
  vi.mocked(frameById).mockImplementation(() => ({}) as never);
});
afterEach(() => { vi.useRealTimers(); act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); clearPlacePanes(); });
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const rowOf = (id: string, appId: string) => must(root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`));
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const shown = () => columnSlots(layout.value, layout.value.mode).flatMap((i) => (i ? [i] : []));
const shownCols = () => shown().map((i) => i.id);
const beside = () => [...root.querySelectorAll<HTMLButtonElement>(".rm-kin-beside")];
const lastToast = () => must(toasts.value.at(-1));
/** Each ask as row id, command and the one pane it was sent to. */
const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c, , into]) => `${e.id}:${c}@${into ?? "-"}`);
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const relOf = (entry: SbEntry, dir: "from" | "to") => ({ key: keyOf(entry), rel: "cites" as const, dir, entry, title: entry.title, private: false, room: null });

describe("Open beside, two rows of one app", () => {
  it("puts a note and the note it cites in two Notes panes, the cited one on the left in a second view, and Undo puts the panes back", async () => {
    // A note is a row in a room that has a Notes pane; its thread is pulled there.
    saveAsRoom({ name: "Research" });
    const saved = layout.value;
    draw();
    press(must(rowOf("n1", N).querySelector(".sb-r")), "k");
    expect(beside().map((b) => b.getAttribute("aria-label"))).toEqual(["Open Durable queues beside Queue notes"]);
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
