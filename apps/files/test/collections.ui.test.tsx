// @vitest-environment happy-dom
// Collections of files (Labs), as a person meets them: the view runs against the real worker on a fake disk, and both keep collections in one store.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { keyOf, PREFIX, type Collection } from "../src/collections/model";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
// happy-dom has no `ondragstart`, so Preact listens there for the name as it is written in the view.
import { menuItem, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      list: async (path = "", includeHidden = false) => worker["files.list.v1"]({ path, includeHidden }, ctx()),
      search: (query: string, path = "") => worker["files.search.v1"]({ query, path }, ctx()),
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      checkpoints: (path?: string) => worker["files.checkpoint.list.v1"](path ? { path } : {}, ctx()),
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
      trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
      trash: () => worker["files.trash.list.v1"](undefined, ctx()),
      create: (path: string, content = "") => worker["files.create.v1"]({ path, content }, ctx()),
      createFolder: (path: string) => worker["files.folder.create.v1"]({ path }, ctx()),
      copy: (path: string, to?: string) => worker["files.copy.v1"]({ path, ...(to === undefined ? {} : { to }) }, ctx()),
      move: (path: string, to: string) => worker["files.move.v1"]({ path, to }, ctx()),
      rename: (path: string, name: string) => worker["files.rename.v1"]({ path, name }, ctx()),
      restoreTrash: (id: string) => worker["files.trash.restore.v1"]({ id }, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({ toast: vi.fn(), toastError: vi.fn(), kv: 0, settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>() }));
vi.mock("@mini/sdk", () => {
  const store = () => disk.fake.store, own = (key: string) => { if (key.startsWith(PREFIX)) sdk.kv++; };
  return { mini: {
    get context() { return sdk.context; },
    get settings() { return sdk.settings; },
    view: { params: {}, slot: "full-page" },
    on: (event: string, fn: (value: unknown) => void) => { const all = sdk.listeners.get(event) ?? new Set(); sdk.listeners.set(event, all.add(fn)); return () => { all.delete(fn); }; },
    handle: () => () => {},
    cap: async () => { throw new Error("no such operation"); },
    fs: { watch: async () => () => {}, stat: async () => ({ exists: true, kind: "file" }), read: async () => "" },
    intents: { send: async () => ({ ok: true }) },
    ui: { openView: () => {}, setTitle: () => {}, toast: sdk.toast, toastError: sdk.toastError },
    kv: {
      get: async (key: string) => { own(key); return structuredClone(store().get(key)); },
      list: async (prefix = "") => { own(prefix); return [...store().keys()].filter((k) => k.startsWith(prefix)); },
      set: async (key: string, value: unknown) => { own(key); store().set(key, structuredClone(value)); },
      delete: async (key: string) => { store().delete(key); },
      compareExchange: async (key: string, was: unknown, value: unknown) => {
        if (JSON.stringify(store().get(key)) !== JSON.stringify(was)) return false;
        if (value === undefined) store().delete(key); else store().set(key, structuredClone(value));
        return true;
      },
    },
  } };
});
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => { await act(() => render(null, root)); vi.clearAllMocks(); sdk.kv = 0; sdk.context = { workspace: "fixture" }; });

