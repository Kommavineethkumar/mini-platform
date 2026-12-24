// @vitest-environment happy-dom
// Files put where others like them are, as a person meets it: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { menuItem, moreRow, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
const calls = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined, fail: new Set<string>() }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      // The host lists folders first, then by lower-cased name (crates/mini-caps/src/fs.rs); the fake disk keeps no order.
      list: async (path = "", includeHidden = false, includeGit = false) => {
        const reply = await worker["files.list.v1"]({ path, includeHidden, includeGit }, ctx());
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
      tidyMove: async (ask: { moves: { name: string; folder: string }[] }) => {
        await calls.gate;
        return worker["files.tidy.move.v1"](ask, ctx());
      },
      tidyBack: (id: string, most: number) => worker["files.tidy.undo.v1"]({ id, most }, ctx()),
      move: async (path: string, to: string) => { await calls.gate; if (calls.fail.has(path)) throw new Error("This file is in use."); return worker["files.move.v1"]({ path, to }, ctx()); },
    },
  };
});
const sdk = vi.hoisted(() => ({
  saved: new Map<string, unknown>(), toast: vi.fn(), handlers: new Map<string, () => Promise<unknown>>(), kvSet: vi.fn(),
  apps: [] as unknown, send: vi.fn(), settings: {} as Record<string, unknown>, params: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>(),
}));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; },
  get settings() { return sdk.settings; },
  view: { get params() { return sdk.params; }, slot: "full-page" },
  on: (event: string, fn: (value: unknown) => void) => {
    const all = sdk.listeners.get(event) ?? new Set();
    sdk.listeners.set(event, all.add(fn));
    return () => { all.delete(fn); };
  },
  handle: (id: string, fn: () => Promise<unknown>) => { sdk.handlers.set(id, fn); return () => { if (sdk.handlers.get(id) === fn) sdk.handlers.delete(id); }; },
  cap: (capability: string, op: string, args: unknown) => disk.fake.ctx.cap(capability, op, args),
  request: async () => sdk.apps, intents: { send: sdk.send },
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {} },
  kv: {
    list: async (prefix: string) => [...disk.fake.store.keys()].filter((key) => key.startsWith(prefix)),
    get: async (key: string, workspace?: string) => key.startsWith("files:tidy:") ? disk.fake.store.get(key) : sdk.saved.get(`${workspace}:${key}`),
    set: async (key: string, value: unknown, workspace?: string) => { sdk.kvSet(key, value, workspace); sdk.saved.set(`${workspace}:${key}`, value); },
  },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => {
  await act(() => render(null, root));
  sdk.saved.clear(); sdk.toast.mockClear();
  calls.gate = undefined; calls.fail.clear(); sdk.settings = {}; sdk.params = {}; sdk.context = { workspace: "fixture" };
});

async function mount(files: Record<string, string>) {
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
const there = (path: string) => disk.fake.files.has(path);
const TITLE = "Put files where they belong";
const box = (label: string) => [...(modal(TITLE)?.querySelectorAll<HTMLLabelElement>("li label.mini-check") ?? [])].find((l) => l.textContent?.startsWith(label))?.querySelector("input") ?? null;
const go = () => modal(TITLE)?.querySelector<HTMLButtonElement>(".btn.primary") ?? null;
const open = async () => { await openMore(root); await press(menuItem("More…")); await press(menuItem("Put files where they belong…")); await settle(); };
const FILES = {
  "Bills/Northwind bill 2026-10.pdf": "october", "Bills/Northwind bill 2026-11.pdf": "november", "Work/Payslip Oct.pdf": "p", "Work/Payslip Nov.pdf": "p",
  "Northwind bill 2026-12.pdf": "december", "Northwind bill 2026-12 (1).pdf": "december", "Payslip Dec.pdf": "p", "menu.pdf": "m",
};

it("puts each file with others like it, leaves a copy and the rest, and one Undo takes it back", async () => {
  await mount(FILES);
  await open();
  expect(modal(TITLE)?.textContent).toContain("Holds 2 files named like");
  expect(box("Northwind bill 2026-12.pdf")?.checked).toBe(true);
  expect(box("Northwind bill 2026-12 (1).pdf")?.checked).toBe(false);
  expect(modal(TITLE)?.textContent).toContain("Maybe a copy");
  expect(modal(TITLE)?.textContent).toContain("1 file stays, because no folder holds files like it");
  expect(go()?.textContent).toBe("Move 2 files into 2 folders");
  await press(go());
  await settle();
  expect(modal(TITLE)).toBeNull();
  expect(there("Bills/Northwind bill 2026-12.pdf") && there("Work/Payslip Dec.pdf") && there("menu.pdf") && there("Northwind bill 2026-12 (1).pdf")).toBe(true);
  expect(rows()).not.toContain("Payslip Dec.pdf");
  const line = () => root.querySelector<HTMLElement>('[data-mini-region="file-column/job-result"]');
  expect(line()?.textContent).toContain("Moved 2 items into 2 folders.");
  await press(buttonIn(line(), "Undo"));
  await settle();
  expect([...disk.fake.files.keys()].filter((path) => path in FILES).sort()).toEqual(Object.keys(FILES).sort());
});

it("moves nothing that was left out, and says when nothing is ticked", async () => {
  await mount(FILES);
  await open();
  await press(box("Payslip Dec.pdf"));
  await press(box("Northwind bill 2026-12.pdf"));
  expect(go()?.disabled).toBe(true);
  expect(modal(TITLE)?.textContent).toContain("Nothing is ticked");
});

it("says so when a file could not be moved, and moves the others", async () => {
  await mount(FILES);
  calls.fail.add("Payslip Dec.pdf");
  await open();
  await press(go());
  await settle();
  expect(root.textContent).toContain("Moved 1 of 2 items into 1 folder.");
  expect(there("Payslip Dec.pdf") && there("Bills/Northwind bill 2026-12.pdf")).toBe(true);
});

it("says when no folder fits, and leaves a code project alone", async () => {
  await mount({ "Notes/a.md": "a", "menu.pdf": "m" });
  await open();
  expect(modal(TITLE)?.textContent).toContain("No place found for these files");
  expect(go()).toBeNull();
  await act(() => render(null, root));
  await mount({ ...FILES, "package.json": "{}" });
  await open();
  expect(modal(TITLE)?.textContent).toContain("This folder stays as it is");
});

it("offers the likely folder when one file is moved, and goes there", async () => {
  await mount(FILES);
  await press([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((row) => row.textContent?.startsWith("Payslip Dec")) ?? null);
  await settle();
  await press(moreRow(root, "Move to…"));
  await settle();
  const picker = () => modal("Move Payslip Dec.pdf");
  const place = picker()?.querySelector<HTMLButtonElement>('section[aria-label="Likely places"] button') ?? null;
  expect(place?.textContent).toContain("2 files named like it");
  await press(place);
  await settle();
  expect(picker()?.textContent).toContain("In Work");
  expect(picker()?.querySelector('section[aria-label="Likely places"]')).toBeNull();
  await press(buttonIn(picker(), "Move here"));
  await settle();
  expect(there("Work/Payslip Dec.pdf")).toBe(true);
});

it("offers no likely folder for a file that is like no other", async () => {
  await mount(FILES);
  await press([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((row) => row.textContent?.startsWith("menu.pdf")) ?? null);
  await settle();
  await press(moreRow(root, "Move to…"));
  await settle();
  expect(modal("Move menu.pdf")).not.toBeNull();
  expect(modal("Move menu.pdf")?.textContent).not.toContain("Likely places");
});
