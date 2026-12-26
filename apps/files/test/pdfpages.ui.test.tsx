// @vitest-environment happy-dom
// Arrange PDF pages (Labs), as a person meets it: the view runs against the real worker on a fake disk, and the PDFs are read
// and written for real. Only the drawing, which needs a canvas, is made up.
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
const pdf = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined, saved: [] as { path: string; bytes: Uint8Array }[], closed: 0 }));
vi.mock("../src/pdfpages/read", async () => {
  const { PdfFile } = await import("../src/pdfpages/pdf/open"), { factsOf } = await import("../src/pdfpages/pdf/arrange"), { PdfProblem } = await import("../src/pdfpages/pdf/objects"), { nextFreeName } = await import("../src/core"), { WORKSPACE } = await import("../src/policy");
  class Stopped extends Error {}
  const names = (folder: string) => [...new Set([...disk.fake.files.keys()].filter((p) => p.startsWith(folder ? `${folder}/` : "")).map((p) => p.slice(folder ? folder.length + 1 : 0).split("/")[0]))];
  const word = (file: InstanceType<typeof PdfFile>, at: number) => { const s = file.get(file.pages[at].dict.get("Contents")) as unknown as { bytes: Uint8Array }; return new TextDecoder().decode(s.bytes); };
  return {
    Stopped,
    openFile: async (path: string) => {
      const text = disk.fake.files.get(path)?.content;
      if (text === undefined) throw new PdfProblem("none", "It is no longer in this folder.");
      const file = new PdfFile(Uint8Array.from(text, (c) => c.charCodeAt(0)));
      return { file, bytes: text.length, facts: factsOf(file), shown: {}, close: () => { pdf.closed++; } };
    },
    // A page says by its own text what it looks like.
    lookAt: async ({ file }: { file: InstanceType<typeof PdfFile> }, at: number) => { const w = word(file, at); return { look: { url: `data:,${w}`, w: 21, h: 30 }, seen: { empty: w === "empty", print: w, ...(w === "side" ? { side: 90 } : { side: 0 }) } }; },
    lookCloser: async () => ({ url: "data:,large", w: 21, h: 30 }),
    newFolder: async (beside: string, name: string) => { const path = `${beside ? `${beside}/` : ""}${nextFreeName(name, names(beside), "dir")}`; await disk.fake.ctx.cap("host.fs", "mkdir", { path: `${WORKSPACE}/${path}` }); return path; },
    savePdf: async (folder: string, name: string, pieces: { all: () => Uint8Array }, _pages: number, go: () => boolean) => {
      await pdf.gate;
      if (!go()) throw new Stopped();
      const path = `${folder ? `${folder}/` : ""}${nextFreeName(name, names(folder))}`, bytes = pieces.all();
      pdf.saved.push({ path, bytes });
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
      return file ? { exists: true, kind: "file", size: file.content.length, mtime: file.mtime } : { exists: false, kind: "file", size: 0, mtime: 0 };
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
/** A PDF of pages that each hold one word. */
const book = (...pages: string[]) => `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /MediaBox [0 0 210 300] /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ")}] >>\nendobj\n${pages.map((text, i) => `${3 + i * 2} 0 obj\n<< /Type /Page /Parent 2 0 R /Contents ${4 + i * 2} 0 R >>\nendobj\n${4 + i * 2} 0 obj\n<< /Length ${text.length} >>\nstream\n${text}\nendstream\nendobj\n`).join("")}trailer\n<< /Root 1 0 R >>`;
beforeAll(async () => { await Promise.all([import("../src/pdfpages/ArrangeSheet"), import("../src/pdfpages/pdf/open")]); });
afterEach(async () => {
  await act(() => render(null, root));
  sdk.saved.clear(); sdk.toast.mockClear(); sdk.intents.mockClear();
  pdf.gate = undefined; pdf.saved = []; pdf.closed = 0; sdk.settings = {}; sdk.context = { workspace: "fixture" };
});
const ON = { labsPdfPages: true, labsPick: true };
async function mount(files: Record<string, string>, settings: Record<string, unknown> = ON) {
  sdk.settings = settings;
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const settle = async () => { for (let i = 0; i < 30; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const flip = async (settings: Record<string, unknown>) => { sdk.settings = settings; await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); }); await settle(); };
const sheet = () => document.body.querySelector<HTMLElement>('aside[role="dialog"]');
const button = (text: string) => [...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === text) ?? null;
const main = () => sheet()?.querySelector<HTMLButtonElement>(".papers-foot .btn.primary") ?? null;
const cards = () => [...(sheet()?.querySelectorAll<HTMLButtonElement>(".papers-page") ?? [])];
/** The words on the pages, in order. */
const words = () => cards().map((card) => card.querySelector("img")?.getAttribute("src")?.replace("data:,", "")).join(" ");
const nameField = () => sheet()?.querySelector<HTMLInputElement>(".papers-foot input");
const row = (name: string) => [...root.querySelectorAll<HTMLElement>("[data-flip-key]")].find((el) => el.dataset.flipKey === name);
const key = (el: Element | undefined, name: string, more: Record<string, boolean> = {}) => act(() => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more })); });
const click = (el: Element | undefined | null, more: Record<string, boolean> = {}) => act(() => { el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...more })); });
const files = () => [...disk.fake.files.keys()].filter((path) => !path.startsWith(".")).sort();
/** Pages, turns and text of a PDF that was saved, read back. */
const inside = async (bytes: Uint8Array) => { const { PdfFile } = await import("../src/pdfpages/pdf/open"), file = new PdfFile(bytes); return file.pages.map((p) => `${new TextDecoder().decode((file.get(p.dict.get("Contents")) as unknown as { bytes: Uint8Array }).bytes)}${p.dict.get("Rotate") ? `@${String(p.dict.get("Rotate"))}` : ""}`).join(" "); };
const pickAnd = async (...names: string[]) => { for (const name of names) await click(row(name), { ctrlKey: true }); await settle(); await press(root.querySelector<HTMLButtonElement>('[aria-label="More for picked items"]')); await settle(); };
const openOne = async (name: string) => { await click(row(name)); await settle(); await press([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Arrange pages…")); await settle(); };
const FILES = { "Lease.pdf": book("one", "two", "three", "four"), "Pay part 2.pdf": book("p3", "empty"), "Pay part 1.pdf": book("p1", "p2"), "Plan.md": "# Plan" };

it("adds nothing while the switch is off, and all of it goes when it is switched off", async () => {
  await mount(FILES, { labsPick: true });
  await click(row("Lease.pdf")); await settle();
  expect(root.textContent).not.toContain("Arrange pages");
  await openMore(root, "file");
  expect(menuItem("Arrange pages…")).toBeNull();
  await closeMore(root);
  await pickAnd("Pay part 1.pdf", "Pay part 2.pdf");
  expect(menuItem("Put into one PDF…")).toBeNull();
  await flip(ON);
  await press(menuItem("Put into one PDF…")); await settle();
  expect(sheet()).not.toBeNull();
  await flip({ labsPick: true });
  expect(sheet()).toBeNull();
  // What was open is given back.
  expect(pdf.closed).toBe(2);
});

it("takes one page out of a PDF: pick it, keep only it, save; Undo takes the new file away", async () => {
  await mount(FILES);
  await openOne("Lease.pdf");
  expect(words()).toBe("one two three four");
  // Nothing is different yet, so there is nothing to save.
  expect(main()?.disabled).toBe(true);
  await click(cards()[3]);
  expect(sheet()?.querySelector(".pdfp-bar")?.textContent).toContain("1 picked");
  await press(button("Keep only this")); await settle();
  expect(words()).toBe("four");
  expect(nameField()?.value).toBe("Lease, page 4");
  expect(main()?.textContent).toBe("Save a new PDF, 1 page");
  await press(main()); await settle();
  expect(files()).toEqual(["Lease, page 4.pdf", ...Object.keys(FILES)].sort());
  expect(await inside(pdf.saved[0].bytes)).toBe("four");
  expect(sheet()?.textContent).toContain("Your PDF is ready");
  expect(button("Show it")).not.toBeNull();
  await press(button("Undo")); await settle();
  expect(files()).toEqual(Object.keys(FILES).sort());
  expect(sheet()).toBeNull();
});

it("puts picked files into one, offers their order, the empty page, and does neither by itself", async () => {
  await mount(FILES);
  await pickAnd("Lease.pdf", "Pay part 2.pdf", "Plan.md");
  expect(menuItem("Arrange pages…")).toBeNull();
  await press(menuItem("Put into one PDF…")); await settle();
  expect(sheet()?.textContent).toContain("“Plan.md” is not here.");
  expect(words()).toBe("one two three four p3 empty");
  expect(sheet()?.querySelector(".pdfp-hint")?.textContent).toContain("Page 6 is empty.");
  await press(button("Leave it out")); await settle();
  expect(words()).toBe("one two three four p3");
  // Back from the row of pages that were left out.
  await press(button("Put page 2 of Pay part 2 back")); await settle();
  expect(words()).toBe("one two three four p3 empty");
  await press(button("No, leave it so"));
  expect(sheet()?.querySelector(".pdfp-hint")).toBeNull();
  // Another file, from the folder: only what can go in is listed.
  await press(button("Add")); await settle();
  const choices = [...document.body.querySelectorAll<HTMLButtonElement>(".shelf-choice")];
  expect(choices.map((c) => c.querySelector(".file-name")?.textContent)).toEqual(["Lease.pdf", "Pay part 1.pdf", "Pay part 2.pdf"]);
  await press(choices[1]); await settle();
  expect(words()).toBe("one two three four p3 empty p1 p2");
  await press(main()); await settle();
  expect(await inside(pdf.saved[0].bytes)).toBe("one two three four p3 empty p1 p2");
});

it("the order of the names, when they give one", async () => {
  await mount({ "Statement April.pdf": book("a"), "Statement March.pdf": book("m1", "m2") });
  await pickAnd("Statement April.pdf", "Statement March.pdf");
  await press(menuItem("Put into one PDF…")); await settle();
  expect(sheet()?.querySelector(".pdfp-hint")?.textContent).toContain("By their names, the order is March and April.");
  expect(words()).toBe("a m1 m2");
  await press(button("Put them in order")); await settle();
  expect(words()).toBe("m1 m2 a");
  expect(nameField()?.value).toBe("Statement March to April");
});

it("works from the keyboard: move, turn, leave out, undo, let go, look, pick a row of pages", async () => {
  await mount(FILES);
  await openOne("Lease.pdf");
  await act(() => cards()[0].focus());
  await key(cards()[0], "ArrowRight", { shiftKey: true });
  expect(words()).toBe("two one three four");
  expect(document.activeElement).toBe(cards()[1]);
  await key(cards()[1], "Delete");
  expect(words()).toBe("two three four");
  await key(document.activeElement ?? undefined, "z", { ctrlKey: true }); await key(document.activeElement ?? undefined, "z", { ctrlKey: true });
  expect(words()).toBe("one two three four");
  await click(cards()[0]); await click(cards()[2], { shiftKey: true });
  expect(cards().map((c) => c.getAttribute("aria-pressed"))).toEqual(["true", "true", "true", "false"]);
  // Together, one place on.
  await key(cards()[0], "ArrowRight", { shiftKey: true });
  expect(words()).toBe("four one two three");
  await press(button("Turn"));
  await key(cards()[0], "Escape");
  expect(sheet()?.querySelector(".pdfp-bar")?.textContent).not.toContain("picked");
  await key(cards()[1], "Enter"); await settle();
  expect(sheet()?.textContent).toContain("Page 2 of 4");
  await press(button("Done")); await settle();
  await press(main()); await settle();
  expect(await inside(pdf.saved[0].bytes)).toBe("four one@90 two@90 three@90");
});

it("splits into files in one folder, and one Undo takes all of it away", async () => {
  await mount(FILES);
  await openOne("Lease.pdf");
  await press(sheet()?.querySelector<HTMLButtonElement>('[aria-label="More"]')); await press(menuItem("Split into separate files…")); await settle();
  expect(main()?.textContent).toBe("Save 4 PDFs");
  await press(button("Where I choose"));
  // Without a place to cut there is one file, which is no split.
  expect(main()?.disabled).toBe(true);
  await click(cards()[2]);
  expect(main()?.textContent).toBe("Save 2 PDFs");
  await press(main()); await settle();
  expect(pdf.saved.map((s) => s.path)).toEqual(["Lease/Lease, pages 1 and 2.pdf", "Lease/Lease, pages 3 and 4.pdf"]);
  expect(await inside(pdf.saved[1].bytes)).toBe("three four");
  await press(button("Undo")); await settle();
  expect(files()).toEqual(Object.keys(FILES).sort());
});

it("says why a file can't be opened, and asks before changes are lost", async () => {
  await mount({ ...FILES, "Bank.pdf": `${book("x").replace("/Root 1 0 R", "/Root 1 0 R /Encrypt << /V 1 >>")}` });
  await openOne("Bank.pdf");
  expect(sheet()?.textContent).toContain("“Bank.pdf” could not be opened");
  expect(sheet()?.textContent).toContain("It is locked");
  await press(button("Close")); await settle();
  await openOne("Lease.pdf");
  await press(button("Leave page 1 out"));
  await press(sheet()?.querySelector<HTMLButtonElement>(".dh button")); await settle();
  expect(sheet()?.textContent).toContain("Close without saving?");
  expect(document.activeElement?.textContent).toBe("Keep arranging");
  await press(button("Keep arranging"));
  expect(words()).toBe("two three four");
  await press(sheet()?.querySelector<HTMLButtonElement>(".dh button"));
  await press([...(sheet()?.querySelectorAll<HTMLButtonElement>(".pdfp-leave button") ?? [])][1]); await settle();
  expect(sheet()).toBeNull();
});

it("a stop leaves nothing behind", async () => {
  await mount(FILES);
  await openOne("Lease.pdf");
  await press(button("Leave page 1 out"));
  let go = () => {};
  pdf.gate = new Promise((ok) => { go = ok; });
  await press(main());
  expect(button("Stop")).not.toBeNull();
  await press(button("Stop"));
  go(); await settle();
  expect(files()).toEqual(Object.keys(FILES).sort());
  expect(sheet()?.querySelector('[role="status"]')?.textContent).toBe("Stopped. Nothing was saved.");
  expect(words()).toBe("two three four");
});

it("says that the pages are there, and how the keyboard moves one", async () => {
  await mount(FILES);
  await openOne("Lease.pdf");
  expect(sheet()?.querySelector('[role="status"]')?.textContent).toBe("4 pages ready");
  expect(sheet()?.querySelector(".papers-hint")?.textContent).toContain("press Shift and an arrow key");
});
