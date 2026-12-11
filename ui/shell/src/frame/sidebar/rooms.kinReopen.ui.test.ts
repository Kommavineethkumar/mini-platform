// @vitest-environment happy-dom
// Kin, a closed tab on a pulled thread (ROOMS-SPEC.md 3.8: "A link to an entry that is gone stays, drawn as closed"): it offers
// "Reopen", which asks the Browser, with the tab's id only, to bring that tab back in the background. Nothing is sent before the
// press; a toast offers Undo; a refusal takes the button away for the session; never for a private or another app's row.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, saveAsRoom } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, toasts, winW } from "../../state/store";
import { sidebarCommand } from "./commands";
import { canReopen, closedTabId, KIN_REOPEN_ACTION, kinNotKept, reopenKin } from "./kinReopen";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const B = "dev.mini.browser";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ownerInstance: "b", ...extra });
// t0 was closed: Durable queues still names it as its opener, and the Terminal session z9 that opened t3 has ended.
const ROWS: SbEntry[] = [
  tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t0" }], state: { active: true }, lastActiveAt: 4 }),
  tab("t3", { title: "Backpressure", from: [{ rel: "opened", id: "z9", appId: "dev.mini.terminal" }], lastActiveAt: 3 }),
];

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser")];
  sidebarEntries.value = ROWS;
  folded.value = new Set();
  layout.value = { mode: 1, items: [v("b", B)] };
  focusedId.value = "b";
  toasts.value = [];
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  kinNotKept.value = new Set();
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockReset();
});
afterEach(() => { act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); });
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const rowOf = (id: string) => must(root.querySelector<HTMLElement>(`[data-entry="${B}\u001f${id}"]`), `row ${id}`);
const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const reopenBtns = () => [...root.querySelectorAll<HTMLButtonElement>(".rm-kin-reopen")];
const lastToast = () => must(toasts.value.at(-1), "toast");
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
const pull = (id: string) => press(must(rowOf(id).querySelector(".sb-r"), "row button"), "k");

describe("Reopen a closed tab on a pulled thread", () => {
  it("offers Reopen on the closed Browser tab only, and sends nothing before the press", () => {
    draw();
    expect(reopenBtns()).toHaveLength(0);
    pull("t2");
    expect(reopenBtns().map((b) => b.getAttribute("aria-label"))).toEqual(["Reopen A closed tab"]);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    // Another app's closed row (a Terminal session that ended) has no Reopen.
    pull("t2");
    pull("t3");
    expect(root.querySelector(".rm-kin")?.textContent).toContain("Something now closed");
    expect(reopenBtns()).toHaveLength(0);
  });

  it("sends the tab id only, says so with Undo, and Undo sends the Browser's own undo action", async () => {
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, ids: ["t0"], undo: "kin:reclose:1234" });
    draw();
    pull("t2");
    act(() => must(reopenBtns()[0], "reopen").click());
    await flush();
    const [e, cmd, extra] = must(vi.mocked(sidebarCommand).mock.calls[0], "reopen call");
    expect([e.appId, e.id, cmd]).toEqual([B, "t0", "action"]);
    expect(extra).toEqual({ action: KIN_REOPEN_ACTION });
    expect(politeText.value).toBe("Reopened A closed tab in the background.");
    expect(lastToast()).toMatchObject({ action: "Undo", ttl: 10_000 });
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true });
    act(() => must(lastToast().onAction, "undo")());
    await flush();
    const [ue, ucmd, uextra] = must(vi.mocked(sidebarCommand).mock.calls[1], "undo call");
    expect([ue.id, ucmd, uextra]).toEqual(["t0", "action", { action: "kin:reclose:1234" }]);
    expect(politeText.value).toBe("A closed tab is closed again.");

    // Once the Browser publishes it again, it is an open relative and Reopen goes.
    sidebarEntries.value = [tab("t0", { title: "Ring buffers" }), ...ROWS];
    draw();
    expect(reopenBtns()).toHaveLength(0);
    expect(root.querySelector(".rm-kin")?.textContent).toContain("Ring buffers");
  });

  it("drops the button for the session when the Browser no longer keeps the tab, and offers nothing with the lab off", async () => {
    vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
    draw();
    pull("t2");
    act(() => must(reopenBtns()[0], "reopen").click());
    await flush();
    expect(politeText.value).toBe("A closed tab was not reopened.");
    expect(toasts.value.some((t) => t.action === "Undo")).toBe(false);
    expect(reopenBtns()).toHaveLength(0);

    kinNotKept.value = new Set();
    labKin.value = false;
    expect(canReopen({ key: `${B}\u001ft0`, entry: null, private: false })).toBe(false);
    expect(await reopenKin({ key: `${B}\u001ft0`, entry: null, private: false }, "x")).toBe(false);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledTimes(1);
  });

  it("never for a private relative, an open one, another app's row or an odd id", () => {
    expect(canReopen({ key: `${B}\u001ft0`, entry: null, private: true })).toBe(false);
    expect(canReopen({ key: `${B}\u001ft0`, entry: tab("t0"), private: false })).toBe(false);
    expect(closedTabId("notes\u001fn1")).toBeNull();
    expect(closedTabId(`${B}\u001fa b`)).toBeNull();
    expect(closedTabId(`${B}\u001ft_0-x`)).toBe("t_0-x");
  });
});

