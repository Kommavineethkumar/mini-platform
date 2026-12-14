// @vitest-environment happy-dom
// Kin, a closed tab on a pulled thread (ROOMS-SPEC.md 3.8: "A link to an entry that is gone stays, drawn as closed"): it offers
// "Reopen", which asks the Browser, with the tab's id only, to bring that tab back in the background. Nothing is sent before the
// press; a toast offers Undo; a refusal takes the button away for the session; never for a private or another app's row.
// Before the press, pulling a thread asks the Browser which of its closed tabs it still keeps (`kin:kept`, ids only), and Reopen
// shows only on those; an older Browser, or none open, leaves Reopen on every closed tab.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, saveAsRoom } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, hiddenFrames, layout, toasts, winW } from "../../state/store";
import { markReady, registerFrame } from "../bridge";
import { sidebarCommand, sidebarQuery } from "./commands";
import { askKinKept, canOpenNote, canReopen, closedBrowserIds, closedNoteId, closedTabId, KIN_KEPT_ACTION, KIN_REOPEN_ACTION, kinKept, kinNotKept, NOTES_APP, openKinNote, reopenKin } from "./kinReopen";
import { kinRelLabel } from "../../state/rooms";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
const realCommands = await vi.importActual<typeof import("./commands")>("./commands");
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
  kinKept.value = null;
  hiddenFrames.value = [];
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarQuery).mockReset();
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
    expect(root.querySelector(".rm-kin")?.textContent).toContain("A Terminal session that ended");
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

describe("Open a closed note on a pulled thread (Notes: unpinned, or past the fifty it lists)", () => {
  const N = NOTES_APP;
  // Durable queues was opened from the note "Queue notes" while it was pinned; the note has been unpinned since, so its row
  // went and the room remembers it by id and title.
  const note: SbEntry = { appId: N, id: "n_q1", kind: "item", title: "Queue notes", lastActiveAt: 9 };
  const opened = tab("t5", { title: "Durable queues", from: [{ rel: "opened", id: "n_q1", appId: N }], lastActiveAt: 5 });
  const openBtns = () => [...root.querySelectorAll<HTMLButtonElement>(".rm-kin-open")];
  beforeEach(() => {
    apps.value = [app(B, "Browser"), app(N, "Notes")];
    sidebarEntries.value = [...ROWS, opened, note];
    layout.value = { mode: 2, items: [v("b", B), v("n", N)] };
    saveAsRoom({ name: "Research" });
    sidebarEntries.value = [...ROWS, opened];
  });

  it("offers Open (not Reopen) on the closed note, and sends nothing before the press", () => {
    draw();
    pull("t5");
    expect(root.querySelector(".rm-kin")?.textContent).toContain("Queue notes");
    expect(openBtns().map((b) => b.getAttribute("aria-label"))).toEqual(["Open Queue notes in Notes"]);
    expect(reopenBtns()).toHaveLength(0);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    expect(vi.mocked(sidebarQuery)).not.toHaveBeenCalled();
  });

  it("the press sends Notes the note's id only, as a row's press does, and says it opened", async () => {
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ opened: true });
    draw();
    pull("t5");
    act(() => must(openBtns()[0], "open").click());
    await flush();
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledTimes(1);
    const [e, cmd, extra] = must(vi.mocked(sidebarCommand).mock.calls[0], "open call");
    expect([e.appId, e.id, cmd]).toEqual([N, "n_q1", "activate"]);
    expect(extra).toEqual({ kin: true });
    expect(politeText.value).toBe("Opened Queue notes in Notes.");
    // Nothing is restored, so no Undo; the note is still unpinned, so it stays closed on the thread with Open.
    expect(toasts.value.some((t) => t.action === "Undo")).toBe(false);
    expect(openBtns()).toHaveLength(1);
  });

  it("when Notes will not open it (in Trash, gone, a team space), the button goes for the session", async () => {
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ opened: false });
    draw();
    pull("t5");
    act(() => must(openBtns()[0], "open").click());
    await flush();
    expect(politeText.value).toBe("Queue notes was not opened.");
    expect(openBtns()).toHaveLength(0);
    expect(await openKinNote({ key: `${N}\u001fn_q1`, entry: null, private: false }, "Queue notes")).toBe(false);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledTimes(1);
    // No answer at all (Notes did not come up) is a refusal too.
    kinNotKept.value = new Set();
    vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
    draw();
    act(() => must(openBtns()[0], "open").click());
    await flush();
    expect(openBtns()).toHaveLength(0);
  });

  it("not with the lab off, and never for a private row, an open note, a Browser tab or an odd id", async () => {
    labKin.value = false;
    draw();
    expect(openBtns()).toHaveLength(0);
    const closed = { key: `${N}\u001fn_q1`, entry: null, private: false };
    expect(canOpenNote(closed)).toBe(false);
    expect(await openKinNote(closed, "Queue notes")).toBe(false);
    labKin.value = true;
    expect(canOpenNote(closed)).toBe(true);
    expect(canOpenNote({ ...closed, private: true })).toBe(false);
    expect(canOpenNote({ ...closed, entry: note })).toBe(false);
    expect(canOpenNote({ key: `${B}\u001ft0`, entry: null, private: false })).toBe(false);
    expect(canOpenNote({ key: "dev.mini.terminal\u001fpty:z9", entry: null, private: false })).toBe(false);
    expect(closedNoteId(`${N}\u001fn_Q1`)).toBeNull();
    expect(closedNoteId(`${N}\u001fn_q1/../x`)).toBeNull();
    expect(closedNoteId(`${N}\u001fn_q1`)).toBe("n_q1");
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });
});

