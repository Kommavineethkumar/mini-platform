// @vitest-environment happy-dom
// Make a table from these files (Labs), as a person meets it: text files on a fake disk, the real worker and the real rules.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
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
  reads: [] as string[], gate: undefined as Promise<void> | undefined, saved: new Map<string, unknown>(), toast: vi.fn(), handlers: new Map<string, () => Promise<unknown>>(), kvSet: vi.fn(),
  settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>(), intents: vi.fn(async (_: unknown) => ({ ok: true, handler: "dev.mini.tables", status: "handled" })),
  ask: vi.fn(async (_action: string, _input: { prompt: string }, _how?: unknown): Promise<unknown> => ({ status: "ok", output: { text: "", steps: 0, status: "done" } })),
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
    read: async (path: string, opts?: { encoding?: string; offset?: number; length?: number }) => {
      const file = disk.fake.files.get(path.replace(/^\$\{workspace\}\//, ""));
      if (!file) throw new Error("no file");
      if (opts?.encoding !== "base64") return file.content;
      sdk.reads.push(path); await sdk.gate;
      const bytes = Buffer.from(file.content, "utf8"), from = opts.offset ?? 0;
      return { data: bytes.subarray(from, from + (opts.length ?? bytes.length)).toString("base64"), size: bytes.length, eof: true };
    },
    stat: async (path: string) => {
      const file = disk.fake.files.get(path.replace(/^\$\{workspace\}\//, ""));
      return file ? { exists: true, kind: "file", size: Buffer.byteLength(file.content), mtime: file.mtime } : { exists: false, kind: "file", size: 0, mtime: 0 };
    },
  },
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {} }, intents: { send: sdk.intents },
  cap: (capability: string, op: string, args: unknown) => disk.fake.ctx.cap(capability, op, args),
  kv: {
    get: async (key: string, workspace?: string) => sdk.saved.get(`${workspace}:${key}`),
    set: async (key: string, value: unknown, workspace?: string) => { sdk.kvSet(key, value, workspace); sdk.saved.set(`${workspace}:${key}`, structuredClone(value)); },
    delete: async (key: string, workspace?: string) => { sdk.saved.delete(`${workspace}:${key}`); },
  },
  invokeOrWait: sdk.ask,
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => {
  await act(() => render(null, root));
  sdk.saved.clear(); sdk.toast.mockClear(); sdk.kvSet.mockClear(); sdk.intents.mockClear();
  sdk.gate = undefined; sdk.reads.length = 0; sdk.ask.mockReset(); sdk.settings = {}; sdk.context = { workspace: "fixture" };
});

beforeAll(async () => { await import("../src/filestable/TableSheet"); });

const ON = { labsFilesTable: true, labsPick: true }, ROW = "Make a table from these files…";
const settle = async () => { for (let i = 0; i < 16; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
async function mount(files: Record<string, string>, settings: Record<string, unknown> = ON) {
  sdk.settings = settings;
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const flip = async (settings: Record<string, unknown>) => { sdk.settings = settings; await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); }); await settle(); };
const sheet = () => document.body.querySelector<HTMLElement>(".mini-sheet");
const button = (text: string, within: ParentNode | null = document.body) => [...(within?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === text) ?? null;
const tap = async (el: HTMLElement | null | undefined) => { expect(el, "nothing to press").toBeTruthy(); await act(() => { el?.click(); }); await settle(); };
const cell = (path: string, id = "") => [...(sheet()?.querySelectorAll<HTMLElement>("[data-cell]") ?? [])].find((e) => e.dataset.cell === `${path}\n${id}`);
const says = (path: string, id: string) => cell(path, id)?.querySelector(".ft-say")?.textContent ?? "";
const field = () => sheet()?.querySelector<HTMLInputElement>(".ft-card input");
const type = async (input: HTMLInputElement | null | undefined, text: string) => { await act(() => { if (input) { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); } }); };
const key = async (el: HTMLElement | null | undefined, name: string) => { await act(() => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); }); await settle(); };
const open = async () => { await openMore(root); await press(menuItem(ROW)); await settle(); };
const files = () => [...disk.fake.files.keys()].filter((path) => !path.startsWith(".")).sort();
const again = async () => { await tap(button("Close", sheet())); await openMore(root); await press(menuItem(ROW)); await settle(); };

