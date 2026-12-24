// @vitest-environment happy-dom
// The whole folder tree (Labs), as a person meets it: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { menuItem, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
const calls = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined, fail: new Set<string>(), lists: [] as string[] }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      // The host lists folders first, then by lower-cased name (crates/mini-caps/src/fs.rs); the fake disk keeps no order.
      list: async (path = "", includeHidden = false) => {
        calls.lists.push(path);
        await calls.gate;
        if (calls.fail.has(path)) throw new Error("This folder is locked.");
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
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
      trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
      trash: () => worker["files.trash.list.v1"](undefined, ctx()),
      restoreTrash: (id: string) => worker["files.trash.restore.v1"]({ id }, ctx()),
      emptyTrash: () => worker["files.trash.empty.v1"](undefined, ctx()),
      copy: (path: string, to?: string) => worker["files.copy.v1"](to === undefined ? { path } : { path, to }, ctx()),
      move: async (path: string, to: string) => { return worker["files.move.v1"]({ path, to }, ctx()); },
    },
  };
});
const sdk = vi.hoisted(() => ({
  saved: new Map<string, unknown>(), toast: vi.fn(), handlers: new Map<string, () => Promise<unknown>>(), kvSet: vi.fn(),
  settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>(),
}));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; },
  get settings() { return sdk.settings; },
  view: { params: {}, slot: "full-page" },
  on: (event: string, fn: (value: unknown) => void) => {
    const all = sdk.listeners.get(event) ?? new Set();
    sdk.listeners.set(event, all.add(fn));
    return () => { all.delete(fn); };
  },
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
  sdk.saved.clear(); sdk.toast.mockClear(); sdk.kvSet.mockClear();
  calls.gate = undefined; calls.fail.clear(); calls.lists.length = 0; sdk.settings = {}; sdk.context = { workspace: "fixture" };
});

async function mount(files: Record<string, string>, settings: Record<string, unknown> = { labsTree: true }, tree = true) {
  sdk.settings = settings;
  if (tree) sdk.saved.set("fixture:files:tree", true);
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const rows = () => [...root.querySelectorAll('[aria-label="Files and folders"] .file-row')].map((el) => `${"  ".repeat(Number(el.getAttribute("aria-level") ?? 1) - 1)}${el.querySelector(".file-name")?.textContent}`);
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const flip = async (value: boolean) => {
  sdk.settings = { labsTree: value };
  await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await settle();
};
const FILES = { "Plans/Spring/menu.md": "m", "Plans/budget.csv": "b", "Reports/old.md": "o", "agenda.md": "a", "notes.md": "n" };
const list = () => { const el = root.querySelector<HTMLElement>('[aria-label="Files and folders"]'); if (!el) throw new Error("no list"); return el; };
const row = (name: string) => { const el = [...list().querySelectorAll<HTMLButtonElement>(".file-row")].find((r) => r.querySelector(".file-name")?.textContent === name); if (!el) throw new Error(`no row ${name}`); return el; };
const click = async (name: string, init: MouseEventInit = {}, part?: string) => {
  const target = part ? row(name).querySelector<HTMLElement>(part) : row(name);
  await act(() => { target?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); });
  await settle();
};
const key = async (name: string, init: KeyboardEventInit = {}, on: HTMLElement = list()) => {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
  await act(() => { on.dispatchEvent(event); });
  await settle();
  return event;
};
const cursor = () => root.querySelector(`[id="${list().getAttribute("aria-activedescendant")}"] .file-name`)?.textContent;
const title = () => root.querySelector(".preview-title strong")?.textContent;
const arrow = (name: string) => click(name, {}, "[data-tree-arrow]");
const FLAT = ["Plans", "Reports", "agenda.md", "notes.md"];

it("changes nothing while the switch is off, and follows it while Files is open without letting go of the file", async () => {
  await mount(FILES, {});
  expect(list().getAttribute("role")).toBe("listbox");
  expect(root.querySelector(".tree-arrow, [role=tree], [role=treeitem]")).toBeNull();
  expect(rows()).toEqual(FLAT);
  await openMore(root);
  expect(menuItem("Show as a tree")).toBeNull();
  await press(menuItem("Sort by name"));
  await flip(true);
  expect(list().getAttribute("role")).toBe("tree");
  await arrow("Plans");
  expect(rows()).toHaveLength(6);
  await flip(false);
  expect(rows()).toEqual(FLAT);
  expect(title()).toBe("agenda.md");
});

