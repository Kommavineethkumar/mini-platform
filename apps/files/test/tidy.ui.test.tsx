// @vitest-environment happy-dom
// Tidy a folder, as a person meets it: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { WORKSPACE } from "../src/policy";
import { closeMore, menuItem, openMore, press } from "./menus";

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
  sdk.saved.clear(); sdk.toast.mockClear(); sdk.kvSet.mockClear(); sdk.send.mockReset(); sdk.apps = [];
  calls.gate = undefined; calls.fail.clear(); sdk.settings = {}; sdk.params = {}; sdk.context = { workspace: "fixture" };
});

async function mount(files: Record<string, string>, on = true) {
  sdk.settings = on ? {} : { labsTidy: false };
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
  sdk.settings = { labsTidy: value };
  await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await settle();
};
const FILES = { "Old/plan.md": "o", "Pictures/taken.png": "t", "agenda.md": "a", "budget.csv": "b", "map.png": "m", "notes.md": "n", "taken.png": "p", ".env": "SECRET=1" };
const line = () => root.querySelector<HTMLElement>('[data-mini-region="file-column/job-result"]');
const on = (path: string) => disk.fake.files.has(path);
const sheet = () => modal("Tidy Workspace");
/** The rarer rows wait behind "More…" in the same menu. */
const openAll = async () => { await openMore(root); await press(menuItem("More…")); };
const open = async () => { await openAll(); await press(menuItem("Tidy this folder…")); await settle(); return sheet(); };
const box = (label: string) => [...(sheet()?.querySelectorAll<HTMLLabelElement>("label.mini-check") ?? [])].find((l) => l.textContent?.startsWith(label))?.querySelector("input") ?? null;
const go = () => sheet()?.querySelector<HTMLButtonElement>(".btn.primary") ?? null;
const files = () => [...disk.fake.files.keys()].sort();

it("is one row behind the menu's More… for everyone, and for no one who turned it off", async () => {
  await mount(FILES);
  await act(() => { root.querySelector<HTMLButtonElement>('button[aria-label="More"]')?.click(); });
  const shown = [...document.body.querySelectorAll('[role="menu"] [role="menuitem"]')].map((el) => el.textContent ?? "");
  // What the menu shows first is as it was: about ten rows, none of them new.
  expect(shown.some((label) => label.includes("Tidy"))).toBe(false);
  expect(shown.length).toBeLessThanOrEqual(11);
  await closeMore(root);
  expect(await open()).not.toBeNull();
  expect(root.textContent).not.toContain("can go into folders");
  await flip(false);
  expect(sheet()).toBeNull();
  await openAll();
  expect(menuItem("Open Trash")).not.toBeNull();
  expect(menuItem("Tidy this folder…")).toBeNull();
  await closeMore(root);
  // On again, as it was for someone who had it on in Labs.
  await flip(true);
  expect(await open()).not.toBeNull();
  expect(files()).toEqual(Object.keys(FILES).sort());
  const setting = manifest.settings.find((s) => s.key === "labsTidy");
  expect(setting).toMatchObject({ title: "Tidy this folder", default: true });
  expect(setting?.description).not.toContain("Labs");
});

