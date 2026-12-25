// @vitest-environment happy-dom
// Photos of papers to a PDF (Labs), as a person meets it: the view runs against the real worker on a fake disk.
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
// No canvas here: a photo says by its own text what it holds, "paper", "paper with edges", "beach" or "broken". Everything after the pixels is real.
const drawn = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined, made: [] as { name: string; setup: unknown }[] }));
vi.mock("../src/papers/draw", () => {
  class Stopped extends Error {}
  const quad = [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }], small = { rgba: new Uint8ClampedArray(12 * 16 * 4), w: 12, h: 16 };
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x09, 0x23, 0x06, 0x76, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0xff, 0xda, 0, 2, 7, 0xff, 0xd9]);
  const holds = (path: string) => { const text = disk.fake.files.get(path)?.content ?? "broken"; if (text === "broken") throw new Error("The file may be damaged, or in a format Mini can't draw."); return text; };
  return {
    Stopped,
    lookAt: async (path: string) => { const text = holds(path); return { small, photo: `data:photo,${path}`, paper: text.startsWith("paper"), ...(text.includes("edges") ? { quad } : {}) }; },
    lookCloser: async () => ({ small, photo: "data:close" }),
    pagePicture: (_: unknown, setup: { turn: number; look: string }) => ({ url: `data:page,${setup.look},${setup.turn}`, w: 12, h: 16 }),
    finishedPage: async (path: string, name: string, _size: number, setup: unknown, _most: number, go: () => boolean) => { holds(path); await drawn.gate; if (!go()) throw new Stopped(); drawn.made.push({ name, setup }); return { jpeg, w: 1654, h: 2339 }; },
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
afterEach(async () => {
  await act(() => render(null, root));
  sdk.saved.clear(); sdk.toast.mockClear(); sdk.kvSet.mockClear(); sdk.intents.mockClear();
  drawn.gate = undefined; drawn.made = []; sdk.settings = {}; sdk.context = { workspace: "fixture" };
});

async function mount(files: Record<string, string>, settings: Record<string, unknown> = { labsPapers: true }) {
  sdk.settings = settings;
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const flip = async (settings: Record<string, unknown>) => { sdk.settings = settings; await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); }); await settle(); };
const sheet = () => document.body.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
const button = (text: string) => [...(sheet()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === text) ?? null;
const main = () => sheet()?.querySelector<HTMLButtonElement>(".df .btn.primary") ?? null;
const cards = () => [...(sheet()?.querySelectorAll<HTMLButtonElement>(".papers-page") ?? [])];
const pages = () => cards().map((card) => card.title);
const looks = () => cards().map((card) => card.querySelector("img")?.getAttribute("src"));
const key = (el: HTMLElement | undefined, name: string, shiftKey = false) => act(() => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: name, shiftKey, bubbles: true, cancelable: true })); });
const nameField = () => sheet()?.querySelector<HTMLInputElement>(".papers-foot input");
const type = async (text: string) => { await act(() => { const field = nameField(); if (field) { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); } }); };
const row = (name: string) => [...root.querySelectorAll<HTMLElement>("[data-flip-key]")].find((el) => el.dataset.flipKey === name);
const ROW = "Make a PDF from photos…";
const open = async () => { await openMore(root); await press(menuItem(ROW)); await settle(); };
const files = () => [...disk.fake.files.keys()].filter((path) => !path.startsWith(".")).sort();
const PHOTOS = { "lease page 1.jpg": "paper with edges", "lease page 2.jpg": "paper with edges", "lease page 3.jpg": "paper", "Plan.md": "# Plan" };

it("adds nothing while the switch is off, and all of it goes when it is switched off", async () => {
  await mount(PHOTOS, {});
  await openMore(root);
  expect(menuItem(ROW)).toBeNull();
  await closeMore(root);
  await flip({ labsPapers: true });
  await open();
  expect(pages()).toHaveLength(3);
  await flip({});
  expect(sheet()).toBeNull();
});

it("is offered by a folder only while it holds photos likely to be of papers", async () => {
  await mount({ "logo.png": "beach", "Plan.md": "# Plan" });
  await openMore(root);
  expect(menuItem(ROW)).toBeNull();
});