const bill = (no: string, day: string, net: number, more = "") => `Harbour & Finch Catering Ltd\n14 Quay Street\naccounts@harbourfinch.example\n\nBill to: Marlow Studio Ltd\n\nInvoice number: ${no}\nInvoice date: ${day}\n${more}\nSubtotal  £${net.toFixed(2)}\nVAT 20%  £${(net * 0.2).toFixed(2)}\nTotal due  £${(net * 1.2).toFixed(2)}\n`;
const BILLS = { "a.txt": bill("HF-2041", "10 January 2026", 100), "b.txt": bill("HF-2042", "9 February 2026", 200), "c.txt": "Owen Pryce, carpenter\n12 March 2026\nDoor  £85.00\nShelves  £240.00\n" };

it("adds nothing while the switch is off, and all of it goes when it is switched off", async () => {
  await mount(BILLS, {});
  await openMore(root);
  expect(menuItem(ROW)).toBeNull();
  await closeMore(root);
  expect(sdk.reads).toEqual([]);
  await flip(ON);
  await open();
  expect(cell("a.txt", "total")).toBeTruthy();
  await flip({});
  expect(sheet()).toBeNull();
});

it("retires an open source panel when Off and On arrive before the next paint", async () => {
  await mount(BILLS);
  await open();
  await vi.waitFor(() => expect(says("b.txt", "total")).toBe("240.00"));
  await tap(cell("b.txt", "total"));
  await vi.waitFor(() => expect(sheet()?.querySelector(".ft-source mark")?.textContent).toBe("£240.00"));
  await act(async () => {
    sdk.settings = {};
    for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings);
    sdk.settings = ON;
    for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings);
  });
  expect(sheet()).toBeNull();
  await open();
  await vi.waitFor(() => expect(says("b.txt", "total")).toBe("240.00"));
  expect(sheet()?.querySelector(".ft-panel")).toBeNull();
  expect(sdk.ask).not.toHaveBeenCalled();
  expect(sdk.intents).not.toHaveBeenCalled();
  expect(files()).toEqual(Object.keys(BILLS).sort());
});

it("is not offered by a folder with no papers to speak of", async () => {
  await mount({ "a.txt": "x", "pic.png": "x", "code.ts": "x" });
  await openMore(root);
  expect(menuItem(ROW)).toBeNull();
});

it("fills a row for each file, adds them up, and shows the place a cell came from", async () => {
  await mount(BILLS);
  await open();
  expect(["number", "total", "tax", "currency"].map((id) => says("a.txt", id))).toEqual(["HF-2041", "120.00", "20.00", "GBP"]);
  expect(sheet()?.querySelector("tfoot")?.textContent).toContain("£360.00");
  expect(sheet()?.querySelector("tfoot")?.textContent).toContain("1 without a total");
  await tap(cell("b.txt", "total"));
  expect(sheet()?.querySelector(".ft-source mark")?.textContent).toBe("£240.00");
  expect(field()?.value).toBe("240.00");
  // The arrow keys go on to the next cell, and the file beside goes with them.
  await key(cell("b.txt", "total"), "ArrowUp");
  expect(sheet()?.querySelector(".ft-panelhead strong")?.textContent).toBe("a.txt");
  expect(document.activeElement).toBe(cell("a.txt", "total"));
});

