// @vitest-environment happy-dom
// Join and split PDFs (Labs), as a person meets it: the view runs against the real worker on a fake disk, with real PDFs.
import { PDFDocument } from "pdf-lib";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { closeMore, menuItem, moreButton, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx>, gate: undefined as Promise<void> | undefined }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      list: async (path = "", includeHidden = false) => {
        const reply = await worker["files.list.v1"]({ path, includeHidden }, ctx());
        reply.entries.sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || a.name.localeCompare(b.name));
        return reply;
      },
      search: (query: string, path = "") => worker["files.search.v1"]({ query, path }, ctx()),
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      checkpoints: (path?: string) => worker["files.checkpoint.list.v1"](path ? { path } : {}, ctx()),
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
      trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
      trash: () => worker["files.trash.list.v1"](undefined, ctx()),
      restoreTrash: (id: string) => worker["files.trash.restore.v1"]({ id }, ctx()),
    },
  };
});
// No canvas here: what a page looks like is checked in the running app (tools/e2e/labs-pdfpages.e2e.mjs).
vi.mock("../src/pdfpages/draw", () => ({ thumbOfPage: async (_: unknown, __: unknown, at: number) => ({ url: `data:page,${at}`, words: `Part ${at + 1}`, partial: false }), openPicture: async () => { throw new Error("no canvas"); } }));
const sdk = vi.hoisted(() => ({ toast: vi.fn(), settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>() }));
const relative = (path: string) => path.replace(/^\$\{workspace\}\/?/, "");
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; },
  get settings() { return sdk.settings; },
  view: { params: {}, slot: "full-page" },
  on: (event: string, fn: (value: unknown) => void) => { const all = sdk.listeners.get(event) ?? new Set(); sdk.listeners.set(event, all.add(fn)); return () => { all.delete(fn); }; },
  handle: () => () => {},
  fs: {
    watch: async () => () => {},
    list: async (path: string) => (await disk.fake.ctx.cap<{ entries: unknown[] }>("host.fs", "list", { path })).entries,
    read: async (path: string, opts: { offset?: number; length?: number }) => { await disk.gate; return disk.fake.ctx.cap("host.fs", "read", { path, encoding: "base64", ...opts }); },
    stat: async (path: string) => { const file = disk.fake.files.get(relative(path)); return { exists: !!file, kind: "file", size: file?.raw?.length ?? 0, mtime: 0 }; },
  },
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {} }, intents: { send: async () => ({ ok: true }) }, activities: { trigger: async () => {} },
  cap: (capability: string, op: string, args: unknown) => disk.fake.ctx.cap(capability, op, args),
  kv: { get: async () => undefined, set: async () => {} },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
// happy-dom's never says that anything is in sight. Without one, every page is drawn.
vi.stubGlobal("IntersectionObserver", undefined);

const root = document.body.appendChild(document.createElement("div"));
const pdfs: Record<string, Buffer> = {};
beforeAll(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  // Each page is as wide as its number says, so it can be told in the new PDF.
  const made = async (from: number, count: number) => { const doc = await PDFDocument.create(); for (let i = 0; i < count; i++) doc.addPage([from + i, 500]); return Buffer.from(await doc.save()); };
  pdfs["Lease.pdf"] = await made(301, 4); pdfs["Plan.pdf"] = await made(401, 1); pdfs["Broken.pdf"] = Buffer.from("not a pdf");
});
afterEach(async () => { await act(() => render(null, root)); sdk.toast.mockClear(); sdk.settings = {}; sdk.context = { workspace: "fixture" }; disk.gate = undefined; });

