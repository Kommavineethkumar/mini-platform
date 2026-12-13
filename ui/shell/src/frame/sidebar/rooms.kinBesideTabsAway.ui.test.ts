// @vitest-environment happy-dom
// Kin round one hundred and sixty-five, round one hundred and fourteen's gap: Open beside for two tabs when one of them is in
// another window. Round one hundred and fourteen took Open beside off for such a tab beside another app's row, but two tabs
// kept it, and the press could only go wrong: either a new Browser view here was asked to take the tab over from the other
// window's view (never tried), or the tab here left its Browser pane for a new view while the other tab stayed away. Now Open beside is not offered for two
// tabs when either is in another window (`tabAwayOf`), so the line keeps only its words and the button that brings that window
// forward, and the palette's "Open 2 side by side" picks the next relative instead. In the window that holds both it is offered
// as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { labKin, resetLabsForTest } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import { __resetRoomsForTests } from "../../state/roomsStore";
import type { RuntimePeer } from "../../state/runtimeBus";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, peerWindows, sidebarSheet, toasts, winW } from "../../state/store";
import { kinBesideSub } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { canOpenBeside, kinBesidePlan, openKinBeside, openKinBesidePlan, tabAwayOf } from "./kinBeside";
import { RoomsList } from "./Rooms";

const { focusWindow } = vi.hoisted(() => ({ focusWindow: vi.fn() }));
vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
vi.mock("../../state/runtimeBus", async (orig) => ({ ...(await orig<typeof import("../../state/runtimeBus")>()), runtimeBus: () => ({ focus: focusWindow }) }));
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// "Ring buffers" is a tab of Browser view "b9", in another window; "Durable queues", opened from it, is a tab of Browser view
// "b" here; "Queue notes" (Notes view "nn" here) was opened from Durable queues.
const AWAY: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers", ownerInstance: "b9", lastActiveAt: 5 };
const HERE: SbEntry = { appId: B, id: "t2", kind: "tab", title: "Durable queues", ownerInstance: "b", from: [{ rel: "opened", id: "t1" }], state: { active: true }, lastActiveAt: 4 };
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", from: [{ rel: "opened", id: "t2", appId: B }], lastActiveAt: 3 };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const START = { mode: 2 as const, items: [v("b", B), v("e", "dev.mini.editor"), v("nn", N)] };
const peer = (windowId: string, views: { appId: string; id?: string }[], o: Partial<RuntimePeer> = {}): RuntimePeer =>
  ({ windowId, title: "Window", views: views.map((x) => ({ viewId: "main", ...x })), focusedAt: 0, ...o });

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("dev.mini.editor", "Editor"), app(N, "Notes")];
  sidebarEntries.value = [AWAY, HERE, NOTE];
  folded.value = new Set();
  layout.value = START;
  focusedId.value = "b";
  toasts.value = [];
  sidebarSheet.value = false;
  peerWindows.value = [peer("w2", [{ appId: B, id: "b9" }])];
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  __resetRoomsForTests("");
  focusWindow.mockClear();
  vi.mocked(sidebarCommand).mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); peerWindows.value = []; resetLabsForTest(); __resetRoomsForTests(""); });
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const rowOf = (id: string, appId = B) => must(root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`));
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const lineOf = (title: string) => must([...root.querySelectorAll<HTMLElement>(".rm-kin-list li")].find((li) => li.querySelector(".rm-kin-item .t")?.textContent === title));
const besideOn = (li: HTMLElement) => li.querySelector<HTMLButtonElement>(".rm-kin-beside:not(.rm-kin-window):not(.rm-kin-reopen):not(.rm-kin-open)");
const relOf = (entry: SbEntry, dir: "from" | "to", o: Partial<KinRelative> = {}): KinRelative =>
  ({ key: keyOf(entry), rel: "opened", dir, entry, title: entry.title, private: false, room: null, depth: 1, ...o });
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

describe("Open beside for two tabs when one is in another window", () => {
  it("is not offered on the thread: the line keeps its words and its window button, and the note keeps Open beside", async () => {
    draw();
    press(must(rowOf("t2").querySelector(".sb-r")), "k");
    const line = lineOf("Ring buffers");
    expect(line.querySelector(".rm-kin-item .sb-meta")?.textContent).toContain("in another window");
    expect(besideOn(line)).toBeNull();
    const win = must(line.querySelector<HTMLButtonElement>(".rm-kin-window"));
    expect(win.getAttribute("aria-label")).toBe("Show the window Ring buffers is in");
    // The note on the same thread still goes beside the tab here.
    expect(besideOn(lineOf("Queue notes"))?.getAttribute("aria-label")).toBe("Open Queue notes beside Durable queues");
    const before = layout.value;
    act(() => win.click());
    expect(focusWindow).toHaveBeenCalledWith("w2");
    await settle();
    expect(layout.value).toBe(before);
    expect(toasts.value).toHaveLength(0);
  });

  it("never moves the tab here, whichever of the two is the row, and a direct call changes nothing", async () => {
    expect(tabAwayOf(AWAY)?.window?.windowId).toBe("w2");
    expect(canOpenBeside(HERE, relOf(AWAY, "from"))).toBe(false);
    expect(canOpenBeside(AWAY, relOf(HERE, "to"))).toBe(false);
    const before = layout.value;
    expect(openKinBeside(HERE, relOf(AWAY, "from"))).toBe(false);
    expect(openKinBeside(AWAY, relOf(HERE, "to"))).toBe(false);
    await settle();
    expect(layout.value).toBe(before);
    expect(toasts.value).toHaveLength(0);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });

  it("is skipped by the palette's two, which offers the next relative, or nothing when there is none", () => {
    winW.value = 1200; // room for two panes only
    const plan = kinBesidePlan(HERE, [relOf(AWAY, "from"), relOf(NOTE, "to", { depth: 2 })]);
    expect(plan?.kind).toBe("two");
    expect(plan?.rows.map((e) => e.id)).toEqual(["t2", "n1"]);
    expect(kinBesideSub(plan)).toBe("Durable queues and Queue notes, each in a pane of its own, with Undo");
    expect(kinBesidePlan(HERE, [relOf(AWAY, "from")])).toBeNull();
    const before = layout.value;
    expect(openKinBesidePlan(HERE, [relOf(AWAY, "from")])).toBe(false);
    expect(layout.value).toBe(before);
  });

  it("is offered as before when neither tab is in another window", () => {
    // In the window that holds both (its own view is here), with no other window showing a Browser view, for a tab naming no
    // view, and with both tabs held here.
    layout.value = { mode: 2, items: [v("b", B), v("b9", B)] };
    expect(canOpenBeside(HERE, relOf(AWAY, "from"))).toBe(true);
    layout.value = START;
    peerWindows.value = [peer("w2", [{ appId: N }])];
    expect(canOpenBeside(HERE, relOf(AWAY, "from"))).toBe(true);
    peerWindows.value = [peer("w2", [{ appId: B, id: "b9" }])];
    expect(canOpenBeside(HERE, relOf({ ...AWAY, ownerInstance: undefined }, "from"))).toBe(true);
    expect(canOpenBeside(HERE, relOf({ ...AWAY, ownerInstance: "b" }, "from"))).toBe(true);
  });

  it("does nothing with the lab off", () => {
    labKin.value = false;
    expect(canOpenBeside(HERE, relOf(AWAY, "from"))).toBe(false);
    expect(kinBesidePlan(HERE, [relOf(AWAY, "from")])).toBeNull();
  });
});
