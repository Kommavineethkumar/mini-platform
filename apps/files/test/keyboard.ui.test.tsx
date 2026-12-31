// @vitest-environment happy-dom
// Files without a mouse: the view runs against the real worker on a fake disk (the set-up of file-ops.ui.test.tsx).
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { draftKey } from "../src/draftKeep";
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
      search: (query: string, path = "") => worker["files.search.v1"]({ query, path }, ctx()),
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
      restoreTrash: (id: string) => worker["files.trash.restore.v1"]({ id }, ctx()),
      emptyTrash: () => worker["files.trash.empty.v1"](undefined, ctx()),
      copy: (path: string, to?: string) => worker["files.copy.v1"](to === undefined ? { path } : { path, to }, ctx()),
      move: (path: string, to: string) => worker["files.move.v1"]({ path, to }, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({ saved: new Map<string, unknown>(), toast: vi.fn(), handlers: new Map<string, () => Promise<unknown>>(), kvSet: vi.fn(), settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" },
  get settings() { return sdk.settings; },
  view: { params: {}, slot: "full-page" },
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
  sdk.saved.clear(); sdk.toast.mockClear(); sdk.kvSet.mockClear(); sdk.settings = {};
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

it("keeps the file list to one Tab stop, however many files it holds", async () => {
  await mount({ "a.md": "a", "b.md": "b", "c.md": "c" });
  expect(list().tabIndex).toBe(0);
  expect([...list().querySelectorAll<HTMLElement>('[role="option"]')].map((row) => row.tabIndex)).toEqual([-1, -1, -1]);
});

it("jumps to the ends of the list with Home and End and opens a folder with Space, while the filter keeps those keys", async () => {
  await mount({ "a.md": "a", "b.md": "b", "docs/inside.md": "x" });
  list().focus();
  await key("End");
  expect(cursor()).toBe("b.md");
  await key("Home");
  expect(cursor()).toBe("docs");
  const filter = need(root.querySelector<HTMLInputElement>('[aria-label="Filter and search workspace files"]'), "filter");
  filter.focus();
  for (const name of ["End", "Home", " "]) expect((await key(name)).defaultPrevented).toBe(false);
  expect(cursor()).toBe("docs");
  list().focus();
  await key(" ");
  await vi.waitFor(() => expect(list().textContent).toContain("inside.md"));
});

it("keeps Space, Home and End clear of picking several files: Space picks, Shift with an end picks up to it", async () => {
  sdk.settings = { labsPick: true };
  await mount({ "a.md": "a", "b.md": "b", "c.md": "c", "d.md": "d" });
  const picked = () => [...list().querySelectorAll('[aria-selected="true"]')].map((row) => row.getAttribute("title"));
  list().focus();
  await key("Home");
  await key("ArrowDown");
  expect(picked()).toEqual([]);
  await key(" ");
  expect(picked()).toEqual(["b.md"]);
  await key("End", { shiftKey: true });
  expect(picked()).toEqual(["b.md", "c.md", "d.md"]);
  await key("Home");
  expect(picked()).toEqual(["b.md", "c.md", "d.md"]);
  expect(list().querySelector(".at-cursor")?.getAttribute("title")).toBe("a.md");
});

it("leaves focus in the list when unsaved edits come back with the file it moves to", async () => {
  await mount({ "a.md": "a", "b.md": "b" });
  await opened("a.md");
  sdk.saved.set(`fixture:${draftKey("b.md")}`, { path: "b.md", text: "typed", base: "b" });
  list().focus();
  await key("ArrowDown");
  await vi.waitFor(() => expect(root.querySelector<HTMLTextAreaElement>(".text-preview textarea")?.value).toBe("typed"));
  expect(focused()).toBe(list());
});

it("lets Tab reach a Markdown page and its text, so the arrow keys can scroll them", async () => {
  await mount({ "a.md": "# One\n\nWords" });
  await opened("a.md");
  await vi.waitFor(() => expect(root.querySelector<HTMLElement>(".pv-scroll")?.tabIndex).toBe(0));
  expect(root.querySelector(".text-preview")?.hasAttribute("tabindex")).toBe(false);
  expect(readFileSync("src/previews/previews.css", "utf8")).toMatch(/\.pv-scroll:focus-visible \{ outline: 2px solid var\(--focus-ring\); outline-offset: -2px; \}/);
});

it("starts an edit in the text and returns to Edit when it is cancelled or saved", async () => {
  await mount({ "a.md": "a" });
  await opened("a.md");
  await press(button("Edit"));
  expect(focused().getAttribute("aria-label")).toBe("Edit a.md");
  await press(button("Cancel"));
  expect(focused()).toBe(button("Edit"));
  await press(button("Edit"));
  const text = focused() as HTMLTextAreaElement;
  await act(async () => { text.value = "changed"; text.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(button("Save file"));
  await vi.waitFor(() => expect(disk.fake.files.get("a.md")?.content).toBe("changed"));
  await settle();
  expect(focused()).toBe(button("Edit"));
});

it("saves an edit with Ctrl+S, or ⌘S on a Mac", async () => {
  await mount({ "a.md": "a" });
  await opened("a.md");
  await press(button("Edit"));
  const text = focused() as HTMLTextAreaElement;
  await act(async () => { text.value = "changed"; text.dispatchEvent(new Event("input", { bubbles: true })); });
  const key = new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true });
  await act(async () => { text.dispatchEvent(key); });
  expect(key.defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(disk.fake.files.get("a.md")?.content).toBe("changed"));
});

it("goes back to the list after the open file moves to Trash", async () => {
  await mount({ "a.md": "a", "b.md": "b" });
  await opened("a.md");
  await fileAction("Move to Trash");
  await vi.waitFor(() => expect(list().textContent).not.toContain("a.md"));
  expect(focused()).toBe(list());
});

it("walks into folders in Move to without losing its place", async () => {
  await mount({ "a.md": "a", "docs/deep/x.md": "x" });
  await opened("a.md");
  await fileAction("Move to…");
  const picker = () => need(document.querySelector<HTMLElement>(".picker-list"), "folder list");
  await vi.waitFor(() => expect(picker().querySelector("button")).not.toBeNull());
  await press(need(picker().querySelector<HTMLButtonElement>("button"), "docs"));
  await vi.waitFor(() => expect(focused().textContent).toBe("deep"));
  await press(focused());
  await vi.waitFor(() => expect(picker().textContent).toContain("No folders inside deep"));
  expect(focused()).toBe(picker());
  await press(button("Up"));
  expect(focused()).toBe(button("Up"));
  await press(button("Up"));
  await vi.waitFor(() => expect(focused().textContent).toBe("docs"));
});

it("moves to the next item in Trash after Put back, and to the list when it was the last", async () => {
  await mount({ "a.md": "a", "b.md": "b", "c.md": "c" });
  for (const name of ["a.md", "b.md"]) {
    await press(need(list().querySelector<HTMLElement>(`[title="${name}"]`), name));
    await opened(name);
    await fileAction("Move to Trash");
  }
  await act(async () => { await sdk.handlers.get("files.trash.open.v1")?.(); });
  const items = () => need(document.querySelector<HTMLElement>('[aria-label="Items in Trash"]'), "Trash");
  await vi.waitFor(() => expect(items().querySelectorAll(".trash-back")).toHaveLength(2));
  await press(need(items().querySelector<HTMLElement>(".trash-back"), "Put back"));
  await vi.waitFor(() => expect(items().querySelectorAll(".trash-back")).toHaveLength(1));
  expect(focused()).toBe(items().querySelector(".trash-back"));
  await press(focused());
  await vi.waitFor(() => expect(items().textContent).toContain("Trash is empty"));
  expect(focused()).toBe(items());
});

it("lets Tab reach the text and tables it previews, so the arrow keys can scroll them", async () => {
  await mount({ "a.txt": "a", "b.csv": "x,y\n1,2" });
  await opened("a.txt");
  expect(root.querySelector<HTMLElement>(".text-preview")?.tabIndex).toBe(0);
  await press(button("Edit"));
  expect(root.querySelector(".text-preview")?.hasAttribute("tabindex")).toBe(false);
  await press(button("Cancel"));
  await press(need(list().querySelector<HTMLElement>('[title="b.csv"]'), "b.csv"));
  await vi.waitFor(() => expect(root.querySelector<HTMLElement>(".csv-wrap")?.tabIndex).toBe(0));
  const css = readFileSync("src/styles.css", "utf8");
  expect(css).toMatch(/\.text-preview:focus-visible, \.csv-wrap:focus-visible, \.diff-panel pre:focus-visible \{ outline: 2px solid var\(--focus-ring\); outline-offset: -2px; \}/);
});

it("lets Tab reach a checkpoint's comparison, in the sheet and before a restore", async () => {
  await mount({ "a.md": "a" });
  await opened("a.md");
  await press(button("Edit"));
  const text = focused() as HTMLTextAreaElement;
  await act(async () => { text.value = "changed"; text.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(button("Save file"));
  await vi.waitFor(() => expect(disk.fake.files.get("a.md")?.content).toBe("changed"));
  await act(async () => { await sdk.handlers.get("files.checkpoint.open.v1")?.(); });
  await vi.waitFor(() => expect(document.querySelector(".checkpoint-main")).not.toBeNull());
  await press(need(document.querySelector<HTMLElement>(".checkpoint-main"), "checkpoint"));
  await vi.waitFor(() => expect(document.querySelector<HTMLElement>(".diff-panel pre")?.tabIndex).toBe(0));
  await press(need(document.querySelector<HTMLElement>(".checkpoint-restore"), "Restore"));
  await vi.waitFor(() => expect(document.querySelector<HTMLElement>('[aria-label="Reviewed checkpoint comparison"]')?.tabIndex).toBe(0));
});

it("renames with F2 and moves to Trash with Delete from the list, and leaves both keys to the filter", async () => {
  await mount({ "a.txt": "a", "b.txt": "b", "c.txt": "c" });
  list().focus();
  await key("ArrowDown");
  await key("ArrowDown");
  const named = need(cursor(), "row");
  await key("F2");
  expect(need(document.querySelector<HTMLInputElement>('[role="dialog"] input'), "the name").value).toBe(named);
  await key("Escape");
  expect(focused()).toBe(list());
  await key("Delete");
  expect(list().querySelector(`[title="${named}"]`)).toBeNull();
  expect(focused()).toBe(list());
  const rows = list().querySelectorAll('[role="option"]').length;
  need(root.querySelector<HTMLInputElement>(".search-row input"), "filter").focus();
  await key("Delete");
  expect(list().querySelectorAll('[role="option"]')).toHaveLength(rows);
});

it("lists numbered files in the order a person counts", async () => {
  await mount({ "photo 10.md": "x", "photo 2.md": "x", "photo 1.md": "x", "Week 10/a.md": "x", "Week 9/a.md": "x" });
  expect([...list().querySelectorAll<HTMLElement>('[role="option"]')].map((row) => row.getAttribute("title"))).toEqual(["Week 9", "Week 10", "photo 1.md", "photo 2.md", "photo 10.md"]);
});

it("goes a screenful down and up with Page Down and Page Up, with the cursor along", async () => {
  await mount(Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`n${String(i).padStart(2, "0")}.txt`, "x"])));
  const list = root.querySelector<HTMLElement>('[role="listbox"][aria-label="Files and folders"]') as HTMLElement;
  Object.defineProperty(list, "clientHeight", { configurable: true, value: 330 });
  list.focus();
  const press = async (key: string) => { const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }); await act(() => { list.dispatchEvent(e); }); return e; };
  const at = () => root.querySelector('[role="option"][aria-selected="true"]')?.getAttribute("title");
  await press("Home");
  expect((await press("PageDown")).defaultPrevented).toBe(true);
  expect(at()).toBe("n09.txt");
  await press("PageDown"); await press("PageUp"); await press("ArrowDown");
  expect(at()).toBe("n10.txt");
  for (let i = 0; i < 5; i++) await press("PageDown");
  expect(at()).toBe("n39.txt");
});
