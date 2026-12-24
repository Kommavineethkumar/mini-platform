// @vitest-environment happy-dom
// A folder's own notes (Labs), as a person meets it: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
const calls = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined, list: 0 }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      // The host lists folders first, then by lower-cased name (crates/mini-caps/src/fs.rs); the fake disk keeps no order.
      list: async (path = "", includeHidden = false) => {
        calls.list++;
        if (path) await calls.gate;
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
      move: (path: string, to: string) => worker["files.move.v1"]({ path, to }, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({
  saved: new Map<string, unknown>(), toast: vi.fn(), handlers: new Map<string, () => Promise<unknown>>(), kvSet: vi.fn(),
  settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>(),
}));
const at = vi.hoisted(() => (path: string) => disk.fake.files.get(path.replace(/^\$\{workspace\}\//, "")));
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
  fs: { watch: async () => () => {}, stat: async (path: string) => {
    const file = at(path);
    if (!file) throw Object.assign(new Error("no file"), { code: "not_found" });
    return { exists: true, kind: file.kind, size: Buffer.byteLength(file.content), mtime: file.mtime };
  }, read: async (path: string, range?: { offset?: number; length?: number }) => {
    const file = at(path);
    if (!file) throw new Error("no file");
    const bytes = Buffer.from(file.content, "utf8");
    return range?.offset === undefined ? bytes.toString("base64") : { data: bytes.subarray(range.offset, range.offset + (range.length ?? 0)).toString("base64"), eof: true };
  } },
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
  calls.gate = undefined; calls.list = 0; sdk.settings = {}; sdk.context = { workspace: "fixture" };
});

async function mount(files: Record<string, string> = FILES, on = true) {
  sdk.settings = on ? { labsFolderNote: true } : {};
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const flip = async (value: boolean) => {
  sdk.settings = { labsFolderNote: value };
  await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await settle();
};
const FILES = {
  "README.md": "# Studio\n\nWhere the team keeps its work. Start with [the plan](Workshop/Plan.md).\n", "Budget.csv": "a,b\n1,2\n",
  "Workshop/Plan.md": "# Plan\n", "Workshop/readme.txt": "Bring the keys back.", "Clients/Harbour.md": "# Harbour\n", "Clients/sub/x.txt": "x",
};
const row = (name: string) => [...root.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')].find((el) => el.querySelector(".file-name")?.textContent === name) ?? null;
const pane = () => root.querySelector<HTMLElement>('[aria-label="File preview"]');
const note = () => root.querySelector<HTMLElement>('[aria-label="About this folder"]');
const crumb = () => root.querySelector<HTMLElement>('nav[aria-label="Breadcrumbs"] button');
const reads = () => disk.fake.calls.filter((c) => c.capability === "host.fs" && c.op === "read").length;

it("switch off: Files starts as before and reads nothing more", async () => {
  await mount(FILES, false);
  expect(note()).toBeNull();
  // Files opens the first file by itself, as it always did, and reads only that.
  expect(root.querySelector(".preview-title strong")?.textContent).toBe("Budget.csv");
  expect(buttonIn(root, "Add a note about this folder")).toBeNull();
  expect(reads()).toBe(1);
});

it("lays out the folder's README as a page; a chosen file puts it away; Open opens it", async () => {
  await mount();
  expect(note()?.querySelector("h1")?.textContent).toBe("Studio");
  expect(note()?.textContent).toContain("README.md");
  await press(row("Budget.csv")); await settle();
  expect(note()).toBeNull();
  await act(() => render(null, root)); await act(() => render(<App />, root)); await settle();
  await press(buttonIn(note(), "Open")); await settle();
  expect(note()).toBeNull();
  expect(root.querySelector(".preview-title strong")?.textContent).toBe("README.md");
});

it("a link in the note opens the file, and a plain text note is shown as text", async () => {
  await mount();
  await press(buttonIn(note(), "the plan")); await settle();
  expect(root.querySelector(".preview-title strong")?.textContent).toBe("Plan.md");
  await press(row("Workshop")); await settle(); await settle();
  expect(note()?.querySelector(".note-plain")?.textContent).toBe("Bring the keys back.");
  // Going up with a file of this folder still open: it gives way to the note of the folder that is shown now.
  await press(row("Plan.md")); await settle();
  expect(note()).toBeNull();
  await press(crumb()); await settle(); await settle();
  expect(note()?.querySelector("h1")?.textContent).toBe("Studio");
});

it("offers a note where there is none, makes README.md with the folder's name and opens it for editing", async () => {
  await mount();
  await press(row("Clients")); await settle(); await settle();
  expect(pane()?.textContent).toContain("Choose a file to preview");
  await press(buttonIn(pane(), "Add a note about this folder")); await settle(); await settle();
  expect(disk.fake.files.get("Clients/README.md")?.content).toBe("# Clients\n\n");
  const field = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]');
  expect(field?.value).toBe("# Clients\n\n");
  await vi.waitFor(() => expect(document.activeElement).toBe(field));
  expect(field?.selectionStart).toBe("# Clients\n\n".length);
});

it("a file being edited is never put away by a folder with a note", async () => {
  await mount();
  await press(row("Workshop")); await settle(); await settle();
  await press(row("Plan.md")); await settle();
  await press(buttonIn(root, "Edit")); await settle();
  const field = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit Plan.md"]');
  await press(crumb()); await settle(); await settle();
  expect(row("Budget.csv")).not.toBeNull();
  expect(root.querySelector('textarea[aria-label="Edit Plan.md"]')).toBe(field);
  expect(note()).toBeNull();
});

it("a flip while open shows and hides it", async () => {
  await mount(FILES, false);
  await flip(true); await settle();
  expect(note()?.querySelector("h1")?.textContent).toBe("Studio");
  await flip(false);
  expect(note()).toBeNull();
  expect(pane()?.textContent).toContain("Choose a file to preview");
});
