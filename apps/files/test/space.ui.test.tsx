// @vitest-environment happy-dom
// What takes up space (Labs), as a person meets it: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { closeMore, menuItem, openMore, press } from "./menus";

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
  fs: { watch: async () => () => {}, read: async (path: string) => {
    const file = disk.fake.files.get(path.replace(/^\$\{workspace\}\//, ""));
    if (!file) throw new Error("no file");
    return file.content;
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

async function mount(files: Record<string, string>, on = true) {
  sdk.settings = on ? { labsSpace: true } : {};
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
  sdk.settings = { labsSpace: value };
  await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await settle();
};
const FILES = {
  "Photos/cover.txt": "c".repeat(3000), "Photos/Spring/stall.txt": "s".repeat(6000), "Old/cover copy.txt": "c".repeat(3000), "Old/other.txt": "d".repeat(3000),
  "agenda.md": "a".repeat(200), ".env": "SECRET=1", ".cache/x": "x".repeat(9000),
};
const sheet = () => document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="What takes up space"]');
const part = (label: string) => sheet()?.querySelector<HTMLElement>(`section[aria-label="${label}"]`) ?? null;
const names = (label: string) => [...(part(label)?.querySelectorAll(".space-name") ?? [])].map((el) => el.textContent);
const open = async () => {
  await openMore(root);
  await press(menuItem("What takes up space"));
  await settle(); await settle();
};
const rowMenu = async (label: string, name: string, choice: string) => {
  await press(buttonIn(part(label), `More for ${name}`));
  await press(menuItem(choice));
  await settle();
};

it("adds nothing while the switch is off, and the row comes and goes with it", async () => {
  await mount(FILES, false);
  await openMore(root);
  expect(menuItem("Open Trash")).not.toBeNull();
  expect(menuItem("What takes up space")).toBeNull();
  await closeMore(root);
  await flip(true);
  await open();
  expect(sheet()).not.toBeNull();
  await flip(false);
  expect(sheet()).toBeNull();
});

it("shows folders and files by size, goes into a folder and back, and says what it left out", async () => {
  await mount(FILES);
  const before = calls.list;
  await open();
  expect(calls.list - before).toBe(4); // the folder, Photos, Photos/Spring, Old
  expect(names("What is in Workspace")).toEqual(["Photos", "Old", "agenda.md"]);
  expect(part("What is in Workspace")?.textContent).toContain("14.8 KB in 5 files");
  expect(part("What is in Workspace")?.textContent).toContain("Not counted: 1 hidden item and 1 blocked item.");
  expect(sheet()?.textContent).not.toContain(".env");
  expect(names("Biggest files")[0]).toBe("stall.txt");
  await press(part("What is in Workspace")?.querySelector<HTMLElement>(".space-main"));
  expect(names("What is in Photos")).toEqual(["Spring", "cover.txt"]);
  expect(document.activeElement?.textContent).toContain("Photos");
  await press(buttonIn(part("What is in Photos"), "Back to Workspace"));
  expect(names("What is in Workspace")).toHaveLength(3);
});

it("finds the same file kept twice; one goes to Trash and Undo brings it back", async () => {
  await mount(FILES);
  await open();
  const same = "The same file more than once";
  expect(names(same)).toEqual(["Old/cover copy.txt", "Photos/cover.txt"]);
  expect(part(same)?.textContent).toContain("2 copies, 2.9 KB each");
  expect(sheet()?.querySelector("input, [aria-checked]")).toBeNull();
  await rowMenu(same, "cover copy.txt", "Move to Trash");
  expect(disk.fake.files.has("Old/cover copy.txt")).toBe(false);
  expect(part(same)?.textContent).toContain("No copies found.");
  expect(sheet()?.textContent).toContain("Moved cover copy.txt to Trash.");
  await press(buttonIn(sheet(), "Undo"));
  await settle();
  expect(disk.fake.files.get("Old/cover copy.txt")?.content).toBe("c".repeat(3000));
  expect(names(same)).toHaveLength(2);
});

it("opens a file in its folder, and asks first when there are unsaved edits", async () => {
  await mount(FILES);
  await press(buttonIn(root, "Edit"));
  const editor = root.querySelector<HTMLTextAreaElement>("textarea");
  await act(() => { if (editor) { editor.value = "typed"; editor.dispatchEvent(new Event("input", { bubbles: true })); } });
  await open();
  await rowMenu("What is in Workspace", "agenda.md", "Move to Trash");
  expect(modal("Discard unsaved changes?")).not.toBeNull();
  await press(buttonIn(modal("Discard unsaved changes?"), "Keep editing"));
  await settle();
  expect(disk.fake.files.has("agenda.md")).toBe(true);
  expect(root.querySelector("textarea")?.value).toBe("typed");
  await rowMenu("Biggest files", "stall.txt", "Open in Files");
  await press(buttonIn(modal("Discard unsaved changes?"), "Discard changes"));
  await settle();
  expect(sheet()).toBeNull();
  expect(rows()).toEqual(["stall.txt"]);
  expect(root.querySelector(".preview-title strong")?.textContent).toBe("stall.txt");
});

it("can be stopped, and says what it shows is not everything", async () => {
  await mount(FILES);
  let go = () => {};
  calls.gate = new Promise((done) => { go = done; });
  await open();
  expect(sheet()?.textContent).toContain("Looking through Workspace…");
  await press(buttonIn(sheet(), "Stop and show what was found"));
  go();
  await settle();
  expect(sheet()?.textContent).toContain("You stopped after 3 items, so this is not everything.");
  expect(part("What is in Workspace")?.textContent).toContain("size not known");
});
