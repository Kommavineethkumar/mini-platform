// @vitest-environment happy-dom
// Keep a folder as it is now (Labs), as a person meets it: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { PutBackAsk } from "../src/keepfolder/putBack";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { closeMore, menuItem, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
const calls = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined, list: 0, kept: 0 }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      // The host lists folders first, then by lower-cased name (crates/mini-caps/src/fs.rs); the fake disk keeps no order.
      list: async (path = "", includeHidden = false) => {
        calls.list++;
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
      keepFolder: async (path: string, name: string) => { await calls.gate; return worker["files.folder.checkpoint.create.v1"]({ path, name }, ctx()); },
      keptFolders: () => { calls.kept++; return worker["files.folder.checkpoint.list.v1"]({}, ctx()); },
      compareKept: (id: string) => worker["files.folder.checkpoint.compare.v1"]({ id }, ctx()),
      putBackKept: (id: string, items: PutBackAsk[]) => worker["files.folder.checkpoint.restore.v1"]({ id, items }, ctx()),
      undoPutBack: (id: string) => worker["files.folder.checkpoint.undo.v1"]({ id }, ctx()),
      deleteKept: (id: string) => worker["files.folder.checkpoint.delete.v1"]({ id }, ctx()),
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
  fs: {
    watch: async () => () => {},
    stat: async (path: string) => { const file = disk.fake.files.get(path.replace(/^\$\{workspace\}\//, "")); return file ? { exists: true, kind: file.kind, size: Buffer.byteLength(file.content), mtime: file.mtime } : { exists: false }; },
    read: async (path: string) => btoa(disk.fake.files.get(path.replace(/^\$\{workspace\}\//, ""))?.content ?? ""),
  },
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
  calls.gate = undefined; calls.list = 0; calls.kept = 0; sdk.settings = {}; sdk.context = { workspace: "fixture" };
});

async function mount(files: Record<string, string>, on = true) {
  sdk.settings = on ? { labsFolderCheckpoint: true } : {};
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const rows = () => [...root.querySelectorAll('[role="listbox"] [role="option"] .file-name')].map((el) => el.textContent);
const modal = (label: string) => document.body.querySelector<HTMLElement>(`[aria-modal="true"][aria-label="${label}"]`);
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const flip = async (value: boolean) => {
  sdk.settings = { labsFolderCheckpoint: value };
  await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await settle();
};
const FILES = { "Trip/plan.md": "one\ntwo\n", "Trip/Day/list.txt": "sea\n", "other.txt": "x" };
const sheet = () => modal("Keep or put back Trip");
const part = (label: string) => sheet()?.querySelector<HTMLElement>(`section[aria-label="${label}"]`) ?? null;
const names = (label: string) => [...(part(label)?.querySelectorAll(".kept-file-name") ?? [])].map((el) => el.textContent);
const row = (name: string) => [...root.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')].find((el) => el.querySelector(".file-name")?.textContent === name) ?? null;
const enter = async () => { await press(row("Trip")); await settle(); };
const open = async () => { await openMore(root); await press(menuItem("Keep or put back this folder…")); await settle(); await settle(); };
const keep = async (name = "") => {
  const field = sheet()?.querySelector<HTMLInputElement>("#kept-name");
  await act(() => { if (field) { field.value = name; field.dispatchEvent(new Event("input", { bubbles: true })); } });
  await act(() => { sheet()?.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle(); await settle();
};
const close = async () => { await press(buttonIn(sheet(), "Close")); await settle(); };
const put = (path: string, content: string) => { disk.fake.files.set(path, { content, kind: "file", mtime: Date.now() + 5000 }); };
const text = (path: string) => { const file = disk.fake.files.get(path); return file?.raw?.toString("utf8") ?? file?.content; };
const upset = () => { put("Trip/plan.md", "one\nTWO\n"); disk.fake.files.delete("Trip/Day/list.txt"); put("Trip/extra.txt", "new"); };

it("adds nothing and reads nothing while the switch is off, and the row comes and goes with it", async () => {
  await mount(FILES, false);
  await enter();
  await openMore(root);
  expect(menuItem("Open Trash")).not.toBeNull();
  expect(menuItem("Keep or put back this folder…")).toBeNull();
  await closeMore(root);
  expect(calls.kept).toBe(0);
  await flip(true);
  await open();
  expect(sheet()?.textContent).toContain("Nothing kept yet");
  await keep();
  await flip(false);
  expect(sheet()).toBeNull();
  // What was kept is there again with the switch, and never in the list.
  await flip(true);
  await open();
  expect(part("Kept versions")?.querySelectorAll("li")).toHaveLength(1);
  expect(rows()).not.toContain(".mini-checkpoints");
});

it("keeps, shows what changed, puts back what is ticked, and Undo takes it back", async () => {
  await mount(FILES);
  await enter();
  await open();
  await keep("Before");
  expect(sheet()?.querySelector('[role="status"]')?.textContent).toBe("Kept “Trip” as it is now: 2 files, 12 B.");
  expect(part("What changed since")?.textContent).toContain("Nothing changed since then");
  await keep("Again");
  expect(sheet()?.textContent).toContain("so it is already kept");
  await close();
  upset();
  await open();
  expect([names("Changed"), names("Gone"), names("New")]).toEqual([["plan.md"], ["list.txt"], ["extra.txt"]]);
  await press(buttonIn(sheet(), "See difference in plan.md"));
  await vi.waitFor(() => expect(part("Differences")?.textContent).toContain("TWO"));
  await press(buttonIn(sheet(), "Put back 2 items"));
  await settle(); await settle();
  expect(sheet()).toBeNull();
  expect([text("Trip/plan.md"), text("Trip/Day/list.txt"), text("Trip/extra.txt")]).toEqual(["one\ntwo\n", "sea\n", "new"]);
  expect(sdk.toast).toHaveBeenLastCalledWith("Put back 2 items in “Trip”.", "Undo");
  await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })); });
  await settle(); await settle();
  expect([text("Trip/plan.md"), text("Trip/Day/list.txt")]).toEqual(["one\nTWO\n", undefined]);
  expect(sdk.toast).toHaveBeenLastCalledWith("“Trip” is as it was before.");
});

it("asks about unsaved edits before their file is put back, and says they are not in a new version", async () => {
  await mount(FILES);
  await enter();
  await open(); await keep(); await close();
  upset();
  await press(row("plan.md")); await settle();
  await press(buttonIn(root, "Edit")); await settle();
  const editor = root.querySelector<HTMLTextAreaElement>("textarea");
  expect(editor?.value).toBe("one\nTWO\n");
  await act(() => { if (editor) { editor.value = "one\nTWO\nmine\n"; editor.dispatchEvent(new Event("input", { bubbles: true })); } });
  await open();
  expect(sheet()?.textContent).toContain("Your unsaved edits to plan.md will not be in it.");
  await press(buttonIn(sheet(), "Put back 2 items")); await settle();
  expect(sheet()).toBeNull();
  expect(text("Trip/plan.md")).toBe("one\nTWO\n");
  await press(buttonIn(modal("Discard unsaved changes?"), "Keep editing")); await settle();
  expect(text("Trip/plan.md")).toBe("one\nTWO\n");
  expect(root.querySelector("textarea")?.value).toContain("mine");
  await open();
  await press(buttonIn(sheet(), "Put back 2 items")); await settle();
  await press(buttonIn(modal("Discard unsaved changes?"), "Discard changes")); await settle(); await settle();
  expect(text("Trip/plan.md")).toBe("one\ntwo\n");
  // The open file shows what is on disk now.
  expect(root.querySelector(".preview-content")?.textContent).toContain("two");
});

it("names what it left, does not tick it again, and asks before a kept version is deleted", async () => {
  await mount(FILES);
  await enter();
  await open(); await keep("Before"); await close();
  upset();
  await open();
  put("Trip/plan.md", "one\nthree, much longer\n");
  await press(buttonIn(sheet(), "Put back 2 items")); await settle(); await settle();
  await vi.waitFor(() => expect(sheet()?.querySelector(".kept-stayed")).not.toBeNull());
  expect(sheet()?.textContent).toContain("plan.md: It changed since you compared");
  expect(text("Trip/plan.md")).toBe("one\nthree, much longer\n");
  expect(buttonIn(sheet(), "Put back")?.disabled).toBe(true);
  await press(buttonIn(sheet(), "Delete the kept version Before"));
  expect(modal("Delete “Before”?")).not.toBeNull();
  await press(buttonIn(modal("Delete “Before”?"), "Cancel"));
  expect(part("Kept versions")?.querySelectorAll("li")).toHaveLength(1);
  await press(buttonIn(sheet(), "Delete the kept version Before"));
  await press(buttonIn(modal("Delete “Before”?"), "Delete kept version")); await settle(); await settle();
  expect(sheet()?.textContent).toContain("Nothing kept yet");
  expect(text("Trip/plan.md")).toBe("one\nthree, much longer\n");
});
