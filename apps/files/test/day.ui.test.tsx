// @vitest-environment happy-dom
// An ordinary day in Files: look for something, go through several files, rename them, put one back. The view runs against
// the real worker on a fake disk (the set-up of keyboard.ui.test.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { menuItem, moreButton } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      // The host lists folders first, then by lower-cased name (crates/mini-caps/src/fs.rs); the fake disk keeps no order.
      list: async (path = "", includeHidden = false) => {
        const reply = await worker["files.list.v1"]({ path, includeHidden }, ctx());
        const lower = (name: string) => name.toLowerCase();
        reply.entries.sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || (lower(a.name) < lower(b.name) ? -1 : lower(a.name) > lower(b.name) ? 1 : 0));
        return reply;
      },
      search: (query: string, path = "") => worker["files.search.v1"]({ query, path, folders: true }, ctx()),
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      write: (path: string, content: string, expectedRevision: string) => worker["files.write.v1"]({ path, content, expectedRevision }, ctx()),
      create: (path: string, content = "") => worker["files.create.v1"]({ path, content }, ctx()),
      rename: (path: string, name: string) => worker["files.rename.v1"]({ path, name }, ctx()),
      checkpoints: (path?: string) => worker["files.checkpoint.list.v1"](path ? { path } : {}, ctx()),
      diff: (id: string) => worker["files.checkpoint.diff.v1"]({ id }, ctx()),
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
      trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
      trash: () => worker["files.trash.list.v1"](undefined, ctx()),
      lookInTrash: (id: string) => worker["files.trash.look.v1"]({ id }, ctx()),
      restoreTrash: (id: string) => worker["files.trash.restore.v1"]({ id }, ctx()),
      emptyTrash: () => worker["files.trash.empty.v1"](undefined, ctx()),
      copy: (path: string, to?: string) => worker["files.copy.v1"](to === undefined ? { path } : { path, to }, ctx()),
      move: (path: string, to: string) => worker["files.move.v1"]({ path, to }, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({ saved: new Map<string, unknown>(), toast: vi.fn(), handlers: new Map<string, () => Promise<unknown>>(), kvSet: vi.fn(), settings: {} as Record<string, unknown>, slot: "full-page" }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" },
  get settings() { return sdk.settings; },
  view: { params: {}, get slot() { return sdk.slot; } },
  on: () => () => {},
  handle: (id: string, fn: () => Promise<unknown>) => { sdk.handlers.set(id, fn); return () => { if (sdk.handlers.get(id) === fn) sdk.handlers.delete(id); }; },
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {} },
  kv: {
    get: async (key: string, workspace?: string) => sdk.saved.get(`${workspace}:${key}`),
    set: async (key: string, value: unknown, workspace?: string) => { sdk.kvSet(key, value, workspace); sdk.saved.set(`${workspace}:${key}`, value); },
  },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => {
  await act(() => render(null, root));
  sdk.saved.clear(); sdk.toast.mockClear(); sdk.kvSet.mockClear(); sdk.settings = {}; sdk.slot = "full-page";
});

async function mount(files: Record<string, string>) {
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const need = <T,>(value: T | null | undefined, what: string): T => { if (value == null) throw new Error(`no ${what}`); return value; };
const focused = () => document.activeElement as HTMLElement;
const button = (name: string) => need([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name), name);
/** Focus a control and press it, as Enter does. */
const press = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await settle(); };
const fileAction = async (name: string) => { await press(need(moreButton(root, "file"), "file More")); await press(need(menuItem(name), name)); };
const list = () => need(root.querySelector<HTMLElement>('[role="listbox"]'), "list");
const cursor = () => list().querySelector('[aria-selected="true"]')?.getAttribute("title");
const key = async (name: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key: name, ...init, bubbles: true, cancelable: true });
  await act(async () => { focused().dispatchEvent(event); });
  await settle();
  return event;
};
const opened = (name: string) => vi.waitFor(() => expect(root.querySelector(".preview-title h2")?.textContent).toBe(name));

const row = (path: string) => need(list().querySelector<HTMLElement>(`[role="option"][title="${path}"]`), path);

it("is where the person left the list when they come back from a file in a narrow pane", async () => {
  sdk.slot = "sidebar-panel";
  await mount(Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`f${String(i + 10)}.txt`, "x"])));
  list().scrollTop = 600;
  await act(async () => { list().dispatchEvent(new Event("scroll")); });
  await press(row("f40.txt"));
  await opened("f40.txt");
  // A box that is not drawn loses its place, and may say so.
  list().scrollTop = 0;
  await act(async () => { list().dispatchEvent(new Event("scroll")); });
  await press(button("Back to files"));
  expect(list().scrollTop).toBe(600);
});