const settle = async (n = 30) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((done) => setTimeout(done, 1)); }); };
async function mount(names: string[], settings: Record<string, unknown> = { labsPdfPages: true }) {
  sdk.settings = settings;
  disk.fake = fakeCtx(Object.fromEntries([...names, "Notes.md"].map((name) => [name, "# Notes"])));
  for (const name of names) { const file = disk.fake.files.get(name); if (file) file.raw = pdfs[name.slice(name.lastIndexOf("/") + 1)]; }
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(row(names[0] ?? "")).toBeTruthy());
  await settle();
}
const row = (path: string) => [...root.querySelectorAll<HTMLElement>("[data-flip-key]")].find((el) => el.dataset.flipKey === path);
const sheet = () => document.body.querySelector<HTMLElement>(".pp-dialog");
const button = (text: string, within: ParentNode | null = sheet()) => [...within?.querySelectorAll<HTMLButtonElement>("button") ?? []].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === text) ?? null;
const tiles = () => [...sheet()?.querySelectorAll<HTMLElement>(".pp-tile") ?? []];
const labels = () => tiles().map((tile) => tile.querySelector("strong")?.textContent);
const list = () => sheet()?.querySelector<HTMLElement>(".pp-list");
const key = (name: string, more: KeyboardEventInit = {}, on: EventTarget | null | undefined = list()) => act(() => { on?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more })); });
const click = (el: Element | undefined | null, more: MouseEventInit = {}) => act(() => { el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...more })); });
const ROW = "Arrange pages…";
const arrange = async (name: string) => {
  await click(row(name)); await settle();
  await openMore(root, "file"); if (!menuItem(ROW)) await press(menuItem("More…"));
  await press(menuItem(ROW));
  await vi.waitFor(() => { if (!sheet() || sheet()?.textContent?.includes("Opening")) throw new Error("not open"); });
  await settle();
};
const files = () => [...disk.fake.files.keys()].filter((path) => !path.startsWith(".")).sort();
const widths = async (path: string) => (await PDFDocument.load(disk.fake.files.get(path)?.raw ?? Buffer.alloc(0))).getPages().map((page) => `${page.getWidth()}${page.getRotation().angle ? `@${page.getRotation().angle}` : ""}`);

it("adds nothing while the switch is off, and the sheet goes when it is switched off", async () => {
  await mount(["Lease.pdf"], {});
  await click(row("Lease.pdf")); await settle();
  await openMore(root, "file");
  expect(moreButton(root, "file")).not.toBeNull();
  expect(menuItem(ROW)).toBeNull();
  await closeMore(root);
  const flip = async (settings: Record<string, unknown>) => { sdk.settings = settings; await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(settings); }); await settle(); };
  await flip({ labsPdfPages: true });
  await arrange("Lease.pdf");
  expect(tiles()).toHaveLength(4);
  await flip({});
  expect(sheet()).toBeNull();
});

it("arranges with the keys and saves a new PDF beside the first; Undo moves it to Trash", async () => {
  await mount(["Lease.pdf"]);
  await arrange("Lease.pdf");
  expect(button("Save as a new PDF")?.disabled).toBe(true);
  await key("ArrowRight"); await key("Delete");
  expect(labels()).toEqual(["1", "Out", "2", "3"]);
  await key("End"); await key("ArrowLeft", { altKey: true }); await key("r");
  expect(tiles().map((tile) => tile.getAttribute("aria-label"))).toEqual(["Page 1 of 3, “Part 1”", "Taken out, was 2, “Part 2”", "Page 2 of 3, was 4, turned right, “Part 4”", "Page 3 of 3, “Part 3”"]);
  await press(button("Save as a new PDF")); await settle(60);
  expect(sheet()).toBeNull();
  expect(files()).toEqual(["Lease pages.pdf", "Lease.pdf", "Notes.md"]);
  expect(await widths("Lease pages.pdf")).toEqual(["301", "304@90", "303"]);
  expect(disk.fake.files.get("Lease.pdf")?.raw).toBe(pdfs["Lease.pdf"]);
  expect(sdk.toast).toHaveBeenCalledWith("Saved Lease pages.pdf, 3 pages.", "Undo");
  await key("z", { ctrlKey: true }, window); await settle();
  expect(files()).toEqual(["Lease.pdf", "Notes.md"]);
});

it("keeps every step to take back, and asks before a changed arrangement is left", async () => {
  await mount(["Lease.pdf"]);
  await arrange("Lease.pdf");
  await key("Delete"); await key("ArrowRight"); await key("l");
  await key("z", { ctrlKey: true }); await key("z", { ctrlKey: true });
  expect(labels()).toEqual(["1", "2", "3", "4"]);
  await key("z", { ctrlKey: true, shiftKey: true });
  expect(labels()).toEqual(["Out", "1", "2", "3"]);
  await press(button("Cancel"));
  expect(sheet()?.textContent).toContain("Leave without saving? Lease.pdf stays as it is.");
  await press(button("Keep arranging"));
  expect(labels()).toEqual(["Out", "1", "2", "3"]);
  await press(button("Cancel")); await press(button("Leave without saving")); await settle();
  expect(sheet()).toBeNull();
  expect(files()).toEqual(["Lease.pdf", "Notes.md"]);
});

