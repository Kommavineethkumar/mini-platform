// @vitest-environment happy-dom
// Going about in folders: "+" and Mod+N, letters that lead to a name, out of a folder and back to its row, an order the other way round.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { readOrder, SORT_KEY, sortEntries } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { menuItem, moreRow, openMore, press } from "./menus";
import { nameFor } from "../src/toName";
import manifest from "../manifest.json";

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
      write: (path: string, content: string, expectedRevision: string, checkpoint = true) => worker["files.write.v1"]({ path, content, expectedRevision, checkpoint }, ctx()),
      create: (path: string, content = "") => worker["files.create.v1"]({ path, content }, ctx()),
      createFolder: (path: string) => worker["files.folder.create.v1"]({ path }, ctx()),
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
const sdk = vi.hoisted(() => ({ saved: new Map<string, unknown>(), toast: vi.fn(), handlers: new Map<string, () => Promise<unknown>>(), kvSet: vi.fn(), heard: new Map<string, Set<(data: unknown) => void>>(), send: vi.fn(), toastError: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" },
  cap: (capability: string, op: string, args: unknown) => disk.fake.ctx.cap(capability, op, args),
  view: { params: {}, slot: "full-page" },
  on: (event: string, fn: (data: unknown) => void) => { const all = sdk.heard.get(event) ?? new Set(); sdk.heard.set(event, all.add(fn)); return () => { all.delete(fn); }; },
  handle: (id: string, fn: () => Promise<unknown>) => { sdk.handlers.set(id, fn); return () => { if (sdk.handlers.get(id) === fn) sdk.handlers.delete(id); }; },
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: sdk.toastError },
  intents: { send: sdk.send },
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
const rows = () => [...root.querySelectorAll('[role="listbox"] [role="option"] .file-name')].map((el) => el.textContent);
const FILES = { "Letters/a.md": "a", "Letters/2026/may.md": "m", "Lists/b.md": "b", "budget.csv": "x", "plan.md": "p", "photo.txt": "ph", "Été.md": "e" };
const list = () => root.querySelector<HTMLElement>('[role="listbox"][aria-label="Files and folders"]') as HTMLElement;
const at = () => root.querySelector<HTMLElement>(".file-row.selected")?.dataset.flipKey;
const crumbs = () => [...root.querySelectorAll('nav[aria-label="Breadcrumbs"] button')].map((b) => b.textContent).join("/");
const key = async (k: string, init: KeyboardEventInit = {}, on: Element = list()) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  await act(async () => { on.dispatchEvent(e); }); await settle();
  return e.defaultPrevented;
};
const go = async (path: string) => { await press(root.querySelector<HTMLButtonElement>(`[data-flip-key="${path}"]`)); await settle(); };
const dialog = () => document.querySelector('[role="dialog"]')?.textContent ?? "";

it("makes a new file from + in Mini's bar and from Mod+N, and keeps New checkpoint among the actions", async () => {
  expect(manifest.topbar.actions.map((a) => [a.title, a.action])).toEqual([["Find file", "files.find.open.v1"], ["New file", "files.create.open.v1"], ["Checkpoints", "files.checkpoint.open.v1"]]);
  expect(manifest.actions.some((a) => a.id === "files.checkpoint.create.open.v1")).toBe(true);
  await mount(FILES);
  await act(async () => { expect(await sdk.handlers.get("files.create.open.v1")?.()).toEqual({ started: true }); }); await settle();
  expect(dialog()).toContain("New file");
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === "Cancel")?.click(); }); await settle();
  expect(await key("n", { ctrlKey: true })).toBe(true);
  expect(dialog()).toContain("New file");
});

it("goes to a name by its letters, and leaves keys with Ctrl and the filter alone", async () => {
  await mount(FILES);
  list().focus();
  expect(await key("p")).toBe(true); await key("l");
  expect(at()).toBe("plan.md");
  expect(await key("l", { ctrlKey: true })).toBe(false);
  const filter = root.querySelector("input") as HTMLInputElement;
  expect(await key("b", {}, filter)).toBe(false);
});