it("makes one PDF beside the photos, never over a file, with one Undo", async () => {
  await mount({ ...PHOTOS, "lease.pdf": "an older one" });
  await open();
  expect(pages()).toEqual(["lease page 1.jpg", "lease page 2.jpg", "lease page 3.jpg"]);
  expect(main()?.textContent).toBe("Make PDF, 3 pages");
  expect(nameField()?.value).toBe("lease 2");
  // One whose edges were not found says so.
  expect(cards().map((card) => card.parentElement?.querySelector(".papers-note")?.textContent)).toEqual(["", "", "Whole photo"]);
  // The name is taken in the meantime.
  await type("lease");
  await press(main()); await settle();
  expect(sheet()?.textContent).toContain("Your PDF is ready");
  expect(files()).toEqual(["Plan.md", "lease 2.pdf", "lease page 1.jpg", "lease page 2.jpg", "lease page 3.jpg", "lease.pdf"]);
  expect(disk.fake.files.get("lease.pdf")?.content).toBe("an older one");
  const pdf = disk.fake.files.get("lease 2.pdf")?.raw?.toString("latin1") ?? "";
  expect(pdf.startsWith("%PDF-1.4")).toBe(true);
  expect(pdf).toContain("/Count 3");
  expect(sdk.toast).not.toHaveBeenCalled();
  await press(button("Undo")); await settle();
  expect(sheet()).toBeNull();
  expect(files()).toEqual(["Plan.md", "lease page 1.jpg", "lease page 2.jpg", "lease page 3.jpg", "lease.pdf"]);
  expect(sdk.toast).toHaveBeenCalledWith("Moved lease 2.pdf to Trash");
});

it("goes on to Reader", async () => {
  await mount(PHOTOS);
  await open();
  await press(main()); await settle();
  await press(button("Open in Reader")); await settle();
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the host fills this in, not the page.
  expect(sdk.intents).toHaveBeenCalledWith({ intent: "open.file", data: { path: "${workspace}/lease.pdf", mime: "application/pdf" } });
});

it("puts pages in order with the keys, turns one, leaves one out and takes it back", async () => {
  await mount(PHOTOS);
  await open();
  await act(() => cards()[0]?.focus());
  await key(cards()[0], "ArrowRight", true); await settle();
  expect(pages()).toEqual(["lease page 2.jpg", "lease page 1.jpg", "lease page 3.jpg"]);
  expect((document.activeElement as HTMLElement).title).toBe("lease page 1.jpg");
  expect(sheet()?.querySelector('[role="status"]')?.textContent).toBe("Now page 2 of 3");
  await press(button("Turn page 1")); await settle();
  expect(looks()[0]).toBe("data:page,clean,90");
  await key(cards()[1], "Delete"); await settle();
  expect(pages()).toEqual(["lease page 2.jpg", "lease page 3.jpg"]);
  expect((document.activeElement as HTMLElement).title).toBe("lease page 3.jpg");
  expect(main()?.textContent).toBe("Make PDF, 2 pages");
  await press(button("Add lease page 1.jpg")); await settle();
  expect(pages()).toEqual(["lease page 1.jpg", "lease page 2.jpg", "lease page 3.jpg"]);
  await press(main()); await settle();
  expect(drawn.made.map((page) => [page.name, (page.setup as { turn: number }).turn])).toEqual([["lease page 1.jpg", 0], ["lease page 2.jpg", 90], ["lease page 3.jpg", 0]]);
});

it("one look for all pages, or another for one", async () => {
  await mount(PHOTOS);
  await open();
  expect(looks()).toEqual(Array(3).fill("data:page,clean,0"));
  await press(button("Colour")); await settle();
  expect(looks()).toEqual(Array(3).fill("data:page,colour,0"));
  await press(cards()[1]); await settle();
  await press(button("Photo")); await press(button("Done")); await settle();
  expect(looks()).toEqual(["data:page,colour,0", "data:page,photo,0", "data:page,colour,0"]);
  await press(button("Show the photos"));
  expect(looks()[0]).toBe("data:photo,lease page 1.jpg");
});

it("moves a corner with the arrow keys, never past the others, and goes back to the ones found", async () => {
  await mount(PHOTOS);
  await open();
  await press(cards()[0]); await settle();
  const corner = () => sheet()?.querySelector<HTMLElement>('[aria-label^="Top left corner"]') ?? undefined;
  expect(corner()?.style.left).toBe("10%");
  expect(button("Back to the corners Mini found")).toBeNull();
  await key(corner(), "ArrowRight", true); await settle();
  expect(Number.parseFloat(corner()?.style.left ?? "")).toBeCloseTo(12, 6);
  for (let i = 0; i < 60; i++) await key(corner(), "ArrowRight", true);
  expect(Number.parseFloat(corner()?.style.left ?? "")).toBeLessThan(90);
  await press(button("Back to the corners Mini found")); await settle();
  expect(corner()?.style.left).toBe("10%");
  await press(button("Use the whole photo")); await settle();
  expect(corner()?.style.left).toBe("0%");
  // Escape goes back to the pages, not out of the sheet.
  await key(corner(), "Escape"); await settle();
  expect(pages()).toHaveLength(3);
});