it("saves chosen pages on their own and stays, with a free name each time", async () => {
  await mount(["Lease.pdf"]);
  disk.fake.files.set("Lease pages 2-3.pdf", { content: "an older one", kind: "file", mtime: 1 });
  await arrange("Lease.pdf");
  await click(tiles()[1]); await click(tiles()[2], { shiftKey: true });
  await press(button("Save chosen pages as…"));
  expect(sheet()?.querySelector<HTMLInputElement>(".pp-foot input")?.value).toBe("Lease pages 2-3 2");
  await press(button("Save 2 pages")); await settle(60);
  expect(sheet()?.textContent).toContain("Saved Lease pages 2-3 2.pdf, 2 pages.");
  expect(await widths("Lease pages 2-3 2.pdf")).toEqual(["302", "303"]);
  expect(disk.fake.files.get("Lease pages 2-3.pdf")?.content).toBe("an older one");
  expect(button("Done")).not.toBeNull();
  await press(button("Undo", sheet()?.querySelector(".pp-notice") ?? null)); await settle();
  expect(files()).toEqual(["Lease pages 2-3.pdf", "Lease.pdf", "Notes.md"]);
});

it("joins picked PDFs, says what is not in it, and brings in more at a place", async () => {
  await mount(["Lease.pdf", "Plan.pdf", "Broken.pdf"], { labsPdfPages: true, labsPick: true });
  await click(row("Lease.pdf"), { ctrlKey: true });
  expect(button("Join into one PDF…", root)).toBeNull();
  for (const name of ["Plan.pdf", "Broken.pdf", "Notes.md"]) await click(row(name), { ctrlKey: true });
  await press(button("Join into one PDF…", root));
  await vi.waitFor(() => { if (!tiles().length) throw new Error("not open"); }); await settle();
  expect(sheet()?.textContent).toContain("Broken.pdf is not in here. The file is damaged, or it is not a PDF. Notes.md is not in here, because only PDFs and pictures can be joined.");
  expect(tiles()[4]?.getAttribute("aria-label")).toBe("Page 5 of 5, Plan.pdf, p. 1, “Part 1”");
  await click(tiles()[0]);
  await press(button("Add pages…"));
  const picker = [...document.body.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1) ?? null;
  await vi.waitFor(() => { if (!picker?.querySelector(".picker-list button")) throw new Error("no rows"); });
  expect([...picker?.querySelectorAll(".picker-list .file-name") ?? []].map((one) => one.textContent)).toEqual(["Broken.pdf", "Lease.pdf", "Plan.pdf"]);
  await press([...picker?.querySelectorAll<HTMLButtonElement>(".picker-list button") ?? []].find((one) => one.title === "Plan.pdf"));
  await press(button("Add pages", picker)); await settle();
  expect(tiles()).toHaveLength(6);
  await press(button("Save as a new PDF")); await settle(60);
  expect(await widths("Lease joined.pdf")).toEqual(["301", "401", "302", "303", "304", "401"]);
});

it("says why a PDF can't be used, and leaves nothing when the disk is full", async () => {
  await mount(["Broken.pdf", "Lease.pdf"]);
  await arrange("Broken.pdf");
  expect(sheet()?.textContent).toContain("The file is damaged, or it is not a PDF.");
  await press(button("Close")); await settle();
  await arrange("Lease.pdf");
  await key("Delete");
  const cap = disk.fake.ctx.cap;
  disk.fake.ctx.cap = (async (capability: string, op: string, args: never) => { if (op === "create") throw new Error("There is no room left on this disk."); return cap(capability, op, args); }) as typeof cap;
  await press(button("Save as a new PDF")); await settle(60);
  expect(sheet()?.textContent).toContain("Nothing was saved. There is no room left on this disk.");
  expect(labels()).toEqual(["Out", "1", "2", "3"]);
  expect([...disk.fake.files.keys()].filter((path) => path.includes("mini-making"))).toEqual([]);
  disk.fake.ctx.cap = cap;
  await press(button("Save as a new PDF")); await settle(60);
  expect(files()).toContain("Lease pages.pdf");
});