describe("a pulled thread keeps your place", () => {
  const N = NOTES_APP;
  const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
  const itemOf = (btn: Element) => must(btn.closest("li")?.querySelector<HTMLElement>(".rm-kin-item"), "item");
  const pressBtn = (btn: HTMLButtonElement) => act(() => { btn.focus(); btn.click(); });
  const openBtns = () => [...root.querySelectorAll<HTMLButtonElement>(".rm-kin-open")];
  const deferred = () => { let done: (v: unknown) => void = () => {}; const p = new Promise<unknown>((r) => { done = r; }); return { p, done: (v: unknown) => { done(v); } }; };
  // As in "Open a closed note": Durable queues was opened from "Queue notes", which has been unpinned since.
  const withNote = () => {
    const opened = tab("t5", { title: "Durable queues", from: [{ rel: "opened", id: "n_q1", appId: N }], lastActiveAt: 5 });
    apps.value = [app(B, "Browser"), app(N, "Notes")];
    sidebarEntries.value = [...ROWS, opened, { appId: N, id: "n_q1", kind: "item", title: "Queue notes", lastActiveAt: 9 }];
    layout.value = { mode: 2, items: [v("b", B), v("n", N)] };
    saveAsRoom({ name: "Research" });
    sidebarEntries.value = [...ROWS, opened];
  };

  it("after a Reopen that worked, the keyboard is on the tab's item, and stays there when the Browser publishes it", async () => {
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, ids: ["t0"], undo: "kin:reclose:1234" });
    draw();
    pull("t2");
    const btn = must(reopenBtns()[0], "reopen");
    const item = itemOf(btn);
    pressBtn(btn);
    await flush();
    await frame();
    expect(document.activeElement).toBe(item);
    sidebarEntries.value = [tab("t0", { title: "Ring buffers" }), ...ROWS];
    draw();
    expect(reopenBtns()).toHaveLength(0);
    expect(item.isConnected).toBe(true);
    expect(document.activeElement).toBe(item);
    expect(item.getAttribute("aria-label")).toBe(`Ring buffers, ${kinRelLabel({ rel: "opened", dir: "from" })}`);
  });

  it("after a Reopen the Browser refused, the button goes and the keyboard is on the tab's item, not the page", async () => {
    vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
    draw();
    pull("t2");
    const btn = must(reopenBtns()[0], "reopen");
    const item = itemOf(btn);
    pressBtn(btn);
    await flush();
    await frame();
    expect(reopenBtns()).toHaveLength(0);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(item);
  });

  it("after an Open Notes refused, the keyboard is on the note's item; after one that worked, it stays on Open", async () => {
    withNote();
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ opened: false });
    draw();
    pull("t5");
    const btn = must(openBtns()[0], "open");
    const item = itemOf(btn);
    pressBtn(btn);
    await flush();
    await frame();
    expect(openBtns()).toHaveLength(0);
    expect(document.activeElement).toBe(item);

    kinNotKept.value = new Set();
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ opened: true });
    draw();
    const again = must(openBtns()[0], "open");
    pressBtn(again);
    await flush();
    await frame();
    expect(openBtns()).toHaveLength(1);
    expect(document.activeElement).toBe(again);
  });

  it("never pulls the keyboard back from where the person moved it while the press was answered", async () => {
    const later = deferred();
    vi.mocked(sidebarCommand).mockReturnValueOnce(later.p as ReturnType<typeof sidebarCommand>);
    draw();
    pull("t2");
    pressBtn(must(reopenBtns()[0], "reopen"));
    const done = must([...root.querySelectorAll<HTMLButtonElement>(".rm-kin-head .rm-ghost")].find((b) => b.textContent === "Done"), "Done");
    act(() => { done.focus(); });
    later.done(null);
    await flush();
    await frame();
    expect(reopenBtns()).toHaveLength(0);
    expect(document.activeElement).toBe(done);
  });
});