describe("a note that cites a tab now closed (Browser \"Save page to Notes\", apps/notes `sourceLinks`)", () => {
  const N = "dev.mini.notes";
  // The note keeps citing t0 after the tab closed: Notes cannot see tabs, and ROOMS-SPEC 3.8 keeps a link to a gone entry.
  const note: SbEntry = { appId: N, id: "n1", kind: "item", title: "Ring buffer notes", lastActiveAt: 9, from: [{ rel: "cites", id: "t0", appId: B }] };
  const noteRow = () => must(root.querySelector<HTMLElement>(`[data-entry="${N}\u001fn1"]`), "note row");

  it("lists the tab on the note's thread as closed, with Reopen; the mark only counts it", async () => {
    apps.value = [app(B, "Browser"), app(N, "Notes")];
    sidebarEntries.value = [...ROWS, note];
    layout.value = { mode: 2, items: [v("b", B), v("n", N)] };
    saveAsRoom({ name: "Research" });
    draw();
    expect(noteRow().querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("1 related");
    press(must(noteRow().querySelector(".sb-r"), "note button"), "k");
    const item = [...root.querySelectorAll<HTMLElement>(".rm-kin-item")].find((b) => b.getAttribute("aria-label")?.startsWith("A closed tab"));
    expect(item?.getAttribute("aria-label")).toBe("A closed tab, cited by it, closed");
    expect(reopenBtns().map((b) => b.getAttribute("aria-label"))).toEqual(["Reopen A closed tab"]);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();

    // Reopened with the same id, the tab is the note's live relative again and reads "Cited in" it.
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, ids: ["t0"], undo: "kin:reclose:1234" });
    act(() => must(reopenBtns()[0], "reopen").click());
    await flush();
    expect(vi.mocked(sidebarCommand).mock.calls[0]?.slice(1)).toEqual(["action", { action: KIN_REOPEN_ACTION }]);
    sidebarEntries.value = [tab("t0", { title: "Ring buffers" }), ...ROWS, note];
    draw();
    expect(reopenBtns()).toHaveLength(0);
    expect(root.querySelector(".rm-kin")?.textContent).toContain("Ring buffers");
    press(must(noteRow().querySelector(".sb-r"), "note button"), "Escape");
    expect(root.querySelector(".rm-kin")).toBeNull();
    expect(noteRow().querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("Cites Ring buffers");
    expect(rowOf("t0").querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("Cited in Ring buffer notes, 2 related");
  });
});