const typeIn = async (field: HTMLInputElement, value: string) => { await act(async () => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); }); };
const nameField = () => need(document.querySelector<HTMLInputElement>(".name-input"), "name field");

it("marks the words of a file's name to be renamed, and offers its ending back when it was typed away", async () => {
  await mount({ "scan0012.txt": "Lease" });
  await press(row("scan0012.txt"));
  await opened("scan0012.txt");
  await fileAction("Rename file");
  expect([nameField().selectionStart, nameField().selectionEnd]).toEqual([0, 8]);
  await typeIn(nameField(), "flat lease");
  await press(button("Keep .txt"));
  expect(nameField().value).toBe("flat lease.txt");
  expect(focused()).toBe(nameField());
  expect(document.querySelector(".name-ending")).toBeNull();
  await press(button("Rename"));
  await vi.waitFor(() => expect([...disk.fake.files.keys()]).toEqual(["flat lease.txt"]));
});

it("marks all of a folder's name, which has no ending to keep", async () => {
  await mount({ "site v1.old/a.txt": "a" });
  await press(row("site v1.old"));
  await vi.waitFor(() => expect(list().textContent).toContain("a.txt"));
  await press(need(moreButton(root, "folder"), "folder More"));
  await press(need(menuItem("Rename folder"), "Rename folder"));
  expect([nameField().selectionStart, nameField().selectionEnd]).toEqual([0, 11]);
  await typeIn(nameField(), "site");
  expect(document.querySelector(".name-ending")).toBeNull();
});

const search = async (words: string) => {
  await typeIn(need(root.querySelector<HTMLInputElement>('[aria-label="Filter and search workspace files"]'), "filter"), words);
  await vi.waitFor(() => expect(root.querySelector(".folder-summary")?.textContent).toMatch(/match/i), { timeout: 2000 });
};
const rows = () => [...list().querySelectorAll('[role="option"]')].map((r) => r.getAttribute("title"));

it("finds a folder by its name, says when each thing found changed, and does not call a folder with a picture half searched", async () => {
  await mount({ "Projects/Website/plan.md": "Launch", "about the website.txt": "x", "photo.png": "not text", "notes.txt": "the website is late" });
  disk.fake.unreadable.add("photo.png");
  const month = 30 * 86_400_000;
  need(disk.fake.files.get("notes.txt"), "notes").mtime = Date.now() - 3 * month;
  await search("website");
  expect(rows()).toEqual(expect.arrayContaining(["Projects/Website", "about the website.txt", "notes.txt"]));
  expect(rows().at(-1)).toBe("notes.txt"); // found by its words: after the names
  expect(row("notes.txt").querySelector(".row-date")?.textContent).toBeTruthy();
  expect(root.textContent).not.toMatch(/incomplete|by name only/);
  await press(button("Folders"));
  expect(rows()).toEqual(["Projects/Website"]);
  await press(row("Projects/Website"));
  await vi.waitFor(() => expect(list().textContent).toContain("plan.md"));
});

it("says which files a search knew by name only", async () => {
  await mount({ "lease.pdf": "%PDF", "notes.txt": "rent" });
  await search("rent");
  expect(rows()).toEqual(["notes.txt"]);
  expect(root.textContent).toContain("1 PDF, Office or large file was searched by name only.");
  expect(root.textContent).not.toContain("incomplete");
});

it("goes from file to file in a narrow pane without the list, and comes back to the last one", async () => {
  sdk.slot = "sidebar-panel";
  await mount({ "a.txt": "first", "b.txt": "second", "c.txt": "third", "docs/x.txt": "x" });
  await press(row("a.txt"));
  await opened("a.txt");
  const bar = () => need(root.querySelector<HTMLElement>('[aria-label="Files in this list"]'), "bar");
  expect(bar().textContent).toContain("1 of 3");
  expect([...bar().querySelectorAll("button")].map((b) => b.disabled)).toEqual([true, false]);
  await press(button("Next file, b.txt"));
  await opened("b.txt");
  await press(button("Next file, c.txt"));
  await opened("c.txt");
  expect(root.textContent).toContain("third");
  expect(focused()).toBe(button("Previous file, b.txt")); // Next went away under the finger
  await press(button("Back to files"));
  expect(cursor()).toBe("c.txt");
});

it("has no such bar beside a list that is in sight", async () => {
  await mount({ "a.txt": "first", "b.txt": "second" });
  await press(row("a.txt"));
  await opened("a.txt");
  expect(root.querySelector('[aria-label="Files in this list"]')).toBeNull();
});