const FILES: Record<string, string> = { "Bills/May.pdf": "1", "Bills/June.pdf": "12", "Trip/plan.md": "# Plan\n", "Trip/hotel.md": "Hotel\n", "Notes.md": "Notes\n", "Ideas.md": "Ideas\n" };
const ID = "c_0000000000000001", OTHER = "c_0000000000000002";
const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, ms / 6)); }); };
const tell = async (event: string, value: unknown) => { await act(async () => { for (const fn of sdk.listeners.get(event) ?? []) fn(value); }); await settle(30); };
const undo = () => tell("command", { name: "toast.action", args: { action: "Undo change" } });
const item = (path: string, more: object = {}) => ({ path, kind: "file", at: 1, ...more });
const coll = (name: string, items: object[] = [], more: object = {}, id = ID) => ({ id, name, colour: "teal", icon: "star", at: 1, changed: 1, items, ...more });
async function mount(all: ReturnType<typeof coll>[] = [], settings: Record<string, unknown> = { labsCollections: true }, files = FILES) {
  sdk.settings = settings;
  disk.fake = fakeCtx(files);
  (disk.fake.ctx as { settings: unknown }).settings = settings;
  for (const c of all) disk.fake.store.set(keyOf(c.id), c);
  await act(() => render(<App />, root));
  await waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle(30);
}
const kept = (id = ID) => disk.fake.store.get(keyOf(id)) as Collection | undefined;
const paths = (id = ID) => kept(id)?.items.map((i) => i.path);
const all = () => [...disk.fake.store].filter(([k]) => k.startsWith(PREFIX)).map(([, v]) => v as Collection);
const button = (text: string, scope: ParentNode | null = document) => [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === text) ?? null;
const listRow = (path: string) => root.querySelector<HTMLElement>(`.file-list [data-flip-key="${path}"]`);
const menuOf = async (el: Element | null | undefined) => { await act(() => { el?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 5, clientY: 5 })); }); };
const type = async (el: HTMLInputElement | HTMLTextAreaElement | null | undefined, text: string) => { await act(() => { if (el) { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); } }); };
const pick = async (el: HTMLSelectElement | null | undefined, value: string) => { await act(() => { if (el) { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); } }); await settle(10); };
const labelled = (text: string) => { const l = [...document.querySelectorAll("label")].find((x) => x.textContent === text); return document.getElementById(l?.getAttribute("for") ?? ""); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const home = () => root.querySelector<HTMLElement>('section[aria-label="Collections"]');
const page = () => root.querySelector<HTMLElement>(".coll-page");
/** The pages and their forms load when they are first wanted, which takes longer while other suites run beside this one. */
function waitFor<T>(f: () => T | Promise<T>) { return vi.waitFor(f, { timeout: 4000 }); }
const openHome = async () => { await openMore(root); await press(menuItem("Collections")); await waitFor(() => expect(home()).not.toBeNull()); await settle(60); };
const openOne = async (name = "Trip") => { await openHome(); await press([...(home()?.querySelectorAll<HTMLElement>(".coll-card-open") ?? [])].find((b) => b.textContent?.includes(name))); await waitFor(() => expect(page()).not.toBeNull()); await settle(60); };
const rows = () => [...(page()?.querySelectorAll<HTMLElement>(".coll-row") ?? [])];
const names = () => rows().map((r) => r.querySelector(".coll-name")?.textContent);
const rowOf = (name: string) => rows().find((r) => r.querySelector(".coll-name")?.textContent === name);
const key = async (el: Element | null | undefined, k: string, more: object = {}) => { await act(() => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(60); };

it("switch off: no row, no page, and nothing is read", async () => {
  await mount([coll("Trip")], {});
  await openMore(root); expect(menuItem("Rename folder") ?? menuItem("Open Trash")).not.toBeNull(); expect(menuItem("Collections")).toBeNull();
  await menuOf(listRow("Notes.md")); expect(menuItem("Rename")).not.toBeNull(); expect(menuItem("Add to a collection…")).toBeNull();
  expect(sdk.kv).toBe(0);
});

it("an empty page offers the first one, and a file goes into a new one from its own menu", async () => {
  await mount();
  await openHome(); expect(home()?.textContent).toContain("Keep files together, wherever they are");
  await key(home()?.querySelector("button"), "Escape"); expect(home()).toBeNull();
  await menuOf(listRow("Notes.md")); await press(menuItem("Add to a collection…")); await waitFor(() => expect(dialog()).not.toBeNull());
  await press(button("New collection…", dialog())); await waitFor(() => expect(labelled("Name")).not.toBeNull());
  await press(button("Make it with this")); expect(dialog()?.textContent).toContain("Give it a name."); expect(all()).toHaveLength(0);
  await type(labelled("Name") as HTMLInputElement, "  Lisbon   trip "); await press(button("Make it with this")); await settle(40);
  expect(dialog()).toBeNull(); expect(all()[0]).toMatchObject({ name: "Lisbon trip", items: [{ path: "Notes.md", kind: "file", size: 6 }] });
  // The next one goes into it in two presses, with Undo; the file itself stays.
  await menuOf(listRow("Ideas.md")); await press(menuItem("Add to a collection…")); await waitFor(() => expect(dialog()?.querySelector(".coll-choice")).not.toBeNull());
  await press(dialog()?.querySelector<HTMLElement>(".coll-choice")); await settle(40);
  expect(sdk.toast).toHaveBeenLastCalledWith("Added “Ideas.md” to “Lisbon trip”", "Undo change"); expect(all()[0]?.items).toHaveLength(2);
  await undo(); expect(all()[0]?.items.map((i) => i.path)).toEqual(["Notes.md"]); expect(disk.fake.files.has("Ideas.md")).toBe(true);
});

it("dropped on a pocket that comes up while a row is dragged", async () => {
  await mount([coll("Trip")]);
  const data = { setData: () => {}, setDragImage: () => {}, types: ["application/x-mini-files-move"], effectAllowed: "move", dropEffect: "none" }, fire = async (el: Element | null | undefined, kind: string) => { const e = new Event(`on${kind.toLowerCase()}` in root ? kind.toLowerCase() : kind, { bubbles: true, cancelable: true }); Object.assign(e, { dataTransfer: data, clientX: 1, clientY: 1 }); await act(() => { el?.dispatchEvent(e); }); await settle(90); return e; };
  expect(root.querySelector(".coll-dock")).toBeNull();
  await fire(listRow("Notes.md"), "DragStart");
  const pocket = () => root.querySelector<HTMLElement>(".coll-pocket");
  expect(pocket()?.textContent).toContain("Trip");
  expect((await fire(pocket(), "DragOver")).defaultPrevented).toBe(true); expect(data.dropEffect).toBe("move"); expect(root.querySelector(".coll-dock p")?.textContent).toBe("Add to Trip");
  await fire(pocket(), "Drop");
  expect(paths()).toEqual(["Notes.md"]); expect(root.querySelector(".coll-dock")).toBeNull(); expect(disk.fake.files.has("Notes.md")).toBe(true);
});

it("one page: its files from any folder, notes, an order by hand, search and sort", async () => {
  await mount([coll("Trip", [item("Trip/plan.md"), item("Bills/May.pdf"), item("Notes.md"), { path: "Bills", kind: "dir", at: 1 }], { words: "Lisbon in June" })]);
  await openOne();
  expect(names()).toEqual(["plan.md", "May.pdf", "Notes.md", "Bills"]); expect(page()?.textContent).toContain("3 files and 1 folder"); expect(page()?.textContent).toContain("Lisbon in June");
  await key(rowOf("Notes.md")?.querySelector(".coll-open"), "ArrowUp", { altKey: true }); expect(paths()).toEqual(["Trip/plan.md", "Notes.md", "Bills/May.pdf", "Bills"]);
  await menuOf(rowOf("Notes.md")); expect(menuItem("Open")).not.toBeNull(); expect(menuItem("Rename")).not.toBeNull(); expect(menuItem("Move to Trash")?.textContent).toBe("Move to Trash"); // Delete takes out here, so no key is named for Trash.
  await press(menuItem("Add a note…")); await waitFor(() => expect(labelled("Note")).not.toBeNull());
  await type(labelled("Note") as HTMLTextAreaElement, "Read on the train"); await key(labelled("Note"), "Enter"); await settle(40);
  expect(rowOf("Notes.md")?.querySelector(".coll-note")?.textContent).toBe("Read on the train"); expect(kept()?.items[1]?.note).toBe("Read on the train");
  await type(page()?.querySelector<HTMLInputElement>('input[type="search"]'), "train"); expect(names()).toEqual(["Notes.md"]);
  await type(page()?.querySelector<HTMLInputElement>('input[type="search"]'), ""); await pick(page()?.querySelector("select"), "name"); expect(names()).toEqual(["Bills", "May.pdf", "Notes.md", "plan.md"]); expect(kept()?.sort).toBe("name");
  // Take out leaves the file; Undo puts it back where it stood.
  await pick(page()?.querySelector("select"), "hand"); await key(rowOf("Notes.md")?.querySelector(".coll-open"), "Delete");
  expect(names()).not.toContain("Notes.md"); expect(disk.fake.files.has("Notes.md")).toBe(true); expect(sdk.toast).toHaveBeenLastCalledWith("Took “Notes.md” out of “Trip”. The file stays where it is.", "Undo change");
  await undo(); expect(names()).toEqual(["plan.md", "Notes.md", "May.pdf", "Bills"]);
  // It opens beside the page.
  await press(rowOf("plan.md")?.querySelector<HTMLElement>(".coll-open")); await settle(60); expect(page()).not.toBeNull(); expect(root.querySelector(".preview-title h2")?.textContent).toBe("plan.md"); expect(rowOf("plan.md")?.querySelector('[aria-current="true"]')).not.toBeNull();
});

it("one that fills itself shows what fits while it is chosen, and keeps up", async () => {
  await mount();
  await openHome(); await press(button("New collection", home())); await waitFor(() => expect(labelled("Name")).not.toBeNull()); await waitFor(() => expect(document.activeElement).toBe(labelled("Name")));
  await type(labelled("Name") as HTMLInputElement, "Bills"); await press([...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((b) => b.textContent === "It fills itself"));
  await settle(60); expect(dialog()?.querySelector(".coll-fits")?.textContent).toContain("Choose at least one thing");
  await pick(labelled("Folder") as HTMLSelectElement, "Bills"); expect(dialog()?.querySelector(".coll-fits")?.textContent).toContain("2 files fit");
  await press(button("Make collection")); await waitFor(() => expect(page()).not.toBeNull()); await settle(80);
  expect(names().sort()).toEqual(["June.pdf", "May.pdf"]); expect(page()?.querySelector(".coll-rule")?.textContent).toBe("In Bills");
  disk.fake.files.set("Bills/July.pdf", { content: "x", kind: "file", mtime: Date.now() });
  await press(button("More for Bills", page())); await press(menuItem("Look again now")); await settle(80);
  expect(names()).toContain("July.pdf"); expect(all()[0]?.last).toMatchObject({ count: 3 });
  await key(rowOf("May.pdf")?.querySelector(".coll-open"), "Delete"); expect(names()).not.toContain("May.pdf"); expect(all()[0]?.out).toEqual(["Bills/May.pdf"]);
});

it("a file that is gone says so and is found again; one in Trash says that", async () => {
  await mount([coll("Trip", [item("Old/hotel.md", { size: 6 }), item("Lost.md", { size: 99 }), item("Notes.md")])]);
  await openOne(); await waitFor(() => expect(rowOf("hotel.md")?.textContent).toContain("No longer in Old"));
  await press([...(page()?.querySelectorAll<HTMLElement>(".coll-tools [role=radio]") ?? [])].at(-1)); await settle(40); expect(page()?.querySelector(".coll-row")?.textContent).toContain("Notes.md"); // Tiles first, what is lost after them.
  await press(button("Find hotel.md")); await settle(80);
  expect(paths()).toEqual(["Trip/hotel.md", "Lost.md", "Notes.md"]); expect(sdk.toast).toHaveBeenLastCalledWith("Found “hotel.md” in Trip", "Undo change");
  await press(button("Find Lost.md")); await settle(80); expect(rowOf("Lost.md")?.textContent).toContain("Nothing here has its name or its size.");
  await press(button("Take out Lost.md")); await settle(60); expect(paths()).toEqual(["Trip/hotel.md", "Notes.md"]);
  await act(async () => { await worker["files.trash.v1"]({ path: "Notes.md" }, disk.fake.ctx); }); await tell("storage.changed", { key: keyOf(ID), workspace: "fixture" }); await settle(150);
  expect(rowOf("Notes.md")?.textContent).toContain("In Trash, from Workspace"); expect(button("Open Trash", page())).not.toBeNull();
});

it("as a whole: copied into a folder of its own with one Undo, and saved as a list", async () => {
  await mount([coll("Trip", [item("Trip/plan.md"), item("Notes.md"), item("Lost.md")])]);
  await openOne(); await press(button("More for Trip", page())); await press(menuItem("Copy files to a folder…")); await waitFor(() => expect(dialog()?.textContent).toContain("Copy all of Trip")); await settle(30);
  await press([...(dialog()?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => /^Copy( here| to|$)/.test(b.textContent?.trim() ?? ""))); await waitFor(() => expect(disk.fake.files.has("Trip 2/plan.md")).toBe(true)); await settle(80);
  expect(disk.fake.files.has("Trip 2/Notes.md")).toBe(true); expect(page()?.querySelector(".coll-foot")?.textContent).toContain("Copied 2 items to “Trip 2”. 1 item is no longer there and left out.");
  await press(button("Undo", page())); await waitFor(() => expect(disk.fake.files.has("Trip 2/plan.md")).toBe(false)); expect(disk.fake.files.has("Trip/plan.md")).toBe(true);
  await settle(60); await press(button("More for Trip", page())); await press(menuItem("Save a list as a table")); await settle(60);
  expect(disk.fake.files.get("Trip list.csv")?.content).toMatch(/^Name,Folder,Kind,.*\r\nplan.md,Trip,File,7,/);
});

it("all of them: opened, edited and deleted with Undo, and one another window changed is not written over", async () => {
  await mount([coll("Trip", [item("Notes.md")]), coll("Taxes", [], { changed: 5 }, OTHER)]);
  await openHome(); expect([...(home()?.querySelectorAll(".coll-card-name") ?? [])].map((x) => x.textContent)).toEqual(["Taxes", "Trip"]);
  await menuOf(home()?.querySelectorAll(".coll-card")[1]); await press(menuItem("Edit…")); await waitFor(() => expect(labelled("Name")).not.toBeNull());
  disk.fake.store.set(keyOf(ID), { ...kept(), items: [item("Notes.md"), item("Ideas.md")] });
  await type(labelled("Name") as HTMLInputElement, "Lisbon"); await press(button("Save")); await settle(40);
  expect(kept()).toMatchObject({ name: "Lisbon" }); expect(paths()).toEqual(["Notes.md", "Ideas.md"]);
  await menuOf([...(home()?.querySelectorAll(".coll-card") ?? [])].find((x) => x.textContent?.includes("Lisbon"))); await press(menuItem("Delete collection")); await settle(40);
  expect(kept()).toBeUndefined(); expect(disk.fake.files.has("Notes.md")).toBe(true); await undo(); expect(paths()).toEqual(["Notes.md", "Ideas.md"]);
});
