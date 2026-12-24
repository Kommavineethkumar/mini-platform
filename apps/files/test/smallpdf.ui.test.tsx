// @vitest-environment happy-dom
// Make a PDF smaller (Labs), as a person meets it: the view runs against the real worker on a fake disk, and the PDFs are read,
// made smaller and written for real. Only the drawing of pages, which needs a canvas, is made up.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { closeMore, menuItem, openMore, press } from "./menus";
import { classic, scan } from "./build-scan";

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
const pdf = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined, saved: new Map<string, Uint8Array>(), bytes: new Map<string, Uint8Array>(), looked: [] as string[] }));
vi.mock("../src/smallpdf/look", () => ({ Looker: class {
  little = async (_: unknown, page: number) => `data:,little-${page}`;
  both = async (_: unknown, want: { way: string }, __: string, page: number) => { pdf.looked.push(`${want.way} ${page + 1}`); return { was: new Blob(["was"]), now: new Blob(["now"]) }; };
  close() {}
} }));
vi.mock("../src/pdfpages/read", async () => {
  const { nextFreeName } = await import("../src/core"), { WORKSPACE } = await import("../src/policy");
  class Stopped extends Error {}
  const names = (folder: string) => [...new Set([...disk.fake.files.keys()].filter((p) => p.startsWith(folder ? `${folder}/` : "")).map((p) => p.slice(folder ? folder.length + 1 : 0).split("/")[0]))];
  return {
    Stopped,
    readAll: async (path: string) => pdf.bytes.get(path) ?? new Uint8Array(),
    savePdf: async (folder: string, name: string, pieces: { all: () => Uint8Array }, _pages: number, go: () => boolean) => {
      await pdf.gate;
      if (!go()) throw new Stopped("Stopped.");
      const path = `${folder ? `${folder}/` : ""}${nextFreeName(name, names(folder))}`;
      pdf.saved.set(path, pieces.all());
      await disk.fake.ctx.cap("host.fs", "create", { path: `${WORKSPACE}/${path}`, content: "%PDF", encoding: "utf8" });
      return path;
    },
  };
});
const sdk = vi.hoisted(() => ({
  saved: new Map<string, unknown>(), toast: vi.fn(), handlers: new Map<string, () => Promise<unknown>>(), kvSet: vi.fn(),
  settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>(), intents: vi.fn(async (_: unknown) => ({ ok: true, handler: "dev.mini.reader", status: "handled" })),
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
      return file ? { exists: true, kind: "file", size: pdf.bytes.get(path.replace(/^\$\{workspace\}\//, ""))?.length ?? file.content.length, mtime: file.mtime } : { exists: false, kind: "file", size: 0, mtime: 0 };
    },
  },
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {} }, intents: { send: sdk.intents },
  cap: (capability: string, op: string, args: unknown) => disk.fake.ctx.cap(capability, op, args),
  kv: {
    get: async (key: string, workspace?: string) => sdk.saved.get(`${workspace}:${key}`),
    set: async (key: string, value: unknown, workspace?: string) => { sdk.kvSet(key, value, workspace); sdk.saved.set(`${workspace}:${key}`, value); },
  },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
const SCAN = scan(2), LONG = scan(6), NOTE = classic({ 1: "<< /Type /Catalog /Pages 2 0 R >>", 2: "<< /Type /Pages /Count 1 /Kids [3 0 R] >>", 3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>" });
const LOCKED = classic({ 1: "<< /Type /Catalog /Pages 2 0 R >>", 2: "<< /Type /Pages /Count 0 /Kids [] >>", 3: "<< /Filter /Standard >>" }, "/Encrypt 3 0 R");
vi.setConfig({ testTimeout: 60_000 });
beforeAll(async () => { await import("../src/smallpdf/SmallerSheet"); });
afterEach(async () => {
  await act(() => render(null, root));
  sdk.saved.clear(); sdk.toast.mockClear();
  pdf.gate = undefined; pdf.saved.clear(); pdf.bytes.clear(); pdf.looked = []; sdk.settings = {}; sdk.context = { workspace: "fixture" };
});
const ON = { labsSmallPdf: true, labsPick: true };
async function mount(pdfs: Record<string, Uint8Array>, settings: Record<string, unknown> = ON) {
  sdk.settings = settings;
  for (const [path, bytes] of Object.entries(pdfs)) pdf.bytes.set(path, bytes);
  disk.fake = fakeCtx({ ...Object.fromEntries(Object.keys(pdfs).map((path) => [path, "%PDF"])), "Notes.md": "# Notes" });
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const settle = async () => { for (let i = 0; i < 30; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const flip = async (settings: Record<string, unknown>) => { sdk.settings = settings; await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); }); await settle(); };
const sheet = () => document.body.querySelector<HTMLElement>('aside[role="dialog"]');
const said = () => sheet()?.textContent ?? "";
const button = (text: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === text) ?? null;
const main = () => sheet()?.querySelector<HTMLButtonElement>(".btn.primary") ?? null;
const row = (name: string) => [...root.querySelectorAll<HTMLElement>("[data-flip-key]")].find((el) => el.dataset.flipKey === name);
const click = (el: Element | undefined | null, more: Record<string, boolean> = {}) => act(() => { el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...more })); });
const files = () => [...disk.fake.files.keys()].filter((path) => !path.startsWith(".")).sort();
const choose = (label: string) => click([...document.body.querySelectorAll<HTMLElement>('[role="dialog"] input[type="radio"]')].find((el) => el.closest("label")?.textContent?.startsWith(label)));
const sizes = () => [...document.body.querySelectorAll(".smaller-size")].map((el) => el.textContent);
/** Until every choice shown has its size. */
const weighed = () => vi.waitFor(async () => { await settle(); expect(said()).not.toMatch(/becomes…/); expect(said()).not.toBe(""); }, { timeout: 50_000 });
const from = async (name: string) => { await click(row(name)); await settle(); await openMore(root, "file"); await press(menuItem("Make it smaller…")); await settle(); };
const pickAnd = async (...names: string[]) => { for (const name of names) await click(row(name), { ctrlKey: true }); await settle(); await press(root.querySelector<HTMLButtonElement>('[aria-label="More for picked items"]')); await settle(); };

it("is not there while its switch is off", async () => {
  await mount({ "Lease.pdf": SCAN }, { labsPick: true });
  await click(row("Lease.pdf")); await settle(); await openMore(root, "file");
  expect(menuItem("Make it smaller…")).toBeNull();
  await closeMore(root);
  await pickAnd("Lease.pdf");
  expect(document.body.textContent).not.toMatch(/smaller/);
});

it("shows what each choice comes to, saves the copy beside the original, and one Undo takes it away", async () => {
  await mount({ "Lease.pdf": SCAN });
  await from("Lease.pdf");
  expect(sheet()?.textContent).toMatch(/Your original stays as it is/);
  await weighed();
  await vi.waitFor(async () => { await settle(); expect(sizes()).toEqual([expect.stringMatching(/KB$/), "Under 5 MB already", expect.stringMatching(/[KM]B$/)]); });
  expect(said()).toMatch(/2 scanned pages are nearly all of the/);
  expect(said()).toMatch(/Goes beside the original, as “Lease \(smaller\)\.pdf”/);
  await click(main());
  await vi.waitFor(async () => { await settle(); expect(files()).toEqual(["Lease (smaller).pdf", "Lease.pdf", "Notes.md"]); });
  expect(sheet()).toBeNull();
  expect(root.textContent).toMatch(/Made a copy, “Lease \(smaller\)\.pdf”\./);
  const made = pdf.saved.get("Lease (smaller).pdf");
  expect(made && made.length < SCAN.length / 10).toBe(true);
  await click(button("Undo"));
  await vi.waitFor(async () => { await settle(); expect(files()).toEqual(["Lease.pdf", "Notes.md"]); });
});

it("says what it can't do, and offers two files that are small enough", async () => {
  await mount({ "Lease.pdf": LONG });
  await from("Lease.pdf"); await weighed();
  await choose("For a form"); await click(button("Other")); await settle();
  expect(said()).toMatch(/Type a size to stay under/);
  expect(main()?.disabled).toBe(true);
  const field = sheet()?.querySelector<HTMLInputElement>('[aria-label="Size to stay under, in megabytes"]');
  await act(() => { if (field) { field.value = "0.05"; field.dispatchEvent(new Event("input", { bubbles: true })); } });
  await weighed();
  expect(said()).toMatch(/One file can't go under 0\.05 MB.* is the smallest that can still be read/);
  expect(said()).toMatch(/All pages become black and white to fit/);
  await click(button("Split into 2 files")); await weighed();
  expect(said()).toMatch(/becomes 2 files under 0\.05 MB/);
  await click(button("Save 2 files"));
  await vi.waitFor(async () => { await settle(); expect(files()).toEqual(["Lease (smaller, 1 of 2).pdf", "Lease (smaller, 2 of 2).pdf", "Lease.pdf", "Notes.md"]); }, { timeout: 30_000 });
  for (const bytes of pdf.saved.values()) expect(bytes.length).toBeLessThanOrEqual(50_000);
  expect(root.textContent).toMatch(/Made 2 files under 0\.05 MB each, beside the original\./);
});

it("makes nothing where nothing is gained, and says why a locked one stays", async () => {
  await mount({ "Note.pdf": NOTE, "Slip.pdf": LOCKED });
  await from("Note.pdf"); await weighed();
  expect(said()).toMatch(/It is as small as it gets/);
  expect(main()).toBeNull();
  await choose("For a form"); await weighed();
  expect(said()).toMatch(/It is under 5 MB already/);
  await click(button("Close")); await settle();
  await from("Slip.pdf"); await settle();
  await vi.waitFor(async () => { await settle(); expect(said()).toMatch(/“Slip\.pdf” can't be made smaller.*It is locked/); });
  expect(files()).toEqual(["Note.pdf", "Notes.md", "Slip.pdf"]);
});

it("opens the page that changes the most, goes through the others, and comes back to the same choice", async () => {
  await mount({ "Lease.pdf": SCAN });
  await from("Lease.pdf"); await weighed(); await settle();
  await click(sheet()?.querySelector(".smaller-compare")); await settle();
  const [first] = pdf.looked, page = Number(first?.split(" ")[1]);
  expect(first).toMatch(/^screen /);
  expect(said()).toMatch(`Page ${page} of 2`);
  await click(button(page === 1 ? "Next page" : "Page before")); await settle();
  expect(pdf.looked.at(-1)).toBe(`screen ${3 - page}`);
  await click(button("Back")); await settle();
  expect(main()?.textContent).toBe("Save a smaller copy");
});

it("takes several at once, leaves out what can't be, and lets go of the picked ones", async () => {
  await mount({ "A.pdf": SCAN, "B.pdf": SCAN.slice(), "Slip.pdf": LOCKED });
  await pickAnd("A.pdf", "B.pdf", "Slip.pdf", "Notes.md");
  await press(menuItem("Make PDFs smaller…")); await settle(); await weighed();
  expect(said()).toMatch(/Make 3 PDFs smaller/); expect(said()).toMatch(/Slip\.pdf.*It is locked/);
  await click(button("Save 2 smaller copies"));
  await vi.waitFor(async () => { await settle(); expect(files()).toEqual(["A (smaller).pdf", "A.pdf", "B (smaller).pdf", "B.pdf", "Notes.md", "Slip.pdf"]); }, { timeout: 30_000 });
  expect(root.textContent).toMatch(/Made 2 smaller copies beside the originals\./);
  expect(root.textContent).not.toMatch(/4 picked/);
});

it("goes away with its switch, and leaves nothing half made when stopped", async () => {
  await mount({ "Lease.pdf": SCAN });
  await from("Lease.pdf"); await weighed();
  let open = () => {};
  pdf.gate = new Promise((ok) => { open = ok; });
  await click(main()); await settle();
  await click(button("Stop")); open();
  await vi.waitFor(async () => { await settle(); expect(root.textContent).toMatch(/Stopped\. No copy was made\./); });
  expect(files()).toEqual(["Lease.pdf", "Notes.md"]);
  pdf.gate = undefined;
  await from("Lease.pdf");
  expect(sheet()).not.toBeNull();
  await flip({ labsPick: true });
  expect(sheet()).toBeNull();
});
