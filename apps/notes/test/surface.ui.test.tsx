// @vitest-environment happy-dom
// One surface in Notes (labs `surface`): with the lab off Notes shows nothing new; on, "Put on a canvas" (More → "Also on…")
// asks the shell to place this note on a canvas as the same object; a linked note says where else it lives, opens it there, follows the canvas's edits,
// sends its own back once saved, can become a separate copy, and Delete says the sticky stays.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { SurfaceState } from "@mini/types/oneSurface";

const PLAN = { id: "n_1", text: "Plan\nfirst line", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), get: vi.fn(async (id: string): Promise<unknown> => { throw Object.assign(new Error(`No note with id ${id}`), { code: "not_found" }); }), search: vi.fn(async () => []), create: vi.fn(),
  update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: (patch.text ?? "").split("\n")[0], pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(async () => true), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
const posted = vi.hoisted(() => [] as { type: string; payload: Record<string, unknown> }[]);
const ui = vi.hoisted(() => ({ setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }));
const view = vi.hoisted(() => ({ params: { noteId: "n_1" } as Record<string, unknown>, slot: "pane" }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async () => {
  const { makeSurface } = await import("../../../sdk/js/src/oneSurface");
  const { makeDuplicate } = await import("../../../sdk/js/src/viewDuplicate");
  const handle = (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; };
  return {
    mini: {
      context: { workspace: "local:ws_1" }, settings: {}, view,
      on: () => () => {}, handle, duplicate: makeDuplicate(handle), surface: makeSurface((type, payload) => { posted.push({ type, payload }); }, handle),
      sidebar: { on: () => () => {} }, ui,
    },
  };
});
import { App } from "../src/App";
import { leave } from "./focus";

/** The value, or a failed test that says what was missing. */
function need<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`missing: ${what}`);
  return v;
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const state = async (s: SurfaceState) => { await act(async () => { await need(handlers.get("surface.state"), "surface.state handler")(s); }); await tick(); };
const button = (re: RegExp) => [...host.querySelectorAll("button")].find((b) => re.test(b.textContent ?? "") || re.test(b.getAttribute("aria-label") ?? ""));
const sent = (type: string) => posted.filter((p) => p.type === type).map((p) => p.payload);
const textarea = () => host.querySelector('textarea[aria-label="Note text"]') as HTMLTextAreaElement;
/** The note toolbar's More menu, and the "Also on" menu its "Also on…" row opens (both portalled: looked up in `document`). */
const more = () => host.querySelector<HTMLButtonElement>('.editor .bar [aria-label="More"]');
const menuRows = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(`[role="menu"][aria-label="${label}"] [role="menuitem"]`)];
const rowName = (b: Element) => b.querySelector(".t")?.firstChild?.textContent;
const openMore = async () => { await act(async () => { need(more(), "More").click(); }); await tick(); };
const moreRow = (name: string) => menuRows("More").find((b) => rowName(b) === name);
const openAlsoOn = async () => { await openMore(); await act(async () => { need(moreRow("Also on…"), "Also on…").click(); }); await tick(); };
/** A row of the "Also on" menu, opening it from More first if it is not open. */
const alsoOn = async (name: string) => { if (!menuRows("Also on").length) await openAlsoOn(); return menuRows("Also on").find((b) => rowName(b) === name); };
const closeMenus = async () => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await tick(); };
const deleteNote = async () => { await openMore(); await act(async () => { need(moreRow("Delete note"), "Delete note").click(); }); };

/** The open note as the shell sees it on a canvas: object rev `rev`, Notes' place last saw `seenRev` (and showed `base`). */
const linked = (text: string, rev = 1, seenRev = rev, base?: string): SurfaceState => ({
  on: true,
  objects: [{ id: "obj_abcd1", text, rev, here: [{ scope: "local:ws_1", item: "n_1", rev: seenRev, ...(base === undefined ? {} : { base }) }], elsewhere: [{ app: "dev.mini.canvas", appName: "Canvas", where: "Launch canvas" }] }],
});