it("from a folder, photos of something else are left out but near", async () => {
  await mount({ "IMG_1.jpg": "paper", "IMG_2.jpg": "beach", "IMG_3.jpg": "paper with edges" });
  await open();
  expect(pages()).toEqual(["IMG_1.jpg", "IMG_3.jpg"]);
  await press(button("Add IMG_2.jpg")); await settle();
  expect(pages()).toEqual(["IMG_1.jpg", "IMG_2.jpg", "IMG_3.jpg"]);
  expect(looks()[1]).toBe("data:page,photo,0");
});

it("a photo that cannot be opened says why and the rest are made", async () => {
  await mount({ ...PHOTOS, "lease page 2.jpg": "broken" });
  await open();
  expect(sheet()?.textContent).toContain("The file may be damaged");
  expect(main()?.textContent).toBe("Make PDF, 2 pages");
  await press(main()); await settle();
  expect(drawn.made.map((page) => page.name)).toEqual(["lease page 1.jpg", "lease page 3.jpg"]);
});

it("Stop makes nothing, and it can be tried again", async () => {
  await mount(PHOTOS);
  await open();
  let go = () => {};
  drawn.gate = new Promise((done) => { go = done; });
  await press(main());
  expect(sheet()?.textContent).toContain("Making page 1 of 3…");
  await press(button("Stop"));
  go(); await settle();
  expect(files().some((path) => path.endsWith(".pdf"))).toBe(false);
  expect(sheet()?.querySelector('[role="status"]')?.textContent).toBe("Stopped. No PDF was made.");
  expect(main()?.textContent).toBe("Make PDF, 3 pages");
});

it("a photo that is gone when the page is made is named, and nothing is written", async () => {
  await mount(PHOTOS);
  await open();
  disk.fake.files.delete("lease page 2.jpg");
  await press(main()); await settle();
  expect(sheet()?.querySelector('[aria-live="assertive"]')?.textContent).toContain("Page 2, lease page 2.jpg");
  expect(files().some((path) => path.endsWith(".pdf"))).toBe(false);
});

it("will not make a file with a name no disk takes", async () => {
  await mount(PHOTOS);
  await open();
  await type("a/b");
  expect(main()?.disabled).toBe(true);
  expect(sheet()?.querySelector(".papers-foot [role='alert']")?.textContent).toContain("cannot contain");
});

it("opens from one photo's menu, with the ones beside it to add", async () => {
  await mount(PHOTOS);
  await act(() => { row("lease page 2.jpg")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })); });
  await press(menuItem(ROW)); await settle();
  expect(pages()).toEqual(["lease page 2.jpg"]);
  expect(button("Add lease page 3.jpg")).not.toBeNull();
  await press(button("Add lease page 1.jpg")); await settle();
  expect(pages()).toEqual(["lease page 1.jpg", "lease page 2.jpg"]);
});

it("from picked items takes the photos and says what stays behind", async () => {
  await mount({ ...PHOTOS, "Old lease.pdf": "%PDF" }, { labsPapers: true, labsPick: true });
  for (const name of ["lease page 1.jpg", "lease page 2.jpg", "Old lease.pdf"]) await act(() => { row(name)?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true })); });
  await settle();
  await press([...root.querySelectorAll<HTMLButtonElement>(".pick-acts button")].find((b) => b.textContent === "Make a PDF…")); await settle();
  expect(pages()).toEqual(["lease page 1.jpg", "lease page 2.jpg"]);
  expect(sheet()?.textContent).toContain("Old lease.pdf is not in it. Only photos can go in here; pages of a PDF can't be added.");
});

it("Done on one page goes back to that page's card, and the end of the looking is said", async () => {
  await mount(PHOTOS);
  await open();
  expect(sheet()?.querySelector('[role="status"]')?.textContent).toBe("3 pages ready");
  await act(() => cards()[1]?.focus());
  await press(cards()[1]); await settle();
  await press(button("Done")); await settle();
  expect((document.activeElement as HTMLElement).title).toBe("lease page 2.jpg");
});
