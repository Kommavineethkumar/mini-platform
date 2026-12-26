// @vitest-environment happy-dom
// Take a file along (Labs, core switch `labs.filedrag`; src/drag/useCarry.tsx): what Files tells Mini of a drag, what the pointer
// carries, and the row in More that does the same without a mouse. Moving within Files stays as it was. The real worker, a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { carriedWith } from "../src/drag/useCarry";
import { sheetOf } from "../src/drag/sheet";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { closeMore, menuItem, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx>, moved: [] as unknown[] }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      list: (path = "", includeHidden = false) => worker["files.list.v1"]({ path, includeHidden }, ctx()),
      search: (query: string, path = "") => worker["files.search.v1"]({ query, path }, ctx()),
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      checkpoints: (path?: string) => worker["files.checkpoint.list.v1"](path ? { path } : {}, ctx()),
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
      trash: () => worker["files.trash.list.v1"](undefined, ctx()),
      move: async (path: string, to: string) => { disk.moved.push([path, to]); return worker["files.move.v1"]({ path, to }, ctx()); },
    },
  };
});
const sdk = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, listeners: new Map<string, Set<(value: unknown) => void>>(), saved: new Map<string, unknown>(),
  carry: vi.fn(), offer: vi.fn(async (_files: unknown, _at?: unknown) => true), toast: vi.fn(),
}));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" }, get settings() { return sdk.settings; }, visible: true,
  view: { params: {}, slot: "full-page" },
  on: (event: string, fn: (value: unknown) => void) => { const all = sdk.listeners.get(event) ?? new Set(); sdk.listeners.set(event, all.add(fn)); return () => { all.delete(fn); }; },
  handle: () => () => {},
  files: { carry: sdk.carry, offer: sdk.offer },
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {} },
  kv: { get: async (key: string) => sdk.saved.get(key), set: async (key: string, value: unknown) => { sdk.saved.set(key, value); } },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
const lab = (on: boolean) => act(async () => { for (const fn of sdk.listeners.get("command") ?? []) fn({ name: "labs.filedrag", args: { on } }); await Promise.resolve(); });
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
afterEach(async () => { await lab(false); await act(() => render(null, root)); sdk.settings = {}; sdk.saved.clear(); disk.moved = []; for (const m of [sdk.carry, sdk.offer, sdk.toast]) m.mockClear(); sdk.offer.mockImplementation(async () => true); });

const row = (name: string) => { const el = [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.dataset.flipKey === name); if (!el) throw new Error(`no row ${name}`); return el; };
async function mount(files: Record<string, string>, settings: Record<string, unknown> = {}) {
  sdk.settings = settings;
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelectorAll('[role="option"]').length).toBeGreaterThan(0));
  await settle();
}
/** One drag of a row, over `over` when given. What it left in the drag's data, and the picture it was given. */
async function drag(name: string, over?: Element | null) {
  const data = new Map<string, string>();
  let image = "";
  const dataTransfer = { setData: (t: string, v: string) => { data.set(t, v); }, get types() { return [...data.keys()]; }, files: [], items: [], effectAllowed: "all", dropEffect: "none", setDragImage: (el: Element) => { image = `${el.querySelectorAll(".carry-sheet").length}:${el.querySelector(".carry-name")?.textContent}:${el.querySelector(".carry-count")?.textContent ?? ""}`; } };
  const send = async (type: string, target: Element) => { await act(() => { target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer })); }); };
  // happy-dom has no drag properties, so Preact listens there for the name as it is written in the view.
  const named = (type: "DragStart" | "DragOver" | "Drop") => (`on${type.toLowerCase()}` in root ? type.toLowerCase() : type);
  await send(named("DragStart"), row(name));
  const effect = dataTransfer.effectAllowed;
  if (over) { await send(named("DragOver"), over); await send(named("Drop"), over); }
  await send("dragend", row(name));
  await settle();
  return { data, image, effect };
}

const NOTES = { path: "notes.md", name: "notes.md", kind: "file" }, SEA = { path: "sea.png", name: "sea.png", kind: "picture" };

