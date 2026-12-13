// @vitest-environment happy-dom
// Kin, two tabs among the three (LABS-BUILT round one hundred and eleven): "Open 3 side by side" may now put two open Browser
// tabs among the three (a chat and the two pages its run found). When one Browser pane holds both, the one further left moves
// to a new Browser view that takes it over (the Panes tab drop's params, as Open beside does for two tabs of one view), so the
// three show side by side and no tab closes; tabs already in two Browser panes keep them. Never three tabs, never a tab no
// Browser pane in this window holds, never with the lab off. The palette's "Open 3 side by side from this thread" offers the same.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { columnSlots, type ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { clearPlacePanes } from "../../state/gravityPlacePane";
import { labKin, resetLabsForTest } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import { __resetRoomsForTests, saveAsRoom } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, sidebarSheet, toasts, winW } from "../../state/store";
import { frameById } from "../bridge";
import { sidebarCommand } from "./commands";
import { kinBesidePlan, openKinBesidePlan, openThreeBeside, tabMovesFor, threeBesideFor } from "./kinBeside";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const A = "dev.mini.agent";
const v = (id: string, appId = id, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// An Agent run in "Ring buffers chat" found two pages, "Ring buffers" and "Durable queues", both tabs of Browser view "b".
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", state: { active: true }, lastActiveAt: 2 };
const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 5 };
const TAB2: SbEntry = { appId: B, id: "t2", kind: "tab", title: "Durable queues", ownerInstance: "b", from: [{ rel: "found", id: "c1", appId: A }], lastActiveAt: 4 };
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", from: [{ rel: "cites", id: "t1", appId: B }], lastActiveAt: 3 };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
// The chat and an Editor on screen; the Browser open as a hidden column.
const START = { mode: 2 as const, items: [v("a", A), v("e", "editor"), v("b", B)] };

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent")];
  sidebarEntries.value = [CHAT, TAB, TAB2];
  folded.value = new Set();
  layout.value = START;
  focusedId.value = "a";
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
afterEach(() => { act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); clearPlacePanes(); });
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const rowOf = (id: string, appId: string) => must(root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`));
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const shownCols = () => columnSlots(layout.value, layout.value.mode).map((i) => i?.id ?? "");
const three = () => root.querySelector<HTMLButtonElement>(".rm-kin-three");
const lastToast = () => must(toasts.value.at(-1));
/** Each ask as row id, command and the one pane it was sent to. */
const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c, , into]) => `${e.id}:${c}@${into ?? "-"}`);
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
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
    const names = must(btn.getAttribute("aria-label")).replace(/^Open | side by side$/g, "");
    const rows = must(threeBesideFor(CHAT, CHAT_THREAD()));
    expect(rows.map((e) => e.id).sort()).toEqual(["c1", "t1", "t2"]);
    const [, left, right] = rows as [SbEntry, SbEntry, SbEntry];
    expect(names).toBe(`Ring buffers chat, ${left.title} and ${right.title}`);
    // The tooltip says which tab moves; the spoken name stays short.
    expect(btn.title).toBe(`Open ${names} side by side. ${left.title} moves to a new Browser pane`);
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
    act(() => must(lastToast().onAction)());
    expect(layout.value).toEqual(saved);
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

  it("is never three tabs, a tab no Browser pane here holds, too narrow or with the lab off", () => {
    const TAB3: SbEntry = { ...TAB, id: "t3", title: "Ring buffers, part 3" };
    expect(threeBesideFor(TAB, [relOf(TAB2, "from", "opened"), relOf(TAB3, "to", "opened")])).toBeNull();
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
