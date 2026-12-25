// @vitest-environment happy-dom
// Names from what is inside (Labs), as a person meets it: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { closeMore, menuItem, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
const reads = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined, paths: [] as string[] }));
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
      trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
      trash: () => worker["files.trash.list.v1"](undefined, ctx()),
      restoreTrash: (id: string) => worker["files.trash.restore.v1"]({ id }, ctx()),
      emptyTrash: () => worker["files.trash.empty.v1"](undefined, ctx()),
      copy: (path: string, to?: string) => worker["files.copy.v1"](to === undefined ? { path } : { path, to }, ctx()),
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
  fs: { watch: async () => () => {}, stat: async () => ({ exists: false }), read: async (path: string, range: { offset: number; length: number }) => {
    const own = path.slice(path.indexOf("}/") + 2), file = disk.fake.files.get(own);
    reads.paths.push(own);
    await reads.gate;
    if (!file) throw new Error("no file");
    const bytes = Buffer.from(file.content, "utf8"), part = bytes.subarray(range.offset, range.offset + range.length);
    return { size: bytes.length, offset: range.offset, length: part.length, eof: range.offset + part.length >= bytes.length, data: part.toString("base64"), encoding: "base64" };
  } },
  cap: (capability: string, op: string, args: unknown) => disk.fake.ctx.cap(capability, op, args),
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
  reads.gate = undefined; reads.paths = []; sdk.settings = {}; sdk.context = { workspace: "fixture" };
});

async function mount(files: Record<string, string>, settings: Record<string, unknown> = { labsNames: true }) {
  sdk.settings = settings;
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const sheet = (label = "Suggest better names") => document.body.querySelector<HTMLElement>(`[aria-modal="true"][aria-label="${label}"]`);
const buttonIn = (scope: ParentNode | null, text: string) => [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const row = (name: string) => [...document.body.querySelectorAll<HTMLElement>(".inside-names > ul > li")].find((li) => li.querySelector(".inside-old")?.textContent === name);
const field = (name: string) => { const el = row(name)?.querySelector<HTMLInputElement>("input.inp"); if (!el) throw new Error(`no field for ${name}`); return el; };
const tick = (name: string) => row(name)?.querySelector<HTMLInputElement>("input[type=checkbox]") ?? null;
const type = (name: string, value: string) => act(() => { const el = field(name); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const key = (name: string, value: string) => act(() => { field(name).dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true })); });
const go = () => document.body.querySelector<HTMLButtonElement>(".mini-sheet .btn.primary");
const line = () => root.querySelector<HTMLElement>('[data-mini-region="file-column/job-result"]');
const open = async () => { await openMore(root); await press(menuItem("Suggest better names…")); await settle(); };
const files = () => [...disk.fake.files.keys()].sort();
const flip = async (settings: Record<string, unknown>) => { sdk.settings = settings; await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); }); await settle(); };

const FILES = {
  "2026-01-09 harbour rent.txt": "x", "2026-02-03 bay bakery.txt": "x", ".hidden 1.md": "# Secret plan here",
  "scan0012.txt": "ACME SUPPLIES LTD\n\nINVOICE\nInvoice date: 14 March 2026\n", "Untitled 3.md": "# Opening checklist\n", "document(4).csv": "a,b\n1,2\n", "scan9.docx": "PK",
};

it("has no row, and reads nothing, while the switch is off, and closes when it is turned off", async () => {
  await mount(FILES, {});
  await openMore(root);
  expect(menuItem("Open Trash")).not.toBeNull();
  expect(menuItem("Suggest better names…")).toBeNull();
  await closeMore(root);
  await flip({ labsNames: true });
  expect(reads.paths).toEqual([]);
  await open();
  expect(sheet()).not.toBeNull();
  await flip({});
  expect(sheet()).toBeNull();
  expect(files()).toEqual(Object.keys(FILES).sort());
});

it("has no row where every name is good already", async () => {
  await mount({ "Harbour rent.md": "# x", "README.md": "# y", "Old/scan1.md": "# Deep down here" });
  await openMore(root);
  expect(menuItem("Open Trash")).not.toBeNull();
  expect(menuItem("Suggest better names…")).toBeNull();
});

