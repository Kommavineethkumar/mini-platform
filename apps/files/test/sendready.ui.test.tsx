// @vitest-environment happy-dom
// Pictures ready to send (Labs), as a person meets it: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { lookAt } from "../src/sendready/says";
import { bytes, DRAWN, exifSeg, FULL, JFIF, jpeg } from "./build-picture";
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
// No canvas here: a drawing is a clean JPEG as heavy as its size and quality say.
const studio = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined, reads: [] as string[] }));
vi.mock("../src/sendready/studio", () => ({
  writesWebp: async () => false,
  draw: async () => ({ w: 4000, h: 3000, clear: false, flat: false, close: () => {}, write: async (w: number, h: number, _kind: string, quality: number) => {
    await studio.gate;
    const [a, b, c, d] = DRAWN as [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
    return bytes([0xff, 0xd8], JFIF, a, b, c, d, new Uint8Array(Math.round(w * h * quality * 0.1)), [0xff, 0xd9]);
  } }),
}));
const sdk = vi.hoisted(() => ({
  saved: new Map<string, unknown>(), toast: vi.fn(), handlers: new Map<string, () => Promise<unknown>>(), kvSet: vi.fn(),
  settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>(),
}));
vi.mock("@mini/sdk", () => ({ mini: {
  cap: (capability: string, op: string, args: unknown) => disk.fake.ctx.cap(capability, op, args),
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
      if (!file?.raw) throw new Error("no file");
      studio.reads.push(path);
      return { data: file.raw.subarray(opts?.offset ?? 0, (opts?.offset ?? 0) + (opts?.length ?? 0)).toString("base64"), size: file.raw.length };
    },
    stat: async (path: string) => {
      const file = disk.fake.files.get(path.replace(/^\$\{workspace\}\//, ""));
      return file ? { exists: true, kind: "file", size: file.raw?.length ?? 0, mtime: file.mtime } : { exists: false, kind: "file", size: 0, mtime: 0 };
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
  calls.gate = undefined; calls.list = 0; studio.gate = undefined; studio.reads = []; sdk.settings = {}; sdk.context = { workspace: "fixture" };
});

async function mount(files: Record<string, Uint8Array>, settings: Record<string, unknown> = { labsSendReady: true }) {
  sdk.settings = settings;
  disk.fake = fakeCtx();
  for (const [path, body] of Object.entries(files)) disk.fake.files.set(path, { raw: Buffer.from(body), content: "", kind: "file", mtime: 100 });
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const flip = async (value: boolean) => {
  sdk.settings = { labsSendReady: value };
  await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await settle();
};

const PHOTO = (() => { const [a, b, c, d] = DRAWN as [Uint8Array, Uint8Array, Uint8Array, Uint8Array]; return bytes([0xff, 0xd8], exifSeg(FULL), a, b, c, d, new Uint8Array(3_000_000), [0xff, 0xd9]); })();
const SMALL = jpeg([JFIF]);
const FILES = { "Bike.jpg": PHOTO, "Chair.jpg": PHOTO, "Logo.jpg": SMALL, "notes.md": bytes("hello") };
const sheet = () => document.body.querySelector<HTMLElement>('[role="dialog"][aria-label$="ready to send"], [role="dialog"]:has(.ready-stage)');
const wait = async (words: string | RegExp) => { await vi.waitFor(async () => { await settle(); expect(sheet()?.textContent).toMatch(words); }, { timeout: 5000 }); };
const openAll = async () => { await openMore(root); await press(menuItem("Get pictures ready to send…")); await wait(/becomes/); };
const rowMenu = async (path: string) => { const el = [...root.querySelectorAll<HTMLElement>("[data-flip-key]")].find((row) => row.dataset.flipKey === path); await act(() => { el?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 10, clientY: 10 })); }); await settle(); };
const main = () => sheet()?.querySelector<HTMLButtonElement>(".df .btn.primary") ?? null;
const paths = () => [...disk.fake.files.keys()].filter((path) => !path.startsWith(".")).sort();
const saysOf = (path: string) => lookAt(disk.fake.files.get(path)?.raw ?? new Uint8Array())?.says;
const choose = (label: string) => press([...(sheet()?.querySelectorAll<HTMLElement>(".mini-radio") ?? [])].find((el) => el.textContent?.includes(label))?.querySelector<HTMLElement>("input"));
const type = async (input: HTMLInputElement | null | undefined, value: string) => { await act(() => { if (input) { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); } }); await settle(); };
const ended = (words: string | RegExp) => vi.waitFor(async () => { await settle(); expect(root.textContent).toMatch(words); }, { timeout: 5000 });

it("adds nothing and reads nothing while the switch is off, and the sheet goes with it", async () => {
  await mount(FILES, { labsPick: true });
  await openMore(root);
  expect(menuItem("Get pictures ready to send…")).toBeNull();
  await closeMore(root);
  await rowMenu("Bike.jpg");
  expect(menuItem("Copy path")).not.toBeNull();
  expect(menuItem("Get ready to send…")).toBeNull();
  await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await settle();
  // Once, to show the picture the menu is on.
  expect(studio.reads.map((path) => path.split("/").at(-1))).toEqual(["Bike.jpg"]);
  await flip(true);
  await openAll();
  expect(sheet()).not.toBeNull();
  await flip(false);
  expect(sheet()).toBeNull();
}, 30_000); // the first one here loads the app too

it("says what they weigh and give away, makes the copies in a folder of their own, and one Undo takes all of it back", async () => {
  await mount({ ...FILES, "Ready to send/Bike.jpg": SMALL });
  const before = paths(), bike = disk.fake.files.get("Bike.jpg")?.raw;
  await openAll();
  await wait(/3 copies/);
  expect(sheet()?.querySelector(".ready-total")?.textContent).toMatch(/^5\.7 MB becomes 308 KB/);
  expect(sheet()?.textContent).toContain("2 of these 3 were taken at the same place");
  expect(sheet()?.textContent).toContain("Ana Costa");
  expect(sheet()?.textContent).not.toMatch(/38[.,]7/);
  expect(sheet()?.textContent).toContain("Small and private already, copied as it is");
  expect(main()?.textContent).toBe("Make 3 copies");
  await press(main());
  await ended(/Made 3 copies in “Ready to send 2”/);
  expect(paths()).toEqual([...before, "Ready to send 2/Bike.jpg", "Ready to send 2/Chair.jpg", "Ready to send 2/Logo.jpg"].sort());
  expect(saysOf("Ready to send 2/Bike.jpg")?.talks).toBe(false);
  expect(disk.fake.files.get("Ready to send 2/Logo.jpg")?.raw?.equals(Buffer.from(SMALL))).toBe(true);
  expect(disk.fake.files.get("Bike.jpg")?.raw).toBe(bike);
  await press(buttonIn(root, "Show them"));
  await settle(); await settle();
  expect(root.querySelectorAll('[role="option"]')).toHaveLength(3);
  expect(buttonIn(root, "Show them")).toBeNull();
  await press(buttonIn(root, "Undo"));
  await ended(/Moved the 3 copies to Trash\. The folder made for them went to Trash\./);
  expect(paths()).toEqual(before);
  // The folder on screen went too, so the one it was in shows again.
  await ended(/notes\.md/);
});

it("gives one picture a copy beside it, with a name that says so and never the name of another file", async () => {
  await mount({ "Bike.jpg": PHOTO, "Bike ready to send.jpg": SMALL });
  await rowMenu("Bike.jpg");
  await press(menuItem("Get ready to send…"));
  await wait(/One copy/);
  expect(sheet()?.textContent).toContain("It says where it was taken");
  expect(sheet()?.querySelector(".ready-list input")).toBeNull();
  await press(main());
  await ended(/Made a copy, “Bike ready to send 2\.jpg”/);
  expect(paths()).toEqual(["Bike ready to send 2.jpg", "Bike ready to send.jpg", "Bike.jpg"]);
});

it("says so when a picture is ready as it is, and offers no copy", async () => {
  await mount({ "Logo.jpg": SMALL });
  await rowMenu("Logo.jpg");
  await press(menuItem("Get ready to send…"));
  await vi.waitFor(async () => { await settle(); expect(sheet()?.textContent).toContain("Ready as it is"); });
  expect(main()).toBeNull();
  expect(buttonIn(sheet(), "Close")).not.toBeNull();
});

it("keeps every copy under the size that was typed, and asks for a size that makes sense", async () => {
  await mount(FILES);
  await openAll();
  await wait(/3 copies/);
  await choose("For a form");
  await wait(/each under 2 MB/);
  await press([...(sheet()?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])].find((el) => el.textContent === "Other"));
  expect(sheet()?.textContent).toContain("Type a size to stay under");
  expect(main()?.disabled).toBe(true);
  const field = () => sheet()?.querySelector<HTMLInputElement>('.ready-limit input[type="number"]');
  await type(field(), "0");
  expect(sheet()?.textContent).toContain("From 0.05 to 100 MB");
  await type(field(), "0.3");
  await wait(/each under 0\.3 MB/);
  await press(main());
  await ended(/Made 3 copies/);
  const size = disk.fake.files.get("Ready to send/Bike.jpg")?.raw?.length ?? 0;
  expect(size).toBeLessThanOrEqual(300_000);
  expect(size).toBeGreaterThan(200_000);
});

it("leaves out what is unticked, and names a file it can't open while the others go on", async () => {
  await mount({ ...FILES, "Broken.jpg": bytes("no picture at all") });
  await openAll();
  await wait(/3 copies · 1 picture without one/);
  expect(sheet()?.textContent).toContain("This is not a picture Files can open.");
  await press(sheet()?.querySelector<HTMLElement>('.ready-list li:has([title="Chair.jpg"]) input'));
  expect(main()?.textContent).toBe("Make 2 copies");
  expect(sheet()?.querySelector(".ready-where")?.textContent).toBe("They go to a new folder, “Ready to send”");
  // One that is left goes beside its original, and the sheet says so.
  await press(sheet()?.querySelector<HTMLElement>('.ready-list li:has([title="Logo.jpg"]) input'));
  expect(sheet()?.querySelector(".ready-where")?.textContent).toBe("Goes beside the original, as “Bike ready to send.jpg”");
  await press(sheet()?.querySelector<HTMLElement>('.ready-list li:has([title="Logo.jpg"]) input'));
  await press(main());
  await ended(/Made 2 copies/);
  expect(paths().filter((path) => path.startsWith("Ready"))).toEqual(["Ready to send/Bike.jpg", "Ready to send/Logo.jpg"]);
});

it("full size, private changes no dot, and the date stays only when asked", async () => {
  await mount(FILES);
  await openAll();
  await choose("Full size, private");
  await press(buttonIn(sheet(), "More options"));
  await press([...(sheet()?.querySelectorAll<HTMLElement>(".ready-more .mini-check") ?? [])].find((el) => el.textContent?.includes("Keep the date"))?.querySelector<HTMLElement>("input"));
  await wait(/All taken out of the copies, except the date/);
  await wait(/3 copies/);
  expect(sheet()?.textContent).toContain("Not one dot changed");
  await press(main());
  await ended(/Made 3 copies/);
  expect(saysOf("Ready to send/Bike.jpg")).toMatchObject({ when: { day: { y: 2026, m: 5, d: 3 } } });
  expect(saysOf("Ready to send/Bike.jpg")?.place).toBeUndefined();
  expect(saysOf("Ready to send/Bike.jpg")?.camera).toBeUndefined();
});

it("compares a picture with its copy, one after another, and goes back to the list", async () => {
  await mount(FILES);
  await openAll();
  await wait(/3 copies/);
  await press(sheet()?.querySelector<HTMLElement>("button.ready-row"));
  await wait(/The original says where it was taken, which phone took it and when/);
  expect(sheet()?.querySelectorAll(".ready-stage img")).toHaveLength(2);
  const line = sheet()?.querySelector<HTMLInputElement>('input[aria-label="Dividing line"]');
  await type(line, "20");
  expect(sheet()?.querySelector<HTMLElement>(".ready-side.was")?.style.clipPath).toContain("80%");
  await press(buttonIn(sheet(), "Next picture"));
  expect(sheet()?.getAttribute("aria-label") ?? sheet()?.textContent).toContain("Chair.jpg");
  await press(buttonIn(sheet(), "Back"));
  expect(main()?.textContent).toBe("Make 3 copies");
});

it("stops after the copy it is at, and keeps what is made", async () => {
  await mount(FILES);
  await openAll();
  await wait(/3 copies/);
  let go = () => {};
  const gate = new Promise<void>((done) => { go = done; }), cap = disk.fake.ctx.cap;
  disk.fake.ctx.cap = (async (capability: string, op: string, args: unknown) => { if (op === "create") await gate; return cap(capability, op, args as never); }) as typeof cap;
  await press(main());
  await settle();
  expect(root.textContent).toContain("Copying 1 of 3");
  await press(buttonIn(root, "Stop"));
  go();
  await ended(/Made 1 copy in “Ready to send”/);
  expect(root.textContent).toContain("Stopped before the rest.");
  expect(paths().filter((path) => path.startsWith("Ready"))).toHaveLength(1);
});