it("goes through what is not certain with Enter, and types where nothing was found", async () => {
  await mount(BILLS);
  await open();
  await tap([...(sheet()?.querySelectorAll<HTMLElement>(".ft-bar button") ?? [])].find((b) => /to check/.test(b.textContent ?? "")));
  expect(document.activeElement).toBe(field());
  expect(field()?.value).toBe("Owen Pryce");
  await key(field(), "Enter");
  expect(sheet()?.querySelector(".ft-card .lbl")?.textContent).toBe("Total");
  await type(field(), "a lot");
  await key(field(), "Enter");
  expect(sheet()?.querySelector('.ft-card [role="alert"]')?.textContent).toContain("Type an amount");
  await type(field(), "£325");
  await key(field(), "Enter");
  expect(sheet()?.querySelector(".ft-panel")).toBeNull();
  expect(says("c.txt", "total")).toBe("325.00");
  expect(sheet()?.querySelector(".ft-bar")?.textContent).toContain("Nothing left to check");
});

it("marks where typed words stand in the file, as pressing them there does", async () => {
  await mount(BILLS);
  await open();
  await tap(cell("a.txt", "total"));
  expect(sheet()?.querySelector(".ft-source mark")?.textContent).toBe("£120.00");
  await type(field(), "100");
  await key(field(), "Enter");
  expect(says("a.txt", "total")).toBe("100.00");
  expect(sheet()?.querySelector(".ft-source mark")?.textContent).toBe("£100.00");
  // Words of a longer line too.
  await tap(cell("c.txt", "from"));
  await type(field(), "Owen");
  await key(field(), "Enter");
  expect(sheet()?.querySelector(".ft-source mark")?.textContent).toBe("Owen");
});

