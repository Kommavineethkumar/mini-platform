// @vitest-environment happy-dom
// History (Labs), as a person meets it: the view runs against the real worker on a fake disk, and both keep the history in one store.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { readRow, ROWS, sortRows } from "../src/history/model";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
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
      historyBack: (id: string, items?: number[]) => worker["files.history.back.v1"]({ id, ...(items ? { items } : {}) }, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({ toast: vi.fn(), toastError: vi.fn(), kv: 0, settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>() }));
vi.mock("@mini/sdk", () => {
  const store = () => disk.fake.store, own = (key: string) => { if (key.startsWith(ROWS)) sdk.kv++; };
  return { mini: {
    get context() { return sdk.context; },
    get settings() { return sdk.settings; },
    view: { params: {}, slot: "full-page" },
    on: (event: string, fn: (value: unknown) => void) => { const all = sdk.listeners.get(event) ?? new Set(); sdk.listeners.set(event, all.add(fn)); return () => { all.delete(fn); }; },
    handle: () => () => {},
    cap: async () => { throw new Error("no such operation"); },
    fs: { watch: async () => () => {}, stat: async (path: string) => { const f = disk.fake.files.get(path.replace("${workspace}/", "")); return f ? { exists: true, kind: "file", size: f.content.length, mtime: f.mtime } : { exists: false }; }, read: async () => "" },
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

const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, ms / 6)); }); };
/** The page loads when it is first wanted, which takes longer while other suites run beside this one. */
function waitFor<T>(f: () => T | Promise<T>) { return vi.waitFor(f, { timeout: 4000 }); }
const FILES: Record<string, string> = { "Notes.md": "Notes\n", "Ideas.md": "Ideas\n", "Plan.md": "# Plan\n", "Trip/hotel.md": "Hotel\n", "Trip/map.md": "Map\n", "Bills/May.pdf": "1" };
const AGENT = { kind: "agent", runId: "r", appId: "dev.mini.agent" };
async function mount(settings: Record<string, unknown> = { labsHistory: true }, before?: (call: (action: string, input: unknown, actor?: object) => Promise<unknown>) => Promise<void>) {
  sdk.settings = settings;
  disk.fake = fakeCtx(FILES);
  (disk.fake.ctx as { settings: unknown }).settings = settings;
  // biome-ignore lint/suspicious/noExplicitAny: whichever action the test names.
  await before?.((action, input, actor) => (worker as any)[action](input, actor ? { ...disk.fake.ctx, actor } : disk.fake.ctx));
  await act(() => render(<App />, root));
  await waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle(30);
}
const has = (path: string) => disk.fake.files.has(path);
const kept = () => sortRows([...disk.fake.store].flatMap(([k, v]) => k.startsWith(ROWS) ? readRow(k, v) ?? [] : []));
const page = () => root.querySelector<HTMLElement>(".hist-page");
const lines = () => [...(page()?.querySelectorAll<HTMLElement>(".hist-said > bdi") ?? [])].map((b) => b.textContent);
const rowOf = (text: string) => [...(page()?.querySelectorAll<HTMLElement>(".hist-row") ?? [])].find((r) => r.querySelector(".hist-said")?.textContent?.includes(text));
const button = (text: string, scope: ParentNode | null | undefined = document) => [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const listRow = (path: string) => root.querySelector<HTMLElement>(`.file-list [data-flip-key="${path}"]`);
const menuOf = async (el: Element | null | undefined) => { await act(() => { el?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 5, clientY: 5 })); }); };
const pick = async (label: string, value: string) => { const el = page()?.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`); await act(() => { if (el) { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); } }); await settle(10); };
const search = async (text: string) => { const el = page()?.querySelector<HTMLInputElement>('input[type="search"]'); await act(() => { if (el) { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); } }); await settle(10); };
const openPage = async () => { await openMore(root); await press(menuItem("History")); await waitFor(() => expect(page()?.querySelector(".hist-body")).not.toBeNull()); await waitFor(() => expect(page()?.querySelector(".loading")).toBeNull()); await settle(30); };
const work = async (call: (action: string, input: unknown, actor?: object) => Promise<unknown>) => {
  await call("files.rename.v1", { path: "Plan.md", name: "Plan B.md" });
  await call("files.move.v1", { path: "Notes.md", to: "Trip" }, AGENT);
  await call("files.trash.v1", { path: "Trip/hotel.md" }); await call("files.trash.v1", { path: "Trip/map.md" });
};

it("is not there while its switch is off, and an empty page says what will be in it", async () => {
  await mount({}); await openMore(root); expect(menuItem("History")).toBeNull(); expect(sdk.kv).toBe(0);
  await act(() => render(null, root)); await mount(); await openPage();
  expect(page()?.textContent).toContain("Nothing noted yet"); expect(page()?.querySelector(".hist-tools")).toBeNull();
});

it("by day, in plain words, with who did it, and found again by word, kind and person", async () => {
  await mount(undefined, work); await openPage();
  expect(lines()).toEqual(["Moved 2 files from “Trip” to Trash", "Moved “Notes.md” to “Trip”", "Renamed “Plan.md” to “Plan B.md”"]);
  expect(page()?.querySelector(".hist-day h3")?.textContent).toContain("Today"); expect(rowOf("Notes.md")?.querySelector(".hist-who")?.textContent).toBe("Agent"); expect(page()?.querySelector(".hist-title p")?.textContent).toBe("3 changes");
  await pick("Who did it", "agent"); expect(lines()).toEqual(["Moved “Notes.md” to “Trip”"]); await pick("Who did it", "*");
  await pick("Kind of change", "renamed"); expect(lines()).toEqual(["Renamed “Plan.md” to “Plan B.md”"]); await pick("Kind of change", "");
  await search("hotel"); expect(lines()).toEqual(["Moved 2 files from “Trip” to Trash"]); await search("nowhere"); expect(page()?.textContent).toContain("Nothing here fits");
  await press(button("Clear search and filters", page())); expect(lines()).toHaveLength(3);
});

it("takes back one that was not the last, one of many, and says why when it cannot", async () => {
  await mount(undefined, work); await openPage();
  await press(button("Take back", rowOf("Renamed")) ?? button("Take back: Renamed “Plan.md” to “Plan B.md”")); await settle(80);
  expect(has("Plan.md") && !has("Plan B.md")).toBe(true); expect(rowOf("Renamed")?.textContent).toContain("Taken back"); expect(listRow("Plan.md") ?? page()).not.toBeNull();
  const many = rowOf("Moved 2 files"); await press(many?.querySelector<HTMLElement>(".hist-open")); expect(many?.querySelectorAll(".hist-items > li")).toHaveLength(2);
  await press(button("Take back map.md", page())); await settle(80); expect(has("Trip/map.md")).toBe(true); expect(has("Trip/hotel.md")).toBe(false); expect(rowOf("Moved 2 files")?.textContent).toContain("1 item taken back");
  disk.fake.files.set("Notes.md", { content: "another", kind: "file", mtime: 9 });
  await press(button("Take back: Moved “Notes.md” to “Trip”")); await settle(80);
  expect(rowOf("Notes.md")?.querySelector(".hist-why")?.textContent).toBe("There is another “Notes.md” in the workspace folder now."); expect(disk.fake.files.get("Notes.md")?.content).toBe("another"); expect(has("Trip/Notes.md")).toBe(true);
});

it("goes to the file where it is now, shows only one file's, and is cleared by the person alone", async () => {
  await mount(undefined, async (call) => { await work(call); await call("files.rename.v1", { path: "Plan B.md", name: "Plan C.md" }); });
  await openPage(); await press(rowOf("Renamed “Plan.md”")?.querySelector<HTMLElement>(".hist-open")); await settle(80); expect(root.querySelector(".preview-title h2")?.textContent).toBe("Plan C.md"); expect(page()).not.toBeNull();
  await press(button("Close the history", page())); await settle(30); await menuOf(listRow("Plan C.md")); await press(menuItem("History…")); await waitFor(() => expect(lines()).toEqual(["Renamed “Plan B.md” to “Plan C.md”", "Renamed “Plan.md” to “Plan B.md”"]));
  await press(button("Show all", page())); expect(lines()).toHaveLength(4);
  await press(button("More for the history", page())); await press(menuItem("Clear history…")); await press(button("Clear history", document.querySelector('[role="dialog"]'))); await settle(80);
  expect(kept()).toEqual([]); expect(page()?.textContent).toContain("Nothing noted yet"); expect(has("Plan C.md")).toBe(true);
});

it("what the view itself puts on the disk is noted once, and can go to Trash again", async () => {
  await mount(); disk.fake.files.set("Trip/photo.jpg", { content: "jpg", kind: "file", mtime: 50 });
  const { wrote } = await import("../src/newhere/own");
  wrote("Trip/photo.jpg"); await settle(1100); await waitFor(() => expect(kept()).toHaveLength(1));
  await openPage(); expect(lines()).toEqual(["Added “photo.jpg”"]);
  await press(button("Take back: Added “photo.jpg”")); await settle(80); expect(has("Trip/photo.jpg")).toBe(false); expect(kept()[0]?.items[0]?.back).toBeTruthy();
});
