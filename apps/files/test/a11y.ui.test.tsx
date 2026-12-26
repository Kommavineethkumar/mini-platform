// @vitest-environment happy-dom
// What a screen reader is given in Files, against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { moreRow, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
const calls = vi.hoisted(() => ({ emptyTrash: 0, trashItem: 0 }));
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
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
      trashItem: (path: string) => { calls.trashItem++; return worker["files.trash.v1"]({ path }, ctx()); },
      trash: () => worker["files.trash.list.v1"](undefined, ctx()),
      restoreTrash: (id: string) => worker["files.trash.restore.v1"]({ id }, ctx()),
      emptyTrash: () => { calls.emptyTrash++; return worker["files.trash.empty.v1"](undefined, ctx()); },
      copy: (path: string, to?: string) => worker["files.copy.v1"](to === undefined ? { path } : { path, to }, ctx()),
      move: (path: string, to: string) => worker["files.move.v1"]({ path, to }, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({ saved: new Map<string, unknown>(), toast: vi.fn(), handlers: new Map<string, () => Promise<unknown>>(), kvSet: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" },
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
  sdk.saved.clear(); sdk.toast.mockClear(); sdk.kvSet.mockClear();
  calls.emptyTrash = 0; calls.trashItem = 0;
});

async function mount(files: Record<string, string>) {
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const opened = async (name: string) => vi.waitFor(() => expect(root.querySelector(".preview-title h2")?.textContent).toBe(name));
const enter = async (name: string) => {
  const row = [...root.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((r) => r.querySelector(".file-name")?.textContent === name);
  await press(row);
  await settle();
};

const later = async (ms: number) => { for (let at = 0; at < ms; at += 50) await act(async () => { await new Promise((done) => setTimeout(done, 50)); }); };
const said = () => root.querySelector('main > [role="status"]')?.textContent;
const search = async (text: string) => {
  const input = root.querySelector<HTMLInputElement>('input[aria-label="Filter and search workspace files"]');
  if (!input) throw new Error("no filter box");
  await act(async () => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  return input;
};

it("heads the page with the folder, and says the folder that opened and how many files a search found", async () => {
  await mount({ "README.md": "# Hello", "notes/a.md": "a", "notes/b.md": "b" });
  await opened("README.md");
  expect(root.querySelector("main h1")?.textContent).toBe("Workspace files");
  await later(700);
  expect(said()).toBe("");
  await enter("notes");
  expect(root.querySelector("main h1")?.textContent).toBe("notes");
  await vi.waitFor(() => expect(said()).toBe("notes, 2 items"), 5000);
  const input = await search("a.md");
  await vi.waitFor(() => expect(said()).toMatch(/^\d+ match(es)?$/), 5000);
  // The arrow keys move through the list while the box keeps the focus: the box names the row they are on.
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  const row = document.getElementById(input.getAttribute("aria-activedescendant") ?? "");
  expect(row?.getAttribute("role")).toBe("option");
  expect(row?.getAttribute("aria-selected")).toBe("true");
  expect(document.getElementById(input.getAttribute("aria-controls") ?? "")?.getAttribute("role")).toBe("listbox");
  await search("zzzz");
  await vi.waitFor(() => expect(said()).toBe("No matches"), 5000);
}, 20_000);

it("lists what is in Trash as a list, and leaves a JSON file's folds to the browser's own", async () => {
  await mount({ "data.json": '{"a":{"b":1}}', "x.md": "x" });
  await enter("data.json");
  await vi.waitFor(() => expect(root.querySelector(".json-tree details > summary")).not.toBeNull());
  expect(root.querySelector('.json-tree[role="tree"], .json-tree [role="treeitem"]')).toBeNull();
  await press(moreRow(root, "Move to Trash"));
  await settle();
  await press(moreRow(root, "Open Trash"));
  await settle();
  expect(document.body.querySelector('[aria-label="Items in Trash"] > ul > li')?.textContent).toContain("data.json");
});