it("is chosen in the menu, kept for the workspace, and reads a folder only when it opens", async () => {
  await mount(FILES, { labsTree: true }, false);
  expect(list().getAttribute("role")).toBe("listbox");
  await openMore(root);
  await press(menuItem("Show as a tree"));
  await settle();
  expect(sdk.kvSet).toHaveBeenCalledWith("files:tree", true, "fixture");
  expect(list().getAttribute("role")).toBe("tree");
  expect(calls.lists.filter(Boolean)).toEqual([]);
  await arrow("Plans");
  expect(calls.lists.filter(Boolean)).toEqual(["Plans"]);
  expect(rows()).toEqual(["Plans", "  Spring", "  budget.csv", "Reports", "agenda.md", "notes.md"]);
  expect(row("Plans").getAttribute("aria-expanded")).toBe("true");
  expect(row("agenda.md").hasAttribute("aria-expanded")).toBe(false);
  // Opening in place neither enters the folder nor changes the file on screen.
  expect(root.querySelector('nav[aria-label="Breadcrumbs"]')?.textContent?.trim()).toBe("Workspace");
  expect(title()).toBe("agenda.md");
  await click("budget.csv");
  expect(title()).toBe("budget.csv");
  await arrow("Plans");
  expect(rows()).toEqual(FLAT);
  await click("Plans");
  expect(root.querySelector('nav[aria-label="Breadcrumbs"]')?.textContent).toContain("Plans");
  expect(rows()).toEqual(["Spring", "budget.csv"]);
});

it("opens, steps in and out and closes with the arrow keys", async () => {
  await mount(FILES);
  await key("Home");
  expect(cursor()).toBe("Plans");
  await key("ArrowRight");
  await key("ArrowRight");
  expect(cursor()).toBe("Spring");
  await key("ArrowRight");
  await key("ArrowDown");
  expect(cursor()).toBe("menu.md");
  expect(title()).toBe("menu.md");
  await key("ArrowLeft");
  expect(cursor()).toBe("Spring");
  await key("ArrowLeft");
  expect(rows()).not.toContain("    menu.md");
  await key("ArrowLeft");
  await key("ArrowLeft");
  expect(cursor()).toBe("Plans");
  expect(rows()).toEqual(FLAT);
  // In the filter box the arrows move in the text.
  const filter = root.querySelector<HTMLInputElement>('[aria-label="Filter and search workspace files"]');
  if (!filter) throw new Error("no filter");
  expect((await key("ArrowRight", {}, filter)).defaultPrevented).toBe(false);
});

it("opens the folders of the open file, reads open folders again when something changes, and says when one can't be read", async () => {
  await mount(FILES);
  await act(async () => { for (const fn of sdk.listeners.get("command") ?? []) fn({ name: "view.params", args: { path: "Plans/Spring/menu.md" } }); });
  await settle();
  await press([...root.querySelectorAll<HTMLButtonElement>('nav[aria-label="Breadcrumbs"] button')].find((b) => b.textContent === "Workspace"));
  await settle();
  expect(rows()).toEqual(["Plans", "  Spring", "    menu.md", "  budget.csv", "Reports", "agenda.md", "notes.md"]);
  expect(title()).toBe("menu.md");
  // Moved to Trash from the preview's own menu: the open folder it was in is read again.
  await openMore(root, "file");
  await press(menuItem("Move to Trash"));
  await settle();
  expect(rows()).not.toContain("    menu.md");
  calls.fail.add("Reports");
  await arrow("Reports");
  expect(row("Reports").textContent).toContain("Couldn’t be read");
  expect(row("Reports").getAttribute("aria-expanded")).toBe("false");
  calls.fail.clear();
  await arrow("Reports");
  expect(rows()).toContain("  old.md");
});

it("keeps blocked rows closed, sorts each folder, and shows a filter or search as a list", async () => {
  await mount({ ...FILES, "tokens/a.txt": "x", "Plans/.env": "S", "Plans/aa long.md": "a much longer text" });
  expect(row("tokens").querySelector("[data-tree-arrow]")).toBeNull();
  await arrow("Plans");
  expect(rows()).toContain("  .env");
  await openMore(root);
  await press(menuItem("Sort by size"));
  await settle();
  expect(rows().slice(0, 3)).toEqual(["Plans", "  Spring", "  aa long.md"]);
  await press([...root.querySelectorAll<HTMLButtonElement>(".quick-filters button")].find((b) => b.textContent === "Files"));
  expect(list().getAttribute("role")).toBe("listbox");
  expect(rows()).toEqual(["agenda.md", "notes.md"]);
});

it("works with Pick several files on the rows shown: inside open folders, by key, and with one Undo", async () => {
  await mount(FILES, { labsTree: true, labsPick: true });
  expect(list().getAttribute("aria-multiselectable")).toBe("true");
  await arrow("Plans");
  expect(root.querySelector('[aria-label="Picked items"]')).toBeNull();
  await click("budget.csv", {}, "[data-pick-box]");
  await click("notes.md", { metaKey: true });
  await key("Home");
  await key(" ");
  const bar = root.querySelector<HTMLElement>('[aria-label="Picked items"]');
  expect(bar?.textContent).toContain("3 picked");
  await press(buttonIn(bar, "Move to Trash"));
  await settle();
  expect(rows()).toEqual(["Reports", "agenda.md"]);
  await press(buttonIn(root.querySelector('[data-mini-region="file-column/job-result"]'), "Undo"));
  await settle();
  expect([...disk.fake.files.keys()].filter((p) => !p.startsWith(".mini-trash")).sort()).toEqual(Object.keys(FILES).sort());
  // A picked row that is closed away is let go.
  if (row("Plans").getAttribute("aria-expanded") !== "true") await arrow("Plans");
  await click("budget.csv", { metaKey: true });
  await arrow("Plans");
  expect(root.querySelector('[aria-label="Picked items"]')).toBeNull();
});