it("renames and moves to Trash with F2 and Delete, and the keys stay in the list", async () => {
  await mount({ "a.txt": "a", "b.txt": "b", "c.txt": "c", "d.txt": "d" });
  list().focus();
  await key("Home");
  await key("F2");
  await typeIn(nameField(), "ab.txt");
  await press(button("Rename"));
  await vi.waitFor(() => expect(rows()).toEqual(["ab.txt", "b.txt", "c.txt", "d.txt"]));
  expect(cursor()).toBe("ab.txt");
  await act(async () => list().focus());
  await key("Delete");
  await vi.waitFor(() => expect(rows()).toEqual(["b.txt", "c.txt", "d.txt"]));
  expect(cursor()).toBe("b.txt");
  await key("Delete");
  await vi.waitFor(() => expect(rows()).toEqual(["c.txt", "d.txt"]));
  expect(cursor()).toBe("c.txt");
  expect(sdk.toast).toHaveBeenLastCalledWith("Moved b.txt to Trash", "Undo");
  await key("z", { ctrlKey: true });
  await vi.waitFor(() => expect(rows()).toEqual(["b.txt", "c.txt", "d.txt"]));
});

it("leaves Delete and F2 to the filter while it is typed in", async () => {
  await mount({ "a.txt": "a" });
  need(root.querySelector<HTMLInputElement>('[aria-label="Filter and search workspace files"]'), "filter").focus();
  expect((await key("Delete")).defaultPrevented).toBe(false);
  expect(rows()).toEqual(["a.txt"]);
});

const trash = () => need(document.querySelector<HTMLElement>('[aria-label="Items in Trash"]'), "Trash");
const inTrash = (name: string) => need([...trash().querySelectorAll<HTMLElement>(".checkpoint-main")].find((b) => b.querySelector("strong")?.textContent === name), name);

it("shows what an item in Trash is before it is put back, and finds one among many", async () => {
  await mount({ ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`export-${i}.txt`, `row ${i}`])), "Old/plan.md": "x", "photo.png": "p" });
  for (const path of [...Array.from({ length: 9 }, (_, i) => `export-${i}.txt`), "Old", "photo.png"]) await worker["files.trash.v1"]({ path }, disk.fake.ctx);
  await act(async () => { await sdk.handlers.get("files.trash.open.v1")?.(); });
  await vi.waitFor(() => expect(trash().querySelectorAll(".checkpoint-main")).toHaveLength(11));
  expect(inTrash("export-3.txt").querySelector("small")?.textContent).toBe("just now · from the workspace folder · 5 B");
  await press(inTrash("export-3.txt"));
  await vi.waitFor(() => expect(trash().querySelector(".trash-look")?.textContent).toBe("row 3"));
  await press(inTrash("Old"));
  await vi.waitFor(() => expect(trash().querySelector(".trash-look")?.textContent).toBe("Holds plan.md."));
  await press(inTrash("photo.png"));
  await vi.waitFor(() => expect(trash().querySelector(".trash-look")?.textContent).toContain("not text"));
  expect(trash().querySelectorAll(".trash-look")).toHaveLength(1);
  await typeIn(need(trash().querySelector("input"), "find"), "export-7");
  expect([...trash().querySelectorAll("strong")].map((e) => e.textContent)).toEqual(["export-7.txt"]);
  await press(button("Put back export-7.txt"));
  await vi.waitFor(() => expect([...disk.fake.files.keys()]).toContain("export-7.txt"));
  expect(trash().textContent).toContain("Nothing in Trash matches “export-7”");
  await press(need([...trash().querySelectorAll("button")].find((b) => b.textContent === "Clear search"), "Clear search"));
  expect(trash().querySelectorAll(".checkpoint-main")).toHaveLength(10);
  // The button is gone, and the keyboard is back in the box. Escape empties the box before it closes Trash.
  const field = need(trash().querySelector("input"), "find");
  expect(focused()).toBe(field);
  await typeIn(field, "export-1");
  expect(trash().querySelectorAll(".checkpoint-main")).toHaveLength(1);
  await key("Escape");
  expect([field.value, trash().querySelectorAll(".checkpoint-main").length]).toEqual(["", 10]);
  await key("Escape");
  expect(document.querySelector('[aria-label="Items in Trash"]')).toBeNull();
});

it("has no search in a short Trash", async () => {
  await mount({ "a.txt": "a" });
  await worker["files.trash.v1"]({ path: "a.txt" }, disk.fake.ctx);
  await act(async () => { await sdk.handlers.get("files.trash.open.v1")?.(); });
  await vi.waitFor(() => expect(trash().querySelectorAll(".checkpoint-main")).toHaveLength(1));
  expect(trash().querySelector("input")).toBeNull();
});