describe("One surface in Notes", () => {
  beforeEach(async () => {
    apiMocks.list.mockResolvedValue([PLAN]);
    apiMocks.update.mockClear(); apiMocks.remove.mockClear(); ui.toast.mockClear();
    posted.length = 0;
    view.params = { noteId: "n_1" };
    await act(async () => { render(<App />, host); });
    await tick();
  });
  afterEach(() => { render(null, host); });

  it("says hello, and with the lab off shows nothing new", async () => {
    expect(sent("surface.hello")).toHaveLength(1);
    expect(host.querySelector(".surface-strip")).toBeNull();
    await state({ on: false, objects: [] });
    expect(host.querySelector(".surface-strip")).toBeNull();
    expect(button(/Put on a canvas/)).toBeUndefined();
  });

  it("'Put on a canvas' asks the shell to place this note, the same note, on a canvas", async () => {
    await state({ on: true, objects: [] });
    { const put = need(await alsoOn("Put on a canvas"), "Put on a canvas"); await act(async () => { put.click(); }); }
    await tick();
    expect(sent("surface.put")).toEqual([{ place: { scope: "local:ws_1", item: "n_1", where: "Notes", params: { noteId: "n_1" } }, text: PLAN.text, to: "dev.mini.canvas" }]);
  });

  it.each([false, true])("does not place a note after the feature turns off, even if re-enabled (%s)", async (reenabled) => {
    await state({ on: true, objects: [] });
    let finish!: (note: typeof PLAN) => void;
    apiMocks.update.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const edited = "Plan\nnew notes";
    await act(() => {
      textarea().value = edited;
      textarea().dispatchEvent(new Event("input", { bubbles: true }));
    });
    { const put = need(await alsoOn("Put on a canvas"), "Put on a canvas"); await act(() => { put.click(); }); }
    expect(apiMocks.update).toHaveBeenCalledWith(PLAN.id, { text: edited }, "local:ws_1", expect.any(Number));
    await state({ on: false, objects: [] });
    if (reenabled) await state({ on: true, objects: [] });
    await act(async () => { finish({ ...PLAN, text: edited }); });
    await tick();
    expect(sent("surface.put")).toEqual([]);
    expect(textarea().value).toBe(edited);
    await state({ on: true, objects: [] });
    { const put = need(await alsoOn("Put on a canvas"), "Put on a canvas"); await act(async () => { put.click(); }); }
    await tick();
    expect(sent("surface.put")).toEqual([{ place: { scope: "local:ws_1", item: PLAN.id, where: "Notes", params: { noteId: PLAN.id } }, text: edited, to: "dev.mini.canvas" }]);
  });

  it("does not place the previous note when another note was selected while its save was pending", async () => {
    const next = { ...PLAN, id: "n_2", title: "Second note", text: "Second note" };
    apiMocks.list.mockResolvedValue([PLAN, next]);
    await act(async () => { render(null, host); });
    await act(async () => { render(<App />, host); });
    await state({ on: true, objects: [] });
    let finish!: (note: typeof PLAN) => void;
    apiMocks.update.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const edited = "Plan: Keep these words local";
    await act(() => {
      textarea().value = edited;
      textarea().dispatchEvent(new Event("input", { bubbles: true }));
    });
    { const put = need(await alsoOn("Put on a canvas"), "Put on a canvas"); await act(() => { put.click(); }); }
    expect(apiMocks.update).toHaveBeenCalledWith(PLAN.id, { text: edited }, "local:ws_1", expect.any(Number));
    const other = [...host.querySelectorAll<HTMLButtonElement>("button.item")].find(row => row.textContent?.includes(next.title));
    await act(() => need(other, "second note").click());
    await act(async () => { finish({ ...PLAN, text: edited }); });
    await vi.waitFor(() => expect(textarea().value).toBe(next.text));
    expect(sent("surface.put")).toEqual([]);
    { const put = need(await alsoOn("Put on a canvas"), "Put on a canvas"); await act(async () => { put.click(); }); }
    await tick();
    expect(sent("surface.put")).toEqual([{ place: { scope: "local:ws_1", item: next.id, where: "Notes", params: { noteId: next.id } }, text: next.text, to: "dev.mini.canvas" }]);
  });

  it("a linked note says where else it lives and opens it there", async () => {
    await state(linked(PLAN.text));
    expect(host.querySelector(".surface-also")?.textContent).toBe("Also on: Launch canvas");
    await act(async () => { need(button(/Open on Launch canvas/), "Open on Launch canvas").click(); });
    expect(sent("surface.open")).toEqual([{ id: "obj_abcd1", app: "dev.mini.canvas" }]);
    expect(await alsoOn("Put on a canvas")).toBeUndefined();
  });

  it("follows an edit made on the canvas, through the same save as typing, and says it has seen it", async () => {
    await state(linked(PLAN.text));
    await state(linked("Plan\nchanged on the canvas", 2, 1));
    expect(apiMocks.update).toHaveBeenCalledWith("n_1", { text: "Plan\nchanged on the canvas" }, "local:ws_1");
    expect(textarea().value).toBe("Plan\nchanged on the canvas");
    expect(sent("surface.seen")).toContainEqual({ id: "obj_abcd1", rev: 2 });
    expect(sent("surface.edit")).toEqual([]);
  });

  it("sends its own edit back once it is saved, never while typing", async () => {
    await state(linked(PLAN.text));
    const ta = textarea();
    ta.value = "Plan\ntyped here";
    await act(async () => { ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await tick();
    expect(sent("surface.edit")).toEqual([]);
    await act(async () => { leave(ta); });
    await tick();
    expect(sent("surface.edit")).toEqual([{ id: "obj_abcd1", text: "Plan\ntyped here" }]);
  });

  it("keeps an edit made here over an older one from the canvas", async () => {
    await state(linked(PLAN.text));
    const ta = textarea();
    ta.value = "Plan\nmine";
    await act(async () => { ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await state(linked("Plan\ntheirs", 2, 1));
    expect(textarea().value).toBe("Plan\nmine");
    expect(apiMocks.update).not.toHaveBeenCalledWith("n_1", { text: "Plan\ntheirs" }, "local:ws_1");
  });

  it("follows a text its own words are already in (two edits joined), and the caret stays with the words it was at", async () => {
    await state(linked(PLAN.text));
    const ta = textarea();
    ta.value = "Plan, June\nfirst line";
    await act(async () => { ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { leave(ta); });
    await tick();
    ta.setSelectionRange(10, 10); // after "June"
    // The canvas's edit crossed it: that text is older than what was just sent, so it is not taken.
    await state(linked("Shopping\nPlan\nfirst line", 2, 1, PLAN.text));
    expect(textarea().value).toBe("Plan, June\nfirst line");
    const edits = sent("surface.edit").length;
    await state(linked("Shopping\nPlan, June\nfirst line", 3, 1, "Plan, June\nfirst line"));
    expect(textarea().value).toBe("Shopping\nPlan, June\nfirst line");
    expect(textarea().selectionStart).toBe("Shopping\nPlan, June".length);
    expect(sent("surface.seen").at(-1)).toEqual({ id: "obj_abcd1", rev: 3 });
    expect(sent("surface.edit")).toHaveLength(edits);
  });

  it("words typed while a newer text is being written here are sent as written from the older one, never as having seen it", async () => {
    await state(linked(PLAN.text));
    let written!: () => void;
    apiMocks.update.mockImplementationOnce(async (id, patch) => { await new Promise<void>((r) => { written = r; }); return { id, text: patch.text ?? "", title: "", pinned: false, createdAt: 1, updatedAt: 4_000 }; });
    await state(linked("Plan\nchanged on the canvas", 2, 1, PLAN.text));
    const ta = textarea();
    ta.value = `${PLAN.text}, mine`;
    await act(async () => { ta.dispatchEvent(new Event("input", { bubbles: true })); });
    written(); await tick();
    expect(textarea().value).toBe(`${PLAN.text}, mine`);
    await act(async () => { leave(ta); });
    await tick();
    expect(sent("surface.seen")).toEqual([]);
    expect(sent("surface.edit")).toEqual([{ id: "obj_abcd1", text: `${PLAN.text}, mine` }]);
  });

  it("a newer text that could not be saved here is not answered with the old one, and is taken when it comes again", async () => {
    await state(linked(PLAN.text));
    apiMocks.update.mockRejectedValueOnce(new Error("The disk is full."));
    await state(linked("Plan\nchanged on the canvas", 2, 1));
    expect(sent("surface.seen")).toEqual([]);
    apiMocks.list.mockResolvedValue([PLAN, { ...PLAN, id: "n_2", text: "Other", title: "Other" }]);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await tick();
    await state(linked("Plan\nchanged on the canvas", 2, 1));
    expect(sent("surface.edit")).toEqual([]);
    expect(textarea().value).toBe("Plan\nchanged on the canvas");
  });

  it("two versions kept: one line and one press; the person sees both whole and keeps one", async () => {
    const st = linked("Plan\nfrom here", 3, 1), o = need(st.objects[0], "object");
    apiMocks.list.mockResolvedValue([{ ...PLAN, text: "Plan\nfrom here" }]);
    await act(async () => { render(null, host); });
    await act(async () => { render(<App />, host); });
    await tick();
    await state({ on: true, objects: [{ ...o, others: [{ where: "Launch canvas", text: "Plan\nfrom the sticky" }] }] });
    const strip = need(host.querySelector(".surface-strip"), "strip");
    expect(strip.querySelector('[role="status"]')?.textContent).toBe("This was changed in two places at once. Both versions are kept.");
    expect([...strip.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Choose a version"]);
    // the link cannot be broken over the version not chosen yet
    expect((await alsoOn("Make a separate copy"))?.disabled).toBe(true);
    await closeMenus();
    await act(async () => { need(button(/Choose a version/), "Choose a version").click(); });
    await tick();
    const dialog = need(document.querySelector('[role="dialog"]'), "dialog");
    expect([...dialog.querySelectorAll("blockquote")].map((q) => [q.getAttribute("aria-label"), q.textContent])).toEqual([["Shown now", "Plan\nfrom here"], ["From Launch canvas", "Plan\nfrom the sticky"]]);
    await act(async () => { need(dialog.querySelector<HTMLButtonElement>('button[aria-label="Keep this version: From Launch canvas"]'), "Keep").click(); });
    expect(sent("surface.choose")).toEqual([{ id: "obj_abcd1", rev: 3, pick: 1 }]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await state(linked("Plan\nfrom the sticky", 4, 3));
    expect(textarea().value).toBe("Plan\nfrom the sticky");
    expect(host.querySelector(".surface-also")?.textContent).toBe("Also on: Launch canvas");
  });

  it("a note over 4,000 characters is not put on a canvas, and says why and what to do", async () => {
    apiMocks.list.mockResolvedValue([{ ...PLAN, text: "x".repeat(4001) }]);
    await act(async () => { render(null, host); });
    await act(async () => { render(<App />, host); });
    await tick();
    await state({ on: true, objects: [] });
    { const put = need(await alsoOn("Put on a canvas"), "Put on a canvas"); await act(async () => { put.click(); }); }
    await tick();
    expect(sent("surface.put")).toEqual([]);
    expect(ui.toastError).toHaveBeenCalledWith("Not put there: a sticky or a card holds 4,000 characters at most, and this note is longer. Shorten it, or put part of it in a new note first.");
  });

  it("a linked note that grew over 4,000 characters tells the shell once, and again when it fits", async () => {
    apiMocks.list.mockResolvedValue([{ ...PLAN, text: "x".repeat(4001) }]);
    await act(async () => { render(null, host); });
    await act(async () => { render(<App />, host); });
    await tick();
    await state(linked(PLAN.text));
    expect(sent("surface.long")).toEqual([{ id: "obj_abcd1", long: true }]);
    expect(sent("surface.edit")).toEqual([]);
    const ta = textarea();
    ta.value = "Plan, short again";
    await act(async () => { ta.dispatchEvent(new Event("input", { bubbles: true })); });
    // saved by the pause after typing
    await vi.waitFor(() => expect(sent("surface.edit")).toHaveLength(1), { timeout: 3000 });
    expect(sent("surface.long").at(-1)).toEqual({ id: "obj_abcd1", long: false });
    expect(sent("surface.edit")).toEqual([{ id: "obj_abcd1", text: "Plan, short again" }]);
  });

  it("a linked note that went to Trash while Notes was closed is unlinked once Notes has read its notes again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const st = linked(PLAN.text), o = need(st.objects[0], "object");
      await state({ on: true, objects: [{ ...o, here: [{ scope: "local:ws_1", item: "n_gone", rev: 1 }] }] });
      expect(sent("surface.unlink")).toEqual([]);
      await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
      expect(sent("surface.unlink")).toEqual([{ id: "obj_abcd1", why: "deleted" }]);
    } finally { vi.useRealTimers(); }
  });

  it("a linked note that is only older than the notes the list holds stays linked", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const st = linked(PLAN.text), o = need(st.objects[0], "object");
      apiMocks.get.mockImplementation(async (id) => ({ ...PLAN, id }));
      await state({ on: true, objects: [{ ...o, here: [{ scope: "local:ws_1", item: "n_old", rev: 1 }] }] });
      await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
      expect(sent("surface.unlink")).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it("'Make a separate copy' breaks the link and leaves both texts as they are", async () => {
    await state(linked(PLAN.text));
    expect(button(/Make a separate copy/)).toBeUndefined();
    await alsoOn("Make a separate copy");
    const rows = [...document.querySelectorAll('[role="menu"][aria-label="Also on"] [role="menuitem"], [role="menu"][aria-label="Also on"] [role="separator"]')];
    expect(rows.map((r) => r.getAttribute("role") === "separator" ? "-" : rowName(r))).toEqual(["Open on Launch canvas", "Put on a board", "-", "Make a separate copy"]);
    { const copy = need(await alsoOn("Make a separate copy"), "Make a separate copy"); await act(async () => { copy.click(); }); }
    await tick();
    expect(sent("surface.unlink")).toEqual([{ id: "obj_abcd1", why: "copy" }]);
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(ui.toast).toHaveBeenCalledWith(expect.stringMatching(/^Separate now: Launch canvas keeps its own copy/));
    expect(host.querySelector(".surface-also")).toBeNull();
  });

  it("Delete says the sticky stays, deletes only this note, and lets the canvas go its own way", async () => {
    await state(linked(PLAN.text));
    await deleteNote();
    expect(host.querySelector(".surface-delete")?.textContent).toBe("It stays on Launch canvas, which no longer follows this note.");
    await act(async () => { need([...host.querySelectorAll("button")].find((b) => b.textContent === "Delete"), "Delete").click(); });
    await tick();
    expect(apiMocks.remove).toHaveBeenCalledTimes(1);
    expect(apiMocks.remove).toHaveBeenCalledWith("n_1", "local:ws_1");
    expect(sent("surface.unlink")).toEqual([{ id: "obj_abcd1", why: "deleted" }]);
    expect(ui.toast).toHaveBeenCalledWith("Note moved to Trash. Still on Launch canvas.", expect.anything());
  });

  it("a note trashed by Passing paper's discard is unlinked too, and says the sticky stays", async () => {
    const copy = { ...PLAN, id: "n_copy", text: "Copy of Plan\nfirst line", title: "Copy of Plan" };
    apiMocks.create.mockResolvedValue({ id: "n_copy", note: copy });
    await act(async () => { await need(handlers.get("view.duplicate"), "view.duplicate")({ params: { noteId: "n_1" } }); });
    await tick();
    apiMocks.list.mockResolvedValue([PLAN, copy]);
    const st = linked(copy.text);
    await state({ on: true, objects: [{ ...need(st.objects[0], "object"), here: [{ scope: "local:ws_1", item: "n_copy", rev: 1 }] }] });
    let out: unknown;
    await act(async () => { out = await need(handlers.get("view.duplicate.discard"), "discard")({ params: { noteId: "n_copy" } }); });
    await tick();
    expect(out).toEqual({ deleted: true });
    expect(apiMocks.remove).toHaveBeenCalledWith("n_copy", "local:ws_1");
    expect(sent("surface.unlink")).toEqual([{ id: "obj_abcd1", why: "deleted" }]);
    expect(ui.toast).toHaveBeenCalledWith("Note moved to Trash. Still on Launch canvas.");
  });

  it("'Put on a board' asks the shell to place this note, the same note, in Board", async () => {
    await state({ on: true, objects: [] });
    // a note that lives nowhere else shows no strip: the places are in More → "Also on…"
    expect(host.querySelector(".surface-strip")).toBeNull();
    expect(button(/Put on a canvas/)).toBeUndefined();
    expect(await alsoOn("Put on a canvas")).toBeDefined();
    { const put = need(await alsoOn("Put on a board"), "Put on a board"); await act(async () => { put.click(); }); }
    await tick();
    expect(sent("surface.put")).toEqual([{ place: { scope: "local:ws_1", item: "n_1", where: "Notes", params: { noteId: "n_1" } }, text: PLAN.text, to: "dev.mini.teamboard" }]);
  });

  it("a note on a canvas can also go on a board; on both, it says so, opens either, and offers neither again", async () => {
    await state(linked(PLAN.text));
    expect(await alsoOn("Put on a board")).toBeDefined();
    await closeMenus();
    const both: SurfaceState = { on: true, objects: [{ ...need(linked(PLAN.text).objects[0], "object"), elsewhere: [
      { app: "dev.mini.canvas", appName: "Canvas", where: "Launch canvas" }, { app: "dev.mini.teamboard", appName: "Board", where: "Personal board" },
    ] }] };
    await state(both);
    expect(host.querySelector(".surface-also")?.textContent).toBe("Also on: Launch canvas, Personal board");
    expect(await alsoOn("Put on a board")).toBeUndefined();
    expect(await alsoOn("Put on a canvas")).toBeUndefined();
    await closeMenus();
    await act(async () => { need(button(/Open on Personal board/), "Open on Personal board").click(); });
    expect(sent("surface.open")).toEqual([{ id: "obj_abcd1", app: "dev.mini.teamboard" }]);
    await deleteNote();
    expect(host.querySelector(".surface-delete")?.textContent).toBe("It stays on Launch canvas and Personal board, which no longer follow this note.");
  });

  it("while it is on its way somewhere, no second 'Put on' is offered", async () => {
    await state({ on: true, objects: [{ id: "obj_abcd1", text: PLAN.text, rev: 1, here: [{ scope: "local:ws_1", item: "n_1", rev: 1 }], elsewhere: [], pending: { app: "dev.mini.teamboard", appName: "Board" } }] });
    expect(host.querySelector(".surface-also")?.textContent).toBe("On its way to Board…");
    expect(menuRows("Also on").length).toBe(0);
    await openAlsoOn();
    expect(menuRows("Also on").filter((b) => rowName(b)?.startsWith("Put on")).map((b) => b.disabled)).toEqual([true, true]);
  });

  it("'Also on…' offers the places the shell offers, a canvas and your board, and picking one puts this same note there", async () => {
    await state({ on: false, objects: [] });
    await openMore();
    expect(moreRow("Also on…")).toBeUndefined();
    await closeMenus();
    await state({ on: true, objects: [] });
    await openAlsoOn();
    const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
    expect(items().map((b) => b.querySelector(".t")?.firstChild?.textContent)).toEqual(["Put on a canvas", "Put on a board"]);
    await act(async () => { need(items().find((b) => b.textContent?.startsWith("Put on a board")), "Put on a board").click(); });
    await tick();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(sent("surface.put")).toEqual([{ place: { scope: "local:ws_1", item: "n_1", where: "Notes", params: { noteId: "n_1" } }, text: PLAN.text, to: "dev.mini.teamboard" }]);
  });

  it("'Also on…' on a note already on a canvas opens it there and offers only the board", async () => {
    await state(linked(PLAN.text));
    await openAlsoOn();
    const items = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
    expect(items.map((b) => b.querySelector(".t")?.firstChild?.textContent)).toEqual(["Open on Launch canvas", "Put on a board", "Make a separate copy"]);
    await act(async () => { need(items[0], "Open on Launch canvas").click(); });
    expect(sent("surface.open")).toEqual([{ id: "obj_abcd1", app: "dev.mini.canvas" }]);
  });

  it("takes a sticky or a card put in Notes from its side as a new note on this device, the same object, and sends nothing back", async () => {
    const made = { id: "n_new", text: "Book the room\nThursday", title: "Book the room", pinned: false, createdAt: 5, updatedAt: 5 };
    apiMocks.create.mockResolvedValue({ id: "n_new", note: made });
    const out = await need(handlers.get("surface.take"), "surface.take handler")({ id: "obj_new01", text: made.text });
    expect(apiMocks.create).toHaveBeenCalledWith(made.text, false, "local:ws_1");
    expect(out).toEqual({ place: { scope: "local:ws_1", item: "n_new", where: "Notes", params: { noteId: "n_new" } } });
    apiMocks.list.mockResolvedValue([PLAN, made]);
    await state({ on: true, objects: [{ id: "obj_new01", text: made.text, rev: 1, here: [{ scope: "local:ws_1", item: "n_new", rev: 1 }], elsewhere: [{ app: "dev.mini.canvas", appName: "Canvas", where: "Launch canvas" }] }] });
    expect(sent("surface.edit")).toEqual([]);
    expect(apiMocks.update).not.toHaveBeenCalled();
  });

  it("a note whose only other place was deleted there (held for its Undo) shows nothing linked and offers both places again", async () => {
    await state({ on: true, objects: [{ id: "obj_abcd1", text: PLAN.text, rev: 1, here: [{ scope: "local:ws_1", item: "n_1", rev: 1 }], elsewhere: [] }] });
    expect(host.querySelector('[aria-label="Where else this note lives"]')).toBeNull();
    expect(await alsoOn("Put on a canvas")).toBeDefined();
    expect(await alsoOn("Put on a board")).toBeDefined();
  });
});
