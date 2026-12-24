// @vitest-environment happy-dom
// Clear out copies (Labs), as a person meets it: the view runs against the real worker on a fake disk.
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
// No canvas here: a made-up picture is said to be a scene at a size by its own text, "market 800x600".
vi.mock("../src/copies/draw", () => ({ drawPicture: async (path: string, w: number, h: number) => {
  const [, name = "", sw, sh] = /^(\w+) (\d+)x(\d+)/.exec(disk.fake.files.get(path)?.content ?? "") ?? [], rgba = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.fill(128 + 100 * Math.sin((name.length + 1) * (i % w) * (24 / w)) * Math.cos((((i / w) | 0) * 24) / h), i * 4, i * 4 + 3);
  return { rgba, w: Number(sw), h: Number(sh) };
} }));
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
    read: async (path: string, opts?: { offset?: number; length?: number }) => {
      const file = disk.fake.files.get(path.replace(/^\$\{workspace\}\//, ""));
      if (!file) throw new Error("no file");
      return opts?.length === undefined ? file.content : { data: file.content.slice(opts.offset, (opts.offset ?? 0) + opts.length), size: file.content.length };
    },
    stat: async (path: string) => {
      const file = disk.fake.files.get(path.replace(/^\$\{workspace\}\//, ""));
      return file ? { exists: true, kind: "file", size: file.content.length, mtime: file.mtime } : { exists: false, kind: "file", size: 0, mtime: 0 };
    },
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
  calls.gate = undefined; calls.list = 0; sdk.settings = {}; sdk.context = { workspace: "fixture" };
});

async function mount(files: Record<string, string>, settings: Record<string, unknown> = { labsCopies: true }) {
  sdk.settings = settings;
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const modal = (label: string) => document.body.querySelector<HTMLElement>(`[aria-modal="true"][aria-label="${label}"]`);
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const flip = async (value: boolean) => {
  sdk.settings = { labsCopies: value };
  await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await settle();
};

const PDF = "p".repeat(3000), MENU = "m".repeat(2000);
const FILES = {
  "agenda.md": "a".repeat(200), "Price list.pdf": PDF, "Old/Price list (1).pdf": PDF, "Downloads/Price list.pdf": PDF,
  "Menu.pdf": MENU, "Print/Menu copy.pdf": MENU, "Plan.md": "We print [this](Print/Menu%20copy.pdf).", ".env": "SECRET=1",
};
const sheet = () => document.body.querySelector<HTMLElement>('[role="dialog"][aria-label^="Copies in"]');
const open = async () => { await openMore(root); await press(menuItem("Find copies…")); for (let i = 0; i < 6; i++) await settle(); };
const section = (label: string) => sheet()?.querySelector<HTMLElement>(`section[aria-label="${label}"]`) ?? null;
/** Every file of the exact copies, as "keep", "goes" or "stays", with its path. */
const marks = () => Object.fromEntries([...(section("Exactly the same")?.querySelectorAll("li") ?? [])].map((li) => {
  const box = li.querySelector<HTMLInputElement>("input"), path = li.querySelector(".copies-name")?.getAttribute("title") ?? "";
  return [path, !box ? "keep" : box.checked ? "goes" : "stays"];
}));
const main = () => sheet()?.querySelector<HTMLButtonElement>(".df .btn.primary") ?? null;
const paths = () => [...disk.fake.files.keys()].filter((path) => !path.startsWith(".")).sort();
const tick = (path: string) => press([...(sheet()?.querySelectorAll<HTMLElement>("li") ?? [])].find((li) => li.querySelector(".copies-name")?.getAttribute("title") === path)?.querySelector<HTMLElement>("input"));

it("adds nothing while the switch is off, and the row and the sheet go with it", async () => {
  await mount(FILES, {});
  await openMore(root);
  expect(menuItem("Find copies…")).toBeNull();
  await closeMore(root);
  await flip(true);
  await open();
  expect(sheet()).not.toBeNull();
  await flip(false);
  expect(sheet()).toBeNull();
});

it("marks what stays and why, says what the button does, and one Undo puts every copy back", async () => {
  await mount(FILES);
  const before = paths();
  await open();
  expect(marks()).toEqual({ "Price list.pdf": "keep", "Old/Price list (1).pdf": "goes", "Downloads/Price list.pdf": "goes", "Print/Menu copy.pdf": "keep", "Menu.pdf": "goes" });
  expect(section("Exactly the same")?.textContent).toContain("Linked from Plan.md");
  expect(sheet()?.textContent).toContain("7.8 KB comes free when you empty Trash.");
  expect(main()?.textContent).toBe("Move 3 copies to Trash");
  await press(main());
  await settle(); await settle();
  expect(sheet()).toBeNull();
  expect(paths()).toEqual(["Plan.md", "Price list.pdf", "Print/Menu copy.pdf", "agenda.md"]);
  expect(root.textContent).toContain("Moved 3 items to Trash.");
  await press(buttonIn(root, "Undo"));
  await settle(); await settle();
  expect(paths()).toEqual(before);
});

it("keeps another one with a press, warns when a note would lose its file, and skips a set", async () => {
  await mount(FILES);
  await open();
  const keep = buttonIn(sheet(), "Keep Menu.pdf");
  expect(keep?.getAttribute("aria-pressed")).toBe("false");
  await press(keep);
  expect(keep?.getAttribute("aria-pressed")).toBe("true");
  expect(marks()).toMatchObject({ "Menu.pdf": "keep", "Print/Menu copy.pdf": "goes" });
  expect(sheet()?.textContent).toContain("Linked from Plan.md, which would lose it");
  await press(buttonIn(sheet(), "Leave this set as it is"));
  expect(marks()).toMatchObject({ "Old/Price list (1).pdf": "stays", "Downloads/Price list.pdf": "stays" });
  expect(main()?.textContent).toBe("Move 1 copy to Trash");
  await tick("Print/Menu copy.pdf");
  expect(main()?.disabled).toBe(true);
  await press(buttonIn(sheet(), "Tick the others again"));
  expect(main()?.textContent).toBe("Move 2 copies to Trash");
});

it("leaves a set alone when its kept file is gone by the time the button is pressed, and says why", async () => {
  await mount(FILES);
  await open();
  disk.fake.files.delete("Price list.pdf");
  await press(main());
  await settle(); await settle();
  expect(paths()).toEqual(["Downloads/Price list.pdf", "Old/Price list (1).pdf", "Plan.md", "Print/Menu copy.pdf", "agenda.md"]);
  expect(root.textContent).toContain("Moved 1 of 3 items to Trash.");
  expect(root.textContent).toContain("The one to keep, Price list.pdf, is no longer there.");
});

it("asks about unsaved edits before their file goes", async () => {
  await mount({ "agenda.md": "hello ".repeat(300), "Notes/agenda.md": "hello ".repeat(300), "Start.md": "[agenda](Notes/agenda.md)" });
  await press([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((row) => row.textContent?.includes("agenda.md")));
  await settle();
  await press(buttonIn(root, "Edit"));
  const editor = root.querySelector<HTMLTextAreaElement>("textarea");
  await act(() => { if (editor) { editor.value = "typed"; editor.dispatchEvent(new Event("input", { bubbles: true })); } });
  await open();
  expect(marks()).toEqual({ "Notes/agenda.md": "keep", "agenda.md": "goes" });
  await press(main());
  await press(buttonIn(modal("Discard unsaved changes?"), "Keep editing"));
  await settle();
  expect(disk.fake.files.has("agenda.md")).toBe(true);
  expect(root.querySelector("textarea")?.value).toBe("typed");
});

it("shows look-alike pictures side by side with their sizes and ticks none of them", async () => {
  await mount({ "Stall.jpg": "market 2400x1600", "Site/stall small.jpg": "market 800x533", "Harbour.jpg": "sea 2400x1600" });
  await open();
  expect(section("Exactly the same")).toBeNull();
  const alike = section("Pictures that look alike");
  expect([...(alike?.querySelectorAll(".copies-name") ?? [])].map((el) => el.textContent)).toEqual(["Stall.jpg", "stall small.jpg"]);
  expect(alike?.textContent).toContain("2,400 × 1,600");
  expect(alike?.textContent).toContain("The largest");
  expect(alike?.querySelector<HTMLInputElement>("input")?.checked).toBe(false);
  expect(main()?.disabled).toBe(true);
  await tick("Site/stall small.jpg");
  expect(main()?.textContent).toBe("Move 1 picture to Trash");
  await press(main());
  await settle(); await settle();
  expect(paths()).toEqual(["Harbour.jpg", "Stall.jpg"]);
});

it("says so when there is nothing, with what was left out", async () => {
  await mount({ "a.md": "one", "b.md": "two", ".env": "SECRET=1" });
  await open();
  expect(sheet()?.textContent).toContain("No copies in this folder");
  expect(sheet()?.textContent).toContain("1 blocked item.");
  expect(main()).toBeNull();
});

it("can be stopped, and says what it shows is not everything", async () => {
  await mount(FILES);
  let go = () => {};
  calls.gate = new Promise((done) => { go = done; });
  await open();
  expect(sheet()?.textContent).toContain("Looking through Workspace…");
  await press(buttonIn(sheet(), "Stop and show what was found"));
  go();
  await settle(); await settle();
  expect(sheet()?.textContent).toContain("You stopped after");
});

it("opens from What takes up space, only while both are on", async () => {
  await mount(FILES, { labsSpace: true });
  const space = () => document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="What takes up space"]');
  const show = async () => { await openMore(root); await press(menuItem("What takes up space")); await settle(); await settle(); };
  await show();
  expect(space()?.textContent).toContain("Price list.pdf");
  expect(buttonIn(space(), "Clear out copies…")).toBeNull();
  sdk.settings = { labsSpace: true, labsCopies: true };
  await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await press(buttonIn(space(), "Clear out copies…"));
  for (let i = 0; i < 6; i++) await settle();
  expect(space()).toBeNull();
  expect(marks()).toMatchObject({ "Price list.pdf": "keep" });
});
