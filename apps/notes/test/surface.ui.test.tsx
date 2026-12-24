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
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(),
  update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: (patch.text ?? "").split("\n")[0], pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(async () => true), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
const posted = vi.hoisted(() => [] as { type: string; payload: Record<string, unknown> }[]);
const ui = vi.hoisted(() => ({ setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }));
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

/** The open note as the shell sees it on a canvas: object rev `rev`, Notes' place last saw `seenRev`. */
const linked = (text: string, rev = 1, seenRev = rev): SurfaceState => ({
  on: true,
  objects: [{ id: "obj_abcd1", text, rev, here: [{ scope: "local:ws_1", item: "n_1", rev: seenRev }], elsewhere: [{ app: "dev.mini.canvas", appName: "Canvas", where: "Launch canvas" }] }],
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

  it.each(["separate", "batched"] as const)("retires the focused Also on menu with %s settings", async (delivery) => {
    const targets = () => menuRows("Also on");
    const names = ["Put on a canvas", "Put on a board"];
    await state({ on: true, objects: [] });
    const before = [...posted], creates = apiMocks.create.mock.calls.length;
    await openAlsoOn();
    expect(targets().map(rowName)).toEqual(names);
    const opener = need(more(), "More opener");
    const note = textarea();
    const active = need(targets()[0], "first picker item");
    await act(() => active.focus());
    expect(document.activeElement).toBe(active);
    expect(targets().map(rowName)).toEqual(names);
    expect(opener.getAttribute("aria-expanded")).toBe("true");

    if (delivery === "separate") {
      await state({ on: false, objects: [] });
      expect(targets()).toHaveLength(0);
      await state({ on: true, objects: [] });
    } else {
      const receive = need(handlers.get("surface.state"), "surface.state handler");
      await act(() => { receive({ on: false, objects: [] }); receive({ on: true, objects: [] }); });
      await tick();
    }
    expect(textarea()).toBe(note);
    expect(note.value).toBe(PLAN.text);
    expect(posted).toEqual(before);
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(apiMocks.create).toHaveBeenCalledTimes(creates);
    expect(targets()).toHaveLength(0);
    expect(more()).toBe(opener);
    expect(opener.getAttribute("aria-expanded")).toBe("false");
    expect(active.isConnected).toBe(false);
    expect(document.activeElement).toBe(opener);

    await openAlsoOn();
    expect(targets().map(rowName)).toEqual(names);
    await closeMenus();
    expect(targets()).toHaveLength(0);
    expect(document.activeElement).toBe(opener);
    expect(posted).toEqual(before);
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
    expect(apiMocks.update).toHaveBeenCalledWith(PLAN.id, { text: edited }, "local:ws_1");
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
    expect(apiMocks.update).toHaveBeenCalledWith(PLAN.id, { text: edited }, "local:ws_1");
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
    await act(async () => { ta.dispatchEvent(new Event("blur")); });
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

  it("keeps newer local text when a Canvas save finishes during the local save", async () => {
    await state(linked(PLAN.text));
    const theirs = "Plan\nCanvas edit";
    const mine = "Plan\nNewer local draft";
    let finishCanvas!: (note: typeof PLAN) => void;
    let finishLocal!: (note: typeof PLAN) => void;
    const canvas = new Promise<typeof PLAN>((resolve) => { finishCanvas = resolve; });
    const local = new Promise<typeof PLAN>((resolve) => { finishLocal = resolve; });
    apiMocks.update.mockReturnValueOnce(canvas).mockReturnValueOnce(local);
    try {
      await state(linked(theirs, 2, 1));
      expect(apiMocks.update).toHaveBeenCalledExactlyOnceWith(PLAN.id, { text: theirs }, "local:ws_1");
      const ta = textarea();
      await act(() => { ta.value = mine; ta.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(() => { ta.dispatchEvent(new Event("blur")); });
      await tick();
      expect(apiMocks.update.mock.calls).toEqual([
        [PLAN.id, { text: theirs }, "local:ws_1"],
        [PLAN.id, { text: mine }, "local:ws_1"],
      ]);
      expect(textarea()).toBe(ta);
      expect(ta.value).toBe(mine);
      expect(host.querySelector(".foot")?.textContent).toContain("Saving…");
      await act(async () => { finishCanvas({ ...PLAN, text: theirs, updatedAt: 4_000 }); await canvas; });
      await tick();
      expect(sent("surface.seen")).toEqual([{ id: "obj_abcd1", rev: 2 }]);
      expect(sent("surface.edit")).toEqual([]);
      expect(host.querySelector(".foot")?.textContent).toContain("Saving…");
      expect(ta.value).toBe(mine);
    } finally {
      await act(async () => { finishCanvas({ ...PLAN, text: theirs, updatedAt: 4_000 }); finishLocal({ ...PLAN, text: mine, updatedAt: 5_000 }); await Promise.all([canvas, local]); });
      await tick();
    }
    expect(textarea().value).toBe(mine);
    expect(apiMocks.update).toHaveBeenCalledTimes(2);
    expect(host.querySelector(".foot")?.textContent).toContain("Saved");
    expect(sent("surface.edit")).toEqual([{ id: "obj_abcd1", text: mine }]);
  });

  it("still follows a Canvas edit if its note is opened unchanged while saving", async () => {
    const other = { ...PLAN, id: "n_2", text: "Other\nsecond note", title: "Other" };
    apiMocks.list.mockResolvedValue([PLAN, other]);
    await act(() => { render(null, host); });
    view.params = { noteId: other.id };
    await act(() => { render(<App />, host); });
    await tick();
    expect(textarea().value).toBe(other.text);
    const theirs = "Plan\nCanvas edit";
    let finish!: (note: typeof PLAN) => void;
    const receipt = new Promise<typeof PLAN>((resolve) => { finish = resolve; });
    apiMocks.update.mockReturnValueOnce(receipt);
    try {
      await state(linked(PLAN.text));
      await state(linked(theirs, 2, 1));
      expect(apiMocks.update).toHaveBeenCalledExactlyOnceWith(PLAN.id, { text: theirs }, "local:ws_1");
      const row = [...host.querySelectorAll<HTMLButtonElement>("button.item")].find((b) => b.textContent?.includes(PLAN.title));
      await act(() => { need(row, "Plan note").click(); });
      await tick();
      expect(textarea().value).toBe(PLAN.text);
    } finally {
      await act(async () => { finish({ ...PLAN, text: theirs, updatedAt: 4_000 }); await receipt; });
      await tick();
    }
    expect(textarea().value).toBe(theirs);
    expect(sent("surface.seen")).toEqual([{ id: "obj_abcd1", rev: 2 }]);
    expect(apiMocks.update).toHaveBeenCalledTimes(1);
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

  it("'Put on a board' asks the shell to place this note, the same note, on the Team board", async () => {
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
      { app: "dev.mini.canvas", appName: "Canvas", where: "Launch canvas" }, { app: "dev.mini.teamboard", appName: "Team board", where: "Personal board" },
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

  it("keeps a pending board separate from an already confirmed canvas", async () => {
    const canvas = linked(PLAN.text);
    const object = need(canvas.objects[0], "linked note");
    const waiting: SurfaceState = { on: true, objects: [{ ...object, pending: { app: "dev.mini.teamboard", appName: "Team board" } }] };
    const landed: SurfaceState = { on: true, objects: [{ ...object, elsewhere: [...object.elsewhere, { app: "dev.mini.teamboard", appName: "Team board", where: "Personal board" }] }] };
    const strip = () => need(host.querySelector(".surface-strip"), "where the note lives");
    const opens = () => [...strip().querySelectorAll("button")].map((b) => b.textContent);
    const pending = () => strip().querySelector(".surface-pending")?.textContent;
    const before = [...posted];

    await state(canvas);
    const openCanvas = strip().querySelector("button");
    expect(opens()).toEqual(["Open on Launch canvas"]);
    expect(pending()).toBeUndefined();
    // A transient repeat of the confirmed Canvas does not duplicate its destination or claim another wait.
    await state({ on: true, objects: [{ ...object, pending: { app: "dev.mini.canvas", appName: "Canvas" } }] });
    expect(strip().querySelector("button")).toBe(openCanvas);
    expect(pending()).toBeUndefined();
    expect(opens()).toEqual(["Open on Launch canvas"]);
    await state(waiting);
    expect(strip().querySelector(".surface-also")?.textContent).toBe("Also on: Launch canvas");
    expect(strip().querySelector("button")).toBe(openCanvas);
    expect(pending()).toBe("On its way to Team board…");
    expect(opens()).toEqual(["Open on Launch canvas"]);

    await state(canvas); // canceled instead of created
    expect(pending()).toBeUndefined();
    expect(opens()).toEqual(["Open on Launch canvas"]);
    await state(waiting);
    await state(landed); // only the confirmed board appears as a destination
    expect(pending()).toBeUndefined();
    expect(strip().querySelector(".surface-also")?.textContent).toBe("Also on: Launch canvas, Personal board");
    expect(opens()).toEqual(["Open on Launch canvas", "Open on Personal board"]);
    expect(textarea().value).toBe(PLAN.text);
    expect(posted).toEqual(before);
    expect(apiMocks.update).not.toHaveBeenCalled();
  });

  it("while it is on its way somewhere, no second 'Put on' is offered", async () => {
    await state({ on: true, objects: [{ id: "obj_abcd1", text: PLAN.text, rev: 1, here: [{ scope: "local:ws_1", item: "n_1", rev: 1 }], elsewhere: [], pending: { app: "dev.mini.teamboard", appName: "Team board" } }] });
    expect(host.querySelector(".surface-also")?.textContent).toBe("On its way to Team board…");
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