it("shows a name for each weak file in the folder's own style, lets it be changed or left out, and one Undo takes it back", async () => {
  await mount(FILES);
  await open();
  expect(sheet()?.textContent).toContain("Written like the other names here, such as “2026-01-09 harbour rent”.");
  expect(field("scan0012.txt").value).toBe("2026-03-14 acme supplies invoice");
  expect(row("scan0012.txt")?.textContent).toContain("Who it is from, and the invoice date");
  expect(field("Untitled 3.md").value).toBe("opening checklist");
  // What says nothing about itself is said to stay, and good names and hidden files are not read at all.
  expect(sheet()?.querySelector(".inside-stay")?.textContent).toContain("1 file keeps its name");
  expect(row("document(4).csv")).toBeUndefined();
  expect(new Set(reads.paths)).toEqual(new Set(["scan0012.txt", "Untitled 3.md", "document(4).csv"]));
  expect(go()?.textContent).toBe("Rename 2");
  await press(tick("scan0012.txt"));
  expect(go()?.textContent).toBe("Rename 1");
  // Typing in a file that was left out takes it back in.
  await type("scan0012.txt", "2026-03-14 paper bags");
  expect(tick("scan0012.txt")?.checked).toBe(true);
  await press(go());
  await settle();
  expect(sheet()).toBeNull();
  expect(files()).toEqual([".hidden 1.md", "2026-01-09 harbour rent.txt", "2026-02-03 bay bakery.txt", "2026-03-14 paper bags.txt", "document(4).csv", "opening checklist.md", "scan9.docx"].sort());
  expect(line()?.textContent).toContain("Renamed 2 items.");
  await press(buttonIn(line(), "Undo"));
  await settle();
  expect(files()).toEqual(Object.keys(FILES).sort());
});

it("will not start on a name that is taken or empty, says which, and one press puts the suggestion back", async () => {
  await mount(FILES);
  await open();
  await type("scan0012.txt", "2026-02-03 Bay Bakery");
  expect(row("scan0012.txt")?.textContent).toContain("“2026-02-03 bay bakery.txt” is already in this folder.");
  expect(sheet()?.textContent).toContain("1 name needs another look");
  expect(go()?.disabled).toBe(true);
  await type("scan0012.txt", " ");
  expect(row("scan0012.txt")?.textContent).toContain("Leaves no name before the ending.");
  expect(document.getElementById(field("scan0012.txt").getAttribute("aria-describedby") ?? "")?.textContent).toContain("Leaves no name before the ending.");
  await type("scan0012.txt", "a/b");
  expect(go()?.disabled).toBe(true);
  await press(buttonIn(row("scan0012.txt") ?? null, "Put back the suggestion for scan0012.txt"));
  expect(field("scan0012.txt").value).toBe("2026-03-14 acme supplies invoice");
  expect(go()?.disabled).toBe(false);
  // Enter goes on to the next name; it never starts the renaming.
  await act(() => { field("scan0012.txt").focus(); });
  await key("scan0012.txt", "Enter");
  expect(sheet()?.ownerDocument.activeElement).toBe(field("Untitled 3.md"));
});

it("leaves out a file another page links to, and says so", async () => {
  await mount({ "Untitled 1.md": "# The hill at sunset\n", "Trip.md": "See [this](Untitled%201.md)", "Untitled 2.md": "# The quay\n", "Other.md": "My Untitled 2.mdx" });
  await open();
  expect(tick("Untitled 1.md")?.checked).toBe(false);
  expect(row("Untitled 1.md")?.textContent).toContain("“Trip.md” links to it by its old name, so it is left out.");
  expect(tick("Untitled 2.md")?.checked).toBe(true);
  expect(go()?.textContent).toBe("Rename 1");
});

it("can be stopped while it reads, and keeps what it found", async () => {
  await mount(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`scan${i}.md`, `# Harbour page ${"abcdefghi"[i]}\n`])));
  let let_go = () => {};
  reads.gate = new Promise((done) => { let_go = done; });
  await open();
  expect(sheet()?.textContent).toContain("Reading 1 of 9 files…");
  expect(go()?.disabled).toBe(true);
  await press(buttonIn(sheet(), "Stop"));
  let_go();
  await settle();
  expect(reads.paths.length).toBe(4);
  expect(go()?.textContent).toBe("Rename 4");
  expect(sheet()?.querySelector(".inside-stay")?.textContent).toContain("Stopped before this one.");
});

it("is a fourth way for picked files, only while its switch is on, and leaves good names and folders alone", async () => {
  await mount({ ...FILES, "Plans/a.md": "x" }, { labsPick: true });
  const pick = async () => {
    await act(() => { root.querySelector('[role="listbox"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true })); });
    await press(buttonIn(root.querySelector('[data-mini-region="file-column/picked"]'), "Rename…"));
    await settle();
  };
  await pick();
  const ways = () => [...document.body.querySelectorAll('.mini-sheet [role="radio"]')].map((b) => b.textContent);
  expect(ways()).toEqual(["Replace words", "Add before or after", "Number them"]);
  await flip({ labsPick: true, labsNames: true });
  expect(ways()).toEqual(["Replace", "Add", "Number", "From what is inside"]);
  expect(reads.paths).toEqual([]);
  await press([...document.body.querySelectorAll<HTMLButtonElement>('.mini-sheet [role="radio"]')].at(-1) ?? null);
  await settle();
  expect(go()?.textContent).toBe("Rename 2");
  const stay = document.body.querySelector(".inside-stay")?.textContent;
  expect(stay).toContain("Its name is good already.");
  expect(stay).toContain("Folders keep their names.");
  await press(go());
  await settle();
  expect(files()).toContain("2026-03-14 acme supplies invoice.txt");
  expect(line()?.textContent).toContain("Renamed 2 items.");
});