describe("knowing before the press whether the Browser still keeps a closed tab (kin:kept)", () => {
  const N = "dev.mini.notes";
  // A note citing two tabs that are both closed now: its thread has two closed Browser tabs.
  const note: SbEntry = { appId: N, id: "n1", kind: "item", title: "Ring buffer notes", lastActiveAt: 9, from: [{ rel: "cites", id: "t0", appId: B }, { rel: "cites", id: "t1", appId: B }] };
  const noteRow = () => must(root.querySelector<HTMLElement>(`[data-entry="${N}\u001fn1"]`), "note row");
  const pullNote = () => press(must(noteRow().querySelector(".sb-r"), "note button"), "k");
  beforeEach(() => {
    apps.value = [app(B, "Browser"), app(N, "Notes")];
    sidebarEntries.value = [...ROWS, note];
    layout.value = { mode: 2, items: [v("b", B), v("n", N)] };
    saveAsRoom({ name: "Research" });
  });
  const asked = () => vi.mocked(sidebarQuery).mock.calls.map((c) => c.slice(0, 3));
  const deferred = () => { let done: (v: unknown) => void = () => {}; const p = new Promise<unknown>((r) => { done = r; }); return { p, done: (v: unknown) => { done(v); } }; };

  it("pulling a thread asks the Browser with the closed tabs' ids only, and Reopen shows only on the ones it keeps", async () => {
    vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, kept: ["t1"] });
    draw();
    expect(sidebarQuery).not.toHaveBeenCalled();
    pullNote();
    await flush();
    expect(asked()).toEqual([[B, "action", { id: "t0", action: KIN_KEPT_ACTION, ids: ["t0", "t1"] }]]);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    expect(reopenBtns()).toHaveLength(1);
    // The one left is t1's: the press sends t1.
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, ids: ["t1"], undo: "kin:reclose:9" });
    act(() => must(reopenBtns()[0], "reopen").click());
    await flush();
    expect(vi.mocked(sidebarCommand).mock.calls[0]?.[0].id).toBe("t1");
  });

  it("asks again when the Browser publishes another set of tabs, and not on its other publishes", async () => {
    vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, kept: ["t0", "t1"] });
    draw();
    pullNote();
    await flush();
    expect(sidebarQuery).toHaveBeenCalledTimes(1);
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "t2" ? { ...e, title: "Durable queues, part 2" } : e));
    draw();
    await flush();
    expect(sidebarQuery).toHaveBeenCalledTimes(1);
    vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, kept: ["t0"] });
    sidebarEntries.value = [...sidebarEntries.value, tab("t7", { title: "Something else" })];
    draw();
    await flush();
    expect(sidebarQuery).toHaveBeenCalledTimes(2);
    expect(reopenBtns()).toHaveLength(1);
  });

  it("an older Browser (not_found, so no answer) keeps Reopen on every closed tab, and the press still asks", async () => {
    vi.mocked(sidebarQuery).mockResolvedValue(null);
    draw();
    pullNote();
    await flush();
    expect(sidebarQuery).toHaveBeenCalledTimes(1);
    expect(kinKept.value).toBeNull();
    expect(reopenBtns()).toHaveLength(2);
  });

  it("with no Browser frame open, nothing is mounted, opened or toasted, and Reopen stays", async () => {
    vi.mocked(sidebarQuery).mockImplementation(realCommands.sidebarQuery);
    layout.value = { mode: 1, items: [v("n", N)] };
    draw();
    pullNote();
    await flush();
    expect(sidebarQuery).toHaveBeenCalledTimes(1);
    expect(hiddenFrames.value).toEqual([]);
    expect(toasts.value).toEqual([]);
    expect(layout.value.items.map((i) => i.id)).toEqual(["n"]);
    expect(reopenBtns()).toHaveLength(2);
  });

  it("ignores an id the Browser names that was not asked, and an answer that is not one", async () => {
    vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, kept: ["t9", 5, "t1"] });
    draw();
    pullNote();
    await flush();
    expect([...(kinKept.value?.kept ?? [])]).toEqual(["t1"]);
    expect(reopenBtns()).toHaveLength(1);
    vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, kept: "t0" });
    await act(async () => { await askKinKept([{ key: `${B}\u001ft0`, entry: null, private: false }]); });
    expect(kinKept.value).toBeNull();
  });

  it("drops an answer that came after a newer question", async () => {
    const first = deferred(), second = deferred();
    vi.mocked(sidebarQuery).mockReturnValueOnce(first.p).mockReturnValueOnce(second.p);
    draw();
    pullNote();
    await flush();
    sidebarEntries.value = [...sidebarEntries.value, tab("t7", { title: "Something else" })];
    draw();
    await flush();
    expect(sidebarQuery).toHaveBeenCalledTimes(2);
    second.done({ ok: true, kept: ["t0", "t1"] });
    await flush();
    first.done({ ok: true, kept: [] });
    await flush();
    expect([...(kinKept.value?.kept ?? [])].sort()).toEqual(["t0", "t1"]);
    expect(reopenBtns()).toHaveLength(2);
  });

  it("asks nothing with the lab off or with no closed Browser tab on the thread, and never names a private one", async () => {
    draw();
    pull("t3"); // a Terminal session that ended: closed, but not a Browser tab
    await flush();
    expect(sidebarQuery).not.toHaveBeenCalled();
    labKin.value = false;
    await askKinKept([{ key: `${B}\u001ft0`, entry: null, private: false }]);
    expect(sidebarQuery).not.toHaveBeenCalled();
    expect(closedBrowserIds([
      { key: `${B}\u001ftp`, entry: null, private: true },
      { key: `${B}\u001ft0`, entry: null, private: false },
      { key: `${B}\u001ft0`, entry: null, private: false },
      { key: `${B}\u001ft2`, entry: tab("t2"), private: false },
      { key: "notes\u001fn9", entry: null, private: false },
    ])).toEqual(["t0"]);
    expect(closedBrowserIds(Array.from({ length: 50 }, (_, i) => ({ key: `${B}\u001ft_${i}`, entry: null, private: false })))).toHaveLength(40);
  });
});