it("keeps corrections, and reads only what is new or has changed", async () => {
  await mount(BILLS);
  await open();
  await tap(cell("c.txt", "total"));
  await type(field(), "325");
  await tap(button("Save", sheet()?.querySelector(".ft-card") ?? null));
  sdk.reads.length = 0;
  await again();
  expect(sdk.reads).toEqual([]);
  expect(says("c.txt", "total")).toBe("325.00");
  await tap(button("Close", sheet()));
  disk.fake.files.set("d.txt", { content: bill("HF-2043", "2 March 2026", 300), kind: "file", mtime: 9 });
  await act(() => render(null, root));
  await act(() => render(<App />, root)); await settle();
  await open();
  expect([...new Set(sdk.reads.map((path) => path.replace(/^.*\//, "")))]).toEqual(["d.txt"]);
  expect(sheet()?.querySelector(".ft-bar")?.textContent).toContain("1 new file read. Your corrections are kept.");
  expect([says("d.txt", "total"), says("c.txt", "total")]).toEqual(["360.00", "325.00"]);
});

it("points out the same invoice twice, and leaves one out of the sums and of the file", async () => {
  await mount({ ...BILLS, "a (1).txt": BILLS["a.txt"] });
  await open();
  expect(sheet()?.querySelector(".ft-notice")?.textContent).toContain("are the same invoice");
  await tap(button("Leave one out", sheet()));
  expect(sheet()?.querySelector("tfoot")?.textContent).toContain("£360.00");
  await tap(button("Save as a table", sheet()));
  await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => /CSV/.test(m.textContent ?? "")) ?? null);
  await settle();
  const [made] = files().filter((f) => f.endsWith(".csv"));
  expect(made).toBe("Files table.csv");
  const text = disk.fake.files.get(made ?? "")?.content ?? "";
  const plain = /^[A-Za-z0-9+/=\s]+$/.test(text) ? Buffer.from(text, "base64").toString("utf8") : text;
  expect(plain).toContain("2026-01-10,Harbour & Finch Catering Ltd,HF-2041,120.00,20.00,GBP,,a.txt");
  expect(plain).not.toContain("a (1).txt");
  // It is one new file, and one Undo takes it back.
  await tap(button("Undo", sheet()));
  expect(files().filter((f) => f.endsWith(".csv"))).toEqual([]);
});

it("stops when told to, and goes on from there", async () => {
  let go = () => {};
  sdk.gate = new Promise((done) => { go = done; });
  await mount(BILLS);
  await openMore(root); await press(menuItem(ROW)); await settle();
  expect(sheet()?.querySelector(".ft-reading")?.textContent).toContain("Reading 1 of 3");
  await tap(button("Stop", sheet()));
  expect(sheet()?.querySelector(".ft-bar")?.textContent).toContain("Stopped with 3 files left");
  await act(() => { go(); }); sdk.gate = undefined;
  await tap(button("Go on", sheet()));
  expect(says("a.txt", "total")).toBe("120.00");
});

it("finds a column the person names, and asks the Agent for the rest only when told to", async () => {
  await mount({ "1.txt": "Order number: 4711\nCustomer: Ada Lind\nDelivery address: 5 Orchard Lane, Taunton", "2.txt": "Order number: 4714\nCustomer: Theo Marsh\nDelivery address: 88 Elm Road, Leeds", "3.txt": "Hi, it's Callum.\nPlease bring them to 2 Harbour View, Oban.\nThis is order 4720." });
  await open();
  const id = "own:delivery address";
  expect([says("1.txt", id), says("3.txt", id)]).toEqual(["5 Orchard Lane, Taunton", ""]);
  // One note at a time: on to the one about this column.
  for (let i = 0; i < 4 && !sheet()?.querySelector(".ft-notice")?.textContent?.includes("Delivery address"); i++) await tap([...(sheet()?.querySelectorAll<HTMLElement>(".ft-notice button") ?? [])].find((b) => / more$/.test(b.textContent ?? "")));
  expect(sheet()?.querySelector(".ft-notice")?.textContent).toContain("“Delivery address” was found in 2 of 3 files.");
  await tap(button("Ask the Agent…", sheet()));
  expect(sdk.ask).not.toHaveBeenCalled();
  expect(document.querySelector(".ft-asklist")?.textContent).toContain("2 Harbour View");
  expect(document.querySelector(".ft-asklist")?.textContent).not.toContain("Theo Marsh");
  sdk.ask.mockResolvedValueOnce({ status: "ok", output: { text: "1|2|2 Harbour View, Oban", steps: 0, status: "done" } });
  await tap(button("Ask about 1 file"));
  expect(sdk.ask.mock.calls[0]?.[0]).toBe("agent.ask.v1");
  expect(says("3.txt", id)).toBe("2 Harbour View, Oban");
  expect(cell("3.txt", id)?.closest("td")?.dataset.state).toBe("agent");
  await tap(cell("3.txt", id));
  expect(sheet()?.querySelector(".ft-source mark")?.textContent).toBe("2 Harbour View, Oban");
  await key(field(), "Enter");
  expect(cell("3.txt", id)?.closest("td")?.dataset.state).toBeUndefined();
});

it("adds and takes away columns, and starts again from another set", async () => {
  await mount(BILLS);
  await open();
  await tap(button("Columns", sheet()));
  const panel = () => document.querySelector<HTMLElement>(".ft-cols"), heads = () => [...(sheet()?.querySelectorAll("thead th") ?? [])].map((h) => h.textContent);
  await type(panel()?.querySelector<HTMLInputElement>('input:not([type="checkbox"])'), "Bill to");
  await act(() => { panel()?.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle();
  expect(heads()).toContain("To");
  expect(says("a.txt", "to")).toBe("Marlow Studio Ltd");
  await tap([...(panel()?.querySelectorAll<HTMLElement>("input[type=checkbox]") ?? [])].find((c) => c.closest("label")?.textContent === "Currency"));
  expect(heads()).not.toContain("Currency");
  // With no column for it, the currency stands beside the amount.
  expect(says("a.txt", "total")).toBe("£120.00");
});

it("makes a table of picked files only", async () => {
  await mount(BILLS);
  for (const name of ["a.txt", "b.txt"]) await act(() => { [...root.querySelectorAll<HTMLElement>("[data-flip-key]")].find((r) => r.dataset.flipKey === name)?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
  await settle();
  await tap(root.querySelector<HTMLElement>('[aria-label="More for picked items"]'));
  await press(menuItem("Make a table from these…"));
  await settle();
  expect(sheet()?.querySelectorAll("tbody tr")).toHaveLength(2);
});
