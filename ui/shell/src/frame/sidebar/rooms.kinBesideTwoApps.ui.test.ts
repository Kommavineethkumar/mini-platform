// @vitest-environment happy-dom
// Kin, rows of two other apps (LABS-BUILT round ninety-nine): from a pulled thread, "Open beside" also puts two open rows of
// two different apps, neither the Browser (a note and the chat whose run made it, a Terminal session and the chat it was
// started from), in a pane of each app, the one further back on the thread on the left, on the person's press, with Undo. Each
// pane is asked to show its own row, and only that pane; focus stays with the row whose thread is shown.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { columnSlots, type ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { clearPlacePanes } from "../../state/gravityPlacePane";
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
const T = "dev.mini.terminal";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// An Agent run in "Ring buffers chat" made "Queue notes", so the chat is further back on the note's thread.
const CHAT: SbEntry = { appId: A, id: "c1", kind: "item", title: "Ring buffers chat", lastActiveAt: 2 };
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "made", id: "c1", appId: A }], state: { active: true }, lastActiveAt: 3 };
const ROWS: SbEntry[] = [NOTE, CHAT];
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
  apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent"), app(T, "Terminal")];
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
const relOf = (entry: SbEntry, dir: "from" | "to", rel: "made" | "opened" = "made") => ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null });

describe("Open beside, rows of two other apps", () => {
  it("puts a note beside the chat that made it, the chat on the left in a new Agent pane, and Undo puts the panes back", async () => {
    // A note is a row in a room that has a Notes pane; its thread is pulled there.
    saveAsRoom({ name: "Research" });
    const saved = layout.value;
    draw();
    press(must(rowOf("n1", N).querySelector(".sb-r")), "k");
    expect(beside().map((b) => b.getAttribute("aria-label"))).toEqual(["Open Ring buffers chat beside Queue notes"]);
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