describe("sidebarQuery: a question for frames that are already there", () => {
  const regs: { unregister(): void }[] = [];
  afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); });
  const frame = (itemId: string, ready: boolean) => {
    const got: Record<string, unknown>[] = [];
    const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
    const r = registerFrame({ itemId, appId: B, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
    regs.push(r);
    if (ready) markReady(r.ctx);
    return () => got.filter((m) => m.type === "command");
  };

  it("never waits for a frame that is not ready, asks a ready one with the args as given, and answers null when it is silent", async () => {
    layout.value = { mode: 2, items: [v("b", B), v("b2", B)] };
    const loading = frame("b", false);
    const ready = frame("b2", true);
    const args = { id: "t0", action: KIN_KEPT_ACTION, ids: ["t0"] };
    expect(await realCommands.sidebarQuery(B, "action", args, 10)).toBeNull();
    expect(loading()).toEqual([]);
    expect(ready().map((m) => [m.name, m.args])).toEqual([["sidebar.action", args]]);
    expect(hiddenFrames.value).toEqual([]);
    expect(toasts.value).toEqual([]);
  });

  it("answers null at once with no frame, or the app not enabled", async () => {
    expect(await realCommands.sidebarQuery(B, "action", { id: "t0" })).toBeNull();
    expect(await realCommands.sidebarQuery("dev.mini.none", "action", { id: "t0" })).toBeNull();
    expect(hiddenFrames.value).toEqual([]);
  });
});