it("finds names as they are typed, again with the same letter, and without their accents", () => {
  const names = ["Letters", "Lists", "budget", "Été", "two words"];
  expect(nameFor(names, "l", -1)).toBe(0);
  expect(nameFor(names, "l", 0)).toBe(1);
  expect(nameFor(names, "ll", 1)).toBe(0);
  expect(nameFor(names, "li", 0)).toBe(1);
  expect(nameFor(names, "li", 1)).toBe(1);
  expect(nameFor(names, "ete", 0)).toBe(3);
  expect(nameFor(names, "two w", 0)).toBe(4);
  expect(nameFor(names, "z", 0)).toBe(-1);
  expect(nameFor([], "z", -1)).toBe(-1);
});

it("goes out with Backspace or Alt+Up, and stands on the folder it came out of", async () => {
  await mount(FILES);
  await go("Letters"); await go("Letters/2026");
  expect(crumbs()).toBe("Workspace/Letters/2026");
  list().focus();
  await key("Backspace");
  expect(crumbs()).toBe("Workspace/Letters");
  expect(at()).toBe("Letters/2026");
  expect(document.activeElement).toBe(list());
  await key("ArrowUp", { altKey: true });
  expect(crumbs()).toBe("Workspace");
  expect(at()).toBe("Letters");
  // At the top there is nowhere further out.
  expect(await key("Backspace")).toBe(false);
});

it("marks the way back from a crumb and from the button too, without taking the keyboard", async () => {
  await mount(FILES);
  await go("Letters"); await go("Letters/2026");
  const top = root.querySelector('nav[aria-label="Breadcrumbs"] button') as HTMLButtonElement;
  top.focus();
  await press(top); await settle();
  expect(at()).toBe("Letters");
  expect(document.activeElement).toBe(top);
  await go("Lists");
  await press(root.querySelector<HTMLButtonElement>('button[aria-label="Go to parent folder"]')); await settle();
  expect(at()).toBe("Lists");
});

it("turns an order round when it is chosen again, and keeps that", async () => {
  await mount({ "b.md": "bb", "a.md": "aaaa", "c.md": "c", "alpha/x.md": "x", "zeta/x.md": "x" });
  await press(moreRow(root, "Sort by name")); await settle();
  expect(rows()).toEqual(["zeta", "alpha", "c.md", "b.md", "a.md"]);
  expect(sdk.kvSet).toHaveBeenLastCalledWith(SORT_KEY, "name:back", "fixture");
  await press(moreRow(root, "Sort by size")); await settle();
  expect(rows()).toEqual(["alpha", "zeta", "a.md", "b.md", "c.md"]);
  expect(moreRow(root, "Sort by size")?.textContent).toContain("Largest first. Press again for smallest first");
  await press(menuItem("Sort by size")); await settle();
  expect(rows().slice(2)).toEqual(["c.md", "b.md", "a.md"]);
});

it("reads the order it kept, and puts what has no date last or first with the rest", () => {
  expect(readOrder("date:back")).toEqual({ by: "date", back: true });
  expect(readOrder("size")).toEqual({ by: "size", back: false });
  expect(readOrder("colour:back")).toEqual({ by: "name", back: false });
  const e = (name: string, mtime: number | null) => ({ name, kind: "file", size: 1, mtime });
  const all = [e("a", 5), e("b", null), e("c", 9), e("d", 5)];
  expect(sortEntries(all, "date").map((x) => x.name)).toEqual(["c", "a", "d", "b"]);
  expect(sortEntries(all, "date", true).map((x) => x.name)).toEqual(["b", "a", "d", "c"]);
});

it("lists its keys behind More", async () => {
  await mount(FILES);
  await openMore(root);
  await press(menuItem("More…")); await settle();
  await press(menuItem("Keyboard shortcuts")); await settle();
  expect(dialog()).toContain("Go out to the folder this one is in");
});
