// @vitest-environment happy-dom
// Kin, "Make a stack" (ROOMS-SPEC.md 3.8): on a pulled thread, "Stack N tabs" asks the Browser, with tab ids only, to put the
// thread's tabs in one new stack. Nothing happens before the press; no room is made and no tab leaves its room; a toast offers
// Undo, which asks the Browser to take the group away only while it holds exactly those tabs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, kinShown, rooms } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, toasts, winW } from "../../state/store";
import { ROOMS_COMMANDS, ROOMS_PALETTE_COMMANDS, kinStackTarget, kinTarget } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { KIN_STACK_ACTION, KIN_UNSTACK_ACTION, makeKinStack } from "./kinStack";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const B = "dev.mini.browser";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ownerInstance: "b", ...extra });
const ROWS: SbEntry[] = [
  tab("t1", { title: "Ring buffers", state: { active: true }, lastActiveAt: 5 }),
  tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], lastActiveAt: 4 }),
  tab("t3", { title: "Backpressure", from: [{ rel: "opened", id: "t2" }], lastActiveAt: 3 }),
  { appId: "notes", id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "cites", id: "t2", appId: B }], lastActiveAt: 2 },
  tab("t9", { title: "Lunch menu", lastActiveAt: 1 }),
];

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("notes", "Notes")];
  sidebarEntries.value = ROWS;
  folded.value = new Set();
  layout.value = { mode: 1, items: [v("b", B)] };
  focusedId.value = "b";
  toasts.value = [];
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockReset();
});
afterEach(() => { act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); });
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const rowOf = (id: string, appId = B) => must(root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`), `row ${id}`);
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const stackBtn = () => root.querySelector<HTMLButtonElement>(".rm-kin-stack");
const lastToast = () => must(toasts.value.at(-1), "toast");
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };

describe("Make a stack, from a pulled thread", () => {
  it("offers the thread's Browser tabs as one stack, and nothing is sent before the press", () => {
    draw();
    expect(stackBtn()).toBeNull();
    press(must(rowOf("t2").querySelector(".sb-r"), "row button"), "k");
    expect(must(stackBtn(), "stack button").textContent).toBe("Stack 3 tabs");
    expect(must(stackBtn(), "stack button").getAttribute("aria-label")).toBe("Make a stack of 3 tabs from this thread");
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });

  it("sends tab ids only, through the tab the thread starts from, makes no room, and Undo asks for exactly those tabs back", async () => {
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_k", ids: ["t1", "t2", "t3"] });
    draw();
    press(must(rowOf("t2").querySelector(".sb-r"), "row button"), "k");
    act(() => must(stackBtn(), "stack button").click());
    await flush();
    const [e, cmd, extra] = must(vi.mocked(sidebarCommand).mock.calls[0], "stack call");
    expect([e.id, cmd]).toEqual(["t1", "action"]);
    expect(extra).toEqual({ action: KIN_STACK_ACTION, with: ["t2", "t3"] });
    // Ids only: no title or address goes to the Browser.
    expect(JSON.stringify(extra)).not.toMatch(/Ring|Durable|http/);
    expect(rooms.value).toEqual([]);
    expect(politeText.value).toBe("Stacked 3 tabs from this thread. 1 related stays where it is.");
    expect(lastToast()).toMatchObject({ action: "Undo", icon: "layers" });
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true });
    act(() => must(lastToast().onAction, "undo action")());
    await flush();
    const [ue, ucmd, uextra] = must(vi.mocked(sidebarCommand).mock.calls[1], "undo call");
    expect([ue.appId, ucmd]).toEqual([B, "action"]);
    expect(uextra).toEqual({ action: `${KIN_UNSTACK_ACTION}g_k`, expect: ["t1", "t2", "t3"] });
    expect(politeText.value).toBe("The stack was taken apart. Its tabs are loose again.");
  });

  it("says so when the Browser made no stack, and offers nothing with the lab off or for tabs already grouped", async () => {
    vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
    draw();
    press(must(rowOf("t2").querySelector(".sb-r"), "row button"), "k");
    act(() => must(stackBtn(), "stack button").click());
    await flush();
    expect(politeText.value).toBe("No stack was made.");
    expect(toasts.value.some((t) => t.action === "Undo")).toBe(false);

    // Two of the three already in a group of the person's own: one tab left, so no stack is offered.
    const g = { id: "g1", title: "Mine" };
    sidebarEntries.value = ROWS.map((r) => (r.id === "t1" || r.id === "t3" ? { ...r, group: g } : r));
    draw();
    expect(stackBtn()).toBeNull();

    labKin.value = false;
    expect(await makeKinStack(must(ROWS[1], "row"), [])).toBe(false);
    expect(kinShown.value).toBeNull();
  });

  it("after a stack that worked, its button goes and the keyboard is on the thread's first relative; after a refusal it stays on the button", async () => {
    const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_k", ids: ["t1", "t2", "t3"] });
    draw();
    press(must(rowOf("t2").querySelector(".sb-r"), "row button"), "k");
    const btn = must(stackBtn(), "stack button");
    act(() => { btn.focus(); btn.click(); });
    await flush();
    await frame();
    const g = { id: "g_k", title: "Ring buffers" };
    sidebarEntries.value = ROWS.map((r) => (r.appId === B && r.id !== "t9" ? { ...r, group: g } : r));
    draw();
    await frame();
    expect(stackBtn()).toBeNull();
    const first = must(root.querySelector(".rm-kin")?.querySelector<HTMLElement>(".rm-kin-item"), "first relative");
    expect(document.activeElement).toBe(first);

    // Back as they were, with the thread still pulled: this time the Browser makes no stack.
    sidebarEntries.value = ROWS;
    vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
    draw();
    const again = must(stackBtn(), "stack button");
    act(() => { again.focus(); again.click(); });
    await flush();
    await frame();
    expect(stackBtn()).toBe(again);
    expect(document.activeElement).toBe(again);
  });
});

describe("Stack from the palette", () => {
  // The tab in front is "Durable queues" (t2): its thread reaches back to t1 and on to t3, as the pulled thread's button does.
  const FRONT_T2: SbEntry[] = ROWS.map((r) => (r.id === "t1" ? { ...r, state: {} } : r.id === "t2" ? { ...r, state: { active: true }, lastActiveAt: 6 } : r));
  const cmd = () => must(ROOMS_PALETTE_COMMANDS.find((c) => c.name === "rooms.kinStack"), "rooms.kinStack");
  const run = () => act(() => must(ROOMS_COMMANDS["rooms.kinStack"], "rooms.kinStack handler")());
  beforeEach(() => { sidebarEntries.value = FRONT_T2; });

  it("is offered for the tab in front with the button's count, with no thread pulled, and kinTarget is unchanged", () => {
    expect(kinShown.value).toBeNull();
    expect(cmd().available()).toBe(true);
    expect(cmd().title).toBe("Stack 3 tabs from this thread");
    expect(cmd().icon).toBe("layers");
    expect(kinTarget()).toBe(keyOf({ appId: B, id: "t2" }));
    expect(must(kinStackTarget(), "plan").tabs.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });

  it("closes the palette and sends what the button sends, ids only, with the same words, toast and Undo, and makes no room", async () => {
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_p", ids: ["t1", "t2", "t3"] });
    paletteOpen.value = true;
    run();
    expect(paletteOpen.value).toBe(false);
    await flush();
    const [e, c, extra] = must(vi.mocked(sidebarCommand).mock.calls[0], "stack call");
    expect([e.id, c, extra]).toEqual(["t1", "action", { action: KIN_STACK_ACTION, with: ["t2", "t3"] }]);
    expect(JSON.stringify(extra)).not.toMatch(/Ring|Durable|Backpressure|http/);
    expect(rooms.value).toEqual([]);
    expect(kinShown.value).toBeNull();
    expect(politeText.value).toBe("Stacked 3 tabs from this thread. 1 related stays where it is.");
    expect(lastToast()).toMatchObject({ action: "Undo", icon: "layers", ttl: 10_000 });
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true });
    act(() => must(lastToast().onAction, "undo action")());
    await flush();
    const [, uc, uextra] = must(vi.mocked(sidebarCommand).mock.calls[1], "undo call");
    expect([uc, uextra]).toEqual(["action", { action: `${KIN_UNSTACK_ACTION}g_p`, expect: ["t1", "t2", "t3"] }]);
  });

  it("says no stack was made, with no Undo, when the Browser answers nothing", async () => {
    vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
    run();
    await flush();
    expect(politeText.value).toBe("No stack was made.");
    expect(toasts.value.some((t) => t.action === "Undo")).toBe(false);
  });

  it("is not offered, and sends nothing, with the lab off, a private tab in front, no kin, too few tabs or another layout", () => {
    const off = () => {
      expect(kinStackTarget()).toBeNull();
      expect(cmd().available()).toBe(false);
      expect(cmd().title).toBe("Stack tabs from this thread");
      run();
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    };
    labKin.value = false;
    off();
    labKin.value = true;

    sidebarEntries.value = FRONT_T2.map((r) => (r.id === "t2" ? { ...r, private: true } : r));
    off();

    sidebarEntries.value = ROWS.map((r) => (r.id === "t9" ? { ...r, state: { active: true }, lastActiveAt: 9 } : r.id === "t1" ? { ...r, state: {} } : r));
    expect(kinTarget()).toBeNull();
    off();

    const g = { id: "g1", title: "Mine" };
    sidebarEntries.value = FRONT_T2.map((r) => (r.id === "t1" || r.id === "t3" ? { ...r, group: g } : r));
    expect(kinTarget()).not.toBeNull();
    off();

    sidebarEntries.value = FRONT_T2;
    setSidebarLayout("browser", "window");
    off();
  });
});