describe("the Browser's refusal reaches the person (round 258)", () => {
  // Round forty-one: "When the Browser no longer keeps the tab, its words say so and Reopen goes for the session." The real
  // Browser answered `not_found` (apps/browser/src/sidebar.ts), which the shell's `sidebarCommand` reads as "no handler here",
  // so its words never showed. It now refuses with `conflict`, as its Undo close does; apps/browser/src/sidebar.test.ts holds
  // the real handler to that against the shell's own `isNoHandler`. Here the real `sidebarCommand` meets a Browser frame.
  const regs: { unregister(): void }[] = [];
  afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); });
  const browserFrame = (error: { code: string; message: string }) => {
    const asked: Record<string, unknown>[] = [];
    const win = {
      postMessage: (m: Record<string, unknown>) => {
        if (m.type !== "command") return;
        asked.push(m);
        queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m.id, error }, source: win as unknown as MessageEventSource, origin: "null" })));
      },
    } as unknown as Window;
    const r = registerFrame({ itemId: "b", appId: B, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
    regs.push(r);
    markReady(r.ctx);
    return asked;
  };
  const WORDS = "That tab is no longer in recently closed tabs, so it can't be reopened.";

  it("says the Browser's own words, then the button goes for the session, as round forty-one meant", async () => {
    vi.mocked(sidebarCommand).mockImplementation(realCommands.sidebarCommand);
    const asked = browserFrame({ code: "conflict", message: WORDS });
    draw();
    pull("t2");
    act(() => must(reopenBtns()[0], "reopen").click());
    await flush();
    expect(asked.map((m) => [m.name, m.args])).toEqual([["sidebar.action", { id: "t0", action: KIN_REOPEN_ACTION }]]);
    expect(toasts.value.map((t) => t.text)).toEqual([WORDS]);
    // Round two hundred and ninety-four: the toast (not quiet, a polite status of its own) already says why in the Browser's
    // words, so the status line no longer adds "A closed tab was not reopened.", which told one refusal twice.
    expect(toasts.value[0]?.quiet).toBeUndefined();
    expect(politeText.value).not.toMatch(/not reopened/);
    expect(reopenBtns()).toHaveLength(0);
    expect(hiddenFrames.value).toEqual([]);
  });

  it("the answer the Browser gave before says nothing at all: `not_found` is read as no handler", async () => {
    vi.mocked(sidebarCommand).mockImplementation(realCommands.sidebarCommand);
    browserFrame({ code: "not_found", message: WORDS });
    draw();
    pull("t2");
    act(() => must(reopenBtns()[0], "reopen").click());
    await flush();
    expect(toasts.value).toEqual([]);
    expect(politeText.value).toBe("A closed tab was not reopened.");
  });
});