describe("dragging a row", () => {
  it("says nothing while the switch is off", async () => {
    await mount({ "notes.md": "n" });
    const { data, image, effect } = await drag("notes.md");
    expect(sdk.carry).not.toHaveBeenCalled();
    expect(sdk.offer).not.toHaveBeenCalled();
    expect([[...data.keys()], image, effect]).toEqual([["application/x-mini-files-move"], "", "move"]);
  });
  it("tells Mini what was picked up and when it is over; the drag itself carries only marks", async () => {
    await mount({ "notes.md": "n", "sea.png": "p" });
    await lab(true);
    const { data, image, effect } = await drag("sea.png");
    expect(sdk.carry.mock.calls).toEqual([[[SEA]], [null]]);
    expect([...data.values()]).toEqual(["1", "1"]);
    expect([image, effect]).toEqual(["1:sea.png:", "copyMove"]);
    expect(document.querySelector(".carry")?.isConnected ?? false).toBe(true);
    await new Promise((r) => setTimeout(r, 1));
    expect(document.querySelector(".carry")).toBeNull();
  });
  it("still moves a file onto a folder here", async () => {
    await mount({ "README.md": "# Hello", "notes.md": "n", "Plans/a.md": "a" });
    await lab(true);
    await drag("notes.md", row("Plans").querySelector(".file-name"));
    await vi.waitFor(() => expect(disk.moved).toEqual([["notes.md", "Plans"]]));
  });
  it("takes every picked row along, or the one dragged when it is not among them, and moves none of them here", async () => {
    await mount({ "a.txt": "a", "notes.md": "n", "sea.png": "p", "Plans/a.md": "a" }, { labsPick: true });
    await lab(true);
    for (const name of ["notes.md", "sea.png"]) await act(() => { row(name).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
    const { image } = await drag("notes.md", row("Plans"));
    expect(sdk.carry.mock.calls[0]).toEqual([[NOTES, SEA]]);
    expect(image).toBe("2:notes.md:2");
    expect(disk.moved).toEqual([]);
    sdk.carry.mockClear();
    await drag("a.txt");
    expect(sdk.carry.mock.calls[0]).toEqual([[{ path: "a.txt", name: "a.txt", kind: "file" }]]);
  });
  it("leaves out what Files keeps closed or that is gone", () => {
    const shown = [{ path: ".env", kind: "file", blocked: true }, { path: "old.md", kind: "file", gone: true }, { path: "Plans", kind: "dir" }, { path: "notes.md", kind: "file" }];
    expect(carriedWith("notes.md", shown, () => true)).toEqual([{ path: "Plans", name: "Plans", kind: "folder" }, NOTES]);
    expect(carriedWith(".env", shown)).toEqual([]);
  });
  it("shows three sheets at most, and how many there are", () => {
    const box = sheetOf(Array.from({ length: 7 }, (_, i) => ({ path: `f${i}.pdf`, name: `f${i}.pdf`, kind: "file" as const })), document);
    expect(box.querySelectorAll(".carry-sheet")).toHaveLength(3);
    expect(box.textContent).toBe("PDFf0.pdf7");
  });
});

describe("Add to an open app…", () => {
  const LABEL = "Add to an open app…";
  const openFile = async (name: string) => { await press(row(name)); await vi.waitFor(() => expect(root.querySelector(".preview-title h2")?.textContent).toBe(name)); await settle(); };
  it("is in the open file's More only while an open pane takes it, and hands the menu to Mini", async () => {
    await mount({ "notes.md": "n" });
    await openFile("notes.md");
    await openMore(root, "file");
    expect(menuItem(LABEL)).toBeNull();
    await closeMore(root);
    await lab(true);
    await settle();
    expect(sdk.offer).toHaveBeenLastCalledWith([NOTES]);
    await openMore(root, "file");
    // This file's menu is full: the row waits behind "More…" with the other rare ones.
    expect(document.querySelectorAll('[role="menu"] [role="menuitem"]').length).toBeLessThanOrEqual(10);
    await press(menuItem("More…"));
    const item = menuItem(LABEL);
    expect(item).not.toBeNull();
    await press(item);
    expect(sdk.offer).toHaveBeenLastCalledWith([NOTES], { x: expect.any(Number), y: expect.any(Number) });
    // The note was closed: Mini says so, Files asks again, and the row goes.
    sdk.offer.mockImplementation(async () => false);
    await lab(true);
    await settle();
    await openMore(root, "file");
    await press(menuItem("More…"));
    expect(menuItem("Run a recipe on this…")).not.toBeNull();
    expect(menuItem(LABEL)).toBeNull();
  });
  it("shows at once where the menu has room, as for a picture", async () => {
    await mount({ "sea.png": "p" });
    await lab(true);
    await openFile("sea.png");
    await openMore(root, "file");
    expect(menuItem(LABEL)).not.toBeNull();
    expect(document.querySelectorAll('[role="menu"] [role="menuitem"]').length).toBeLessThanOrEqual(10);
  });
});