it("shows every folder and file first, leaves out what is unticked or taken, moves the rest, and one Undo takes it back", async () => {
  await mount(FILES);
  await open();
  expect([...(sheet()?.querySelectorAll("h3") ?? [])].map((h) => h.textContent)).toEqual(["Pictures", "Documents", "Spreadsheets"]);
  expect(sheet()?.textContent).not.toContain(".env");
  expect(box("taken.png")?.disabled).toBe(true);
  expect(sheet()?.textContent).toContain("Already in “Pictures”");
  expect(go()?.textContent).toBe("Move 4 files into 3 folders");
  await press(box("Move files into Spreadsheets"));
  await press(box("agenda.md"));
  expect(go()?.textContent).toBe("Move 2 files into 2 folders");
  await press(buttonIn(sheet(), "Rename the folder Documents"));
  const field = sheet()?.querySelector<HTMLInputElement>('[aria-label="Folder name"]');
  if (!field) throw new Error("no name field");
  const type = (value: string) => act(() => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await type("");
  expect(go()?.disabled).toBe(true);
  // What is wrong with the name is said with its field.
  const wrong = document.getElementById(field.getAttribute("aria-describedby") ?? "");
  expect(wrong?.className).toBe("tidy-wrong");
  expect(wrong?.textContent?.trim()).toBeTruthy();
  await type("Meetings");
  await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await press(go());
  await settle(); await settle();
  expect(sheet()).toBeNull();
  expect(line()?.textContent).toContain("Moved 2 items into 2 folders.");
  expect(on("Pictures/map.png") && on("Meetings/notes.md") && on("agenda.md") && on("budget.csv") && on("taken.png") && on(".env")).toBe(true);
  await press(buttonIn(line(), "Undo"));
  await settle(); await settle();
  expect(line()?.textContent).toContain("Put back 2 items. The empty folder made for them is gone.");
  expect(files().filter((p) => !p.startsWith(".mini-trash"))).toEqual(Object.keys(FILES).sort());
  expect(rows()).not.toContain("Meetings");
});

it("asks about unsaved edits before their file moves, and can be stopped", async () => {
  const many = Object.fromEntries(Array.from({ length: 130 }, (_, i) => [`${String(i).padStart(3, "0")}.md`, "x"]));
  await mount(many);
  await press(buttonIn(root, "Edit"));
  const text = root.querySelector<HTMLTextAreaElement>(".text-preview textarea");
  if (!text) throw new Error("no editor");
  await act(() => { text.value = "changed"; text.dispatchEvent(new Event("input", { bubbles: true })); });
  await open();
  await press(go());
  expect(modal("Discard unsaved changes?")).not.toBeNull();
  expect(files()).toEqual(Object.keys(many));
  let release = () => {};
  calls.gate = new Promise<void>((done) => { release = done; });
  await press(buttonIn(modal("Discard unsaved changes?"), "Discard changes"));
  await settle();
  await press(buttonIn(root, "Stop"));
  release();
  await settle();
  expect(line()?.textContent).toContain("Moved 100 of 130 items into 1 folder. Stopped before the rest.");
  expect(on("Documents/099.md") && on("100.md")).toBe(true);
});

const DOWNLOADS = Object.fromEntries(["a.png", "b.png", "c.png", "d.md", "e.md", "f.csv", "g.csv", "h.zip"].map((name) => [`Downloads/${name}`, name]));
const command = async (args: unknown) => { await act(() => { for (const fn of sdk.listeners.get("command") ?? []) fn({ name: "view.params", args }); }); await settle(); };

it("opens one folder's sheet for another app, with the switch off too, and its Undo still shows", async () => {
  sdk.params = { tidy: "Downloads" };
  await mount({ ...DOWNLOADS, "a.md": "a" }, false);
  const asked = modal("Tidy Downloads");
  expect(asked).not.toBeNull();
  expect([...disk.fake.files.keys()].filter((p) => p.split("/").length > 2)).toEqual([]);
  await press(asked?.querySelector(".btn.primary") ?? null);
  await settle(); await settle();
  expect(on("Downloads/Pictures/a.png")).toBe(true);
  expect(line()?.textContent).toContain("Moved 8 items into 4 folders.");
  await press(buttonIn(line(), "Undo"));
  await settle(); await settle();
  expect(on("Downloads/a.png") && !on("Downloads/Pictures/a.png")).toBe(true);
  // The menu still follows the switch.
  await openAll();
  expect(menuItem("Tidy this folder…")).toBeNull();
});

it("checks what another app asks for: a folder inside the workspace, that is there, and not Trash", async () => {
  await mount({ ...DOWNLOADS, "a.md": "a" }, false);
  for (const [tidy, words] of [["../up", "leaves the active workspace"], [7, "could not tell which folder"], [".mini-trash", "Trash is managed by Files"], [".ssh", "blocked"]] as const) {
    await command({ tidy });
    expect(root.textContent).toContain(words);
    expect(document.body.querySelector('[aria-modal="true"]')).toBeNull();
  }
  await command({ tidy: "Gone" });
  expect(document.body.querySelector('[aria-modal="true"]')).toBeNull();
  await command({ tidy: "Downloads" });
  expect(modal("Tidy Downloads")).not.toBeNull();
});

it("leaves a code project and the folders in it alone, and says why", async () => {
  await mount({ ...FILES, "package.json": "{}", "docs/a.md": "a", "docs/b.png": "b" });
  await open();
  expect(sheet()?.textContent).toContain("The workspace folder looks like the folder of a code project. Moving its files can stop it from working, so Files leaves them where they are.");
  expect(go()).toBeNull();
  await press(buttonIn(sheet(), "Close"));
  await command({ tidy: "docs" });
  expect(modal("Tidy docs")?.textContent).toContain("“docs” is part of the code project in the workspace folder.");
  expect(modal("Tidy docs")?.querySelector(".btn.primary")).toBeNull();
});

it("puts a tidy back from the sheet when its line is long gone, and says what stayed", async () => {
  sdk.params = { tidy: "Downloads" };
  await mount({ ...DOWNLOADS, "a.md": "a" });
  expect(modal("Tidy Downloads")?.textContent).not.toContain("Tidied");
  await press(modal("Tidy Downloads")?.querySelector(".btn.primary") ?? null);
  await settle(); await settle();
  // Another visit: nothing of the tidy is left in this window.
  await act(() => render(null, root));
  await act(() => render(<App />, root));
  await settle(); await settle();
  disk.fake.files.set("Downloads/d.md", { content: "another", kind: "file", mtime: 1 });
  expect(modal("Tidy Downloads")?.textContent).toContain("Tidied today: 8 files moved.");
  await press(buttonIn(modal("Tidy Downloads"), "Put them back"));
  await settle(); await settle();
  expect(line()?.textContent).toContain("Put back 7 of 8 items.");
  expect(line()?.textContent).toContain("Another file has its old name now");
  expect(buttonIn(line(), "Undo")).toBeNull();
  expect(disk.fake.files.get("Downloads/d.md")?.content).toBe("another");
  expect(on("Downloads/Documents/d.md") && on("Downloads/a.png")).toBe(true);
});

describe("Do this every week?", () => {
  const weekly = () => root.querySelector<HTMLElement>(".mini-offer");
  const RECIPES = [{ id: "dev.mini.recipes", enabled: true }];
  const tidyDownloads = async (before?: () => Promise<void>) => {
    await command({ folder: "Downloads" });
    await openAll(); await press(menuItem("Tidy this folder…")); await settle();
    await before?.();
    await press(modal("Tidy Downloads")?.querySelector<HTMLButtonElement>(".btn.primary") ?? null);
    await settle(); await settle(); await settle();
  };
  it("is offered once a folder was tidied, and hands Recipes the folder's place and how, never what is in it", async () => {
    sdk.apps = RECIPES;
    await mount(DOWNLOADS);
    await tidyDownloads();
    expect(line()?.textContent).toContain("Moved 8 items");
    expect(weekly()?.textContent).toContain("Do this every week?");
    // Mini's chooser closed without a choice: the line is still there.
    sdk.send.mockResolvedValueOnce({ ok: false, handler: null, status: "cancelled" });
    await press(buttonIn(weekly(), "Set it up…")); await settle();
    expect(weekly()).not.toBeNull();
    sdk.send.mockResolvedValueOnce({ ok: true, handler: "dev.mini.recipes/view:main", status: "opened" });
    await press(buttonIn(weekly(), "Set it up…")); await settle();
    expect(sdk.send).toHaveBeenLastCalledWith({ intent: "recipe.run", data: { kind: "folder", path: `${WORKSPACE}/Downloads`, title: "Downloads", recipeId: "tidy-folder", inputs: { by: "Kind" }, routine: { onlyOne: true, label: "Tidy Downloads" } } });
    expect(weekly()).toBeNull();
    expect(line()).not.toBeNull();
  });
  it("goes with “Not now” and does not come back, and goes when the tidy is undone", async () => {
    sdk.apps = RECIPES;
    await mount(DOWNLOADS);
    await tidyDownloads();
    await press(buttonIn(weekly(), "Not now")); await settle();
    expect(weekly()).toBeNull();
    await press(buttonIn(line(), "Undo")); await settle(); await settle();
    await tidyDownloads();
    expect(line()?.textContent).toContain("Moved 8 items");
    expect(weekly()).toBeNull();
    sdk.saved.clear();
    await press(buttonIn(line(), "Undo")); await settle(); await settle();
    await tidyDownloads();
    expect(weekly()).not.toBeNull();
    await press(buttonIn(line(), "Undo")); await settle(); await settle();
    expect(weekly()).toBeNull();
  });
  it("is not offered without Recipes, or when a routine would not do the same", async () => {
    await mount(DOWNLOADS);
    await tidyDownloads();
    expect(weekly()).toBeNull();
    await press(buttonIn(line(), "Undo")); await settle(); await settle();
    sdk.apps = RECIPES;
    await tidyDownloads(async () => { await press([...(modal("Tidy Downloads")?.querySelectorAll<HTMLLabelElement>("label.mini-check") ?? [])].find((l) => l.textContent?.startsWith("d.md"))?.querySelector("input") ?? null); });
    expect(line()?.textContent).toContain("Moved 7 items");
    expect(weekly()).toBeNull();
  });
});

it("says what another way to group gives", async () => {
  await mount(FILES);
  await open();
  const said = sheet()?.querySelector('.sr-only[role="status"]');
  expect(said?.textContent).toMatch(/^3 folders\. /);
  await press(buttonIn(sheet(), "By name")); await settle();
  expect(said?.textContent).toBe("No clear groups by name");
});
