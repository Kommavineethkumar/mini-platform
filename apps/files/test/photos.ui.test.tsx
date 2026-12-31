// @vitest-environment happy-dom
// Go through photos (Labs), as a person meets it: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { closeMore, menuItem, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx>, gate: undefined as Promise<void> | undefined }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      list: async (path = "", includeHidden = false) => {
        const reply = await worker["files.list.v1"]({ path, includeHidden }, ctx()), lower = (name: string) => name.toLowerCase();
        reply.entries.sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || (lower(a.name) < lower(b.name) ? -1 : 1));
        return reply;
      },
      search: (query: string, path = "") => worker["files.search.v1"]({ query, path }, ctx()),
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      checkpoints: (path?: string) => worker["files.checkpoint.list.v1"](path ? { path } : {}, ctx()),
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
      trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
      trashIf: (path: string, as: object) => worker["files.trash.v1"]({ path, ...as }, ctx()),
      restoreTrash: (id: string) => worker["files.trash.restore.v1"]({ id }, ctx()),
      copy: (path: string, to?: string) => worker["files.copy.v1"](to === undefined ? { path } : { path, to }, ctx()),
      move: (path: string, to: string) => worker["files.move.v1"]({ path, to }, ctx()),
      rename: (path: string, name: string) => worker["files.rename.v1"]({ path, name }, ctx()),
    },
  };
});
// No canvas here: a photo's text says what it shows. Two of one scene, seconds apart, are one moment; "soft" is blurred.
const work = vi.hoisted(() => ({ read: 0, disposed: 0 }));
vi.mock("../src/photos/pictures", async () => {
  const { printOf } = await import("../src/copies/alike");
  const holds = (path: string) => disk.fake.files.get(path)?.content ?? "";
  const shown = (path: string) => ({ url: `data:image/x,${path}`, blob: new Blob(), w: 400, h: 300 });
  return {
    readPart: async (path: string) => { work.read++; await disk.gate; return new TextEncoder().encode(holds(path)); },
    makePictures: () => ({
      quick: () => undefined, ready: () => undefined, busy: () => false, held: () => ({ small: 0, whole: 0, quick: 0, made: 0 }), dispose: () => { work.disposed++; }, hold: () => () => {},
      small: (photo: { path: string }, _: number, done: (shown: unknown) => void) => { done(shown(photo.path)); return () => {}; },
      whole: async (photo: { path: string }) => shown(photo.path), version: async (photo: { path: string }) => shown(photo.path),
      measured: async (photo: { path: string }) => ({ crisp: holds(photo.path).includes("soft") ? 10 : 40, dark: false, bright: false }),
      print: async (photo: { path: string }) => {
        const seed = [...holds(photo.path).replace(/ .*/, "")].reduce((n, c) => n * 31 + c.charCodeAt(0), 7) >>> 0, rgba = new Float32Array(64 * 64 * 4);
        for (let i = 0; i < 64 * 64; i++) rgba.fill(((Math.floor(i / 512) * 8 + Math.floor((i % 64) / 8)) * (seed % 97 + 3)) % 256, i * 4, i * 4 + 4);
        return printOf(rgba, 400, 300);
      },
    }),
  };
});
const sdk = vi.hoisted(() => ({ saved: new Map<string, unknown>(), toast: vi.fn(), settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>() }));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; }, get settings() { return sdk.settings; },
  view: { params: {}, slot: "full-page" },
  on: (event: string, fn: (value: unknown) => void) => { const all = sdk.listeners.get(event) ?? new Set(); sdk.listeners.set(event, all.add(fn)); return () => { all.delete(fn); }; },
  handle: () => () => {},
  fs: {
    watch: async () => () => {},
    stat: async (path: string) => { const file = disk.fake.files.get(path.replace(/^\$\{workspace\}\//, "")); return file ? { exists: true, kind: "file", size: file.content.length, mtime: file.mtime } : { exists: false, kind: "file", size: 0, mtime: 0 }; },
  },
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: sdk.toast }, intents: { send: vi.fn() },
  cap: (capability: string, op: string, args: unknown) => disk.fake.ctx.cap(capability, op, args),
  kv: { get: async (key: string) => sdk.saved.get(key), set: async (key: string, value: unknown) => { sdk.saved.set(key, structuredClone(value)); }, delete: async (key: string) => { sdk.saved.delete(key); } },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 600 });
});

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => { await act(() => render(null, root)); sdk.saved.clear(); sdk.toast.mockClear(); sdk.settings = {}; disk.gate = undefined; work.read = 0; sdk.context = { workspace: `fixture ${Math.random()}` }; });

const settle = async (ms = 0) => { for (let i = 0; i < 16; i++) await act(async () => { await new Promise((done) => setTimeout(done, ms)); }); };
/** Four single photos over two days, one moment of three, and a video. */
const TRIP: Record<string, string> = {
  "PXL_20260501_101208.jpg": "tram", "PXL_20260501_113000.jpg": "tiles", "PXL_20260502_101530.jpg": "friends", "PXL_20260502_101531.jpg": "friends soft", "PXL_20260502_101532.jpg": "friends", "PXL_20260502_120000.jpg": "plate", "PXL_20260502_180000.mp4": "film",
};
async function mount(files: Record<string, string> = TRIP, settings: Record<string, unknown> = { labsPhotos: true }) {
  sdk.settings = settings;
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const ROW = "Look through photos";
const view = () => root.querySelector<HTMLElement>('.photos[role="dialog"]');
// Its code is fetched when it is first opened.
const open = async () => { await openMore(root); await press(menuItem(ROW)); await vi.waitFor(() => expect(view()).not.toBeNull()); await settle(); };
const tiles = () => [...(view()?.querySelectorAll<HTMLButtonElement>(".ph-tile") ?? [])].map((tile) => tile.getAttribute("aria-label"));
const button = (text: string) => [...(view()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(text)) ?? null;
const key = async (name: string, over: KeyboardEventInit = {}) => { await act(() => { const at = document.activeElement; (at && view()?.contains(at) ? at : view())?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...over })); }); await settle(); };
const when = () => view()?.querySelector(".ph-when")?.textContent;
const files = () => [...disk.fake.files.keys()].filter((path) => !path.startsWith(".")).sort();

it("adds nothing and reads nothing while the switch is off, and all of it goes when it is switched off", async () => {
  await mount(TRIP, {});
  await openMore(root);
  expect(menuItem(ROW)).toBeNull();
  await closeMore(root);
  expect(work.read).toBe(0);
  sdk.settings = { labsPhotos: true };
  await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await settle(); await open();
  expect(view()).not.toBeNull();
  sdk.settings = {};
  await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await settle();
  expect(view()).toBeNull();
});

it("offers itself with one line from twelve photos on, and only in a folder of photos", async () => {
  await mount();
  expect(root.textContent).not.toContain("photos here.");
  await act(() => render(null, root));
  await mount(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`IMG_${i}.jpg`, `scene${i}`])));
  expect(root.textContent).toContain("12 photos here.");
  await act(() => render(null, root));
  await mount({ "logo.png": "logo", "a.ts": "", "b.ts": "", "c.ts": "" });
  await openMore(root);
  expect(menuItem(ROW)).toBeNull();
});

it("shows days, puts shots of one moment together, and moves with the arrows", async () => {
  await mount(); await open();
  expect([...(view()?.querySelectorAll("h2.ph-day") ?? [])].map((day) => day.textContent)).toEqual(["Friday 1 May2 photos", "Saturday 2 May5 photos"]);
  expect(tiles()).toEqual(["Photo, 10:12, PXL_20260501_101208.jpg", "Photo, 11:30, PXL_20260501_113000.jpg", "3 photos of the same moment, 10:15, PXL_20260502_101530.jpg", "Photo, 12:00, PXL_20260502_120000.jpg", "Video, 18:00, PXL_20260502_180000.mp4"]);
  // One stop for Tab; the arrows go on from there.
  expect(view()?.querySelectorAll('.ph-tile[tabindex="0"]')).toHaveLength(1);
  expect((document.activeElement as HTMLElement).title).toBe("PXL_20260501_101208.jpg");
  await key("ArrowRight"); await key("ArrowDown");
  expect((document.activeElement as HTMLElement).title).toBe("PXL_20260502_120000.jpg");
  // Look closely, go on, and come back to where you were.
  await press(document.activeElement as HTMLElement); await settle();
  expect(when()).toBe("Saturday 2 May, 12:00");
  expect(button("Keep")).toBeNull();
  await key("ArrowLeft");
  expect(when()).toContain("3 of the same moment");
  await key("ArrowLeft");
  expect(when()).toBe("Friday 1 May, 11:30");
  await key(" ");
  expect(button("Whole photo")).not.toBeNull();
  await key("Escape");
  expect(button("Real size")).not.toBeNull();
  await key("Escape");
  expect((document.activeElement as HTMLElement).title).toBe("PXL_20260501_113000.jpg");
  await key("Escape");
  expect(view()).toBeNull();
  expect(files()).toHaveLength(7);
});

it("moves around a photo looked at closely with Shift and an arrow, as dragging does", async () => {
  await mount(); await open();
  const size = (w: number, h: number) => { Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => w }); Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => h }); };
  const place = () => view()?.querySelector<HTMLElement>(".ph-whole")?.style.transform, first = "Friday 1 May, 10:12";
  try {
    // A photo of 400 by 300, drawn at twice that in a box of 400 by 300.
    size(400, 300);
    await press(document.activeElement as HTMLElement); await settle();
    await key(" ");
    expect(place()).toBe("translate(-200px, -150px)");
    await key("ArrowRight", { shiftKey: true });
    expect(place()).toBe("translate(-300px, -150px)");
    await key("ArrowUp", { shiftKey: true });
    expect(place()).toBe("translate(-300px, -75px)");
    // It stops at the edge, and one press back moves at once.
    for (let i = 0; i < 4; i++) await key("ArrowRight", { shiftKey: true });
    expect(place()).toBe("translate(-400px, -75px)");
    await key("ArrowLeft", { shiftKey: true });
    expect(place()).toBe("translate(-300px, -75px)");
    expect(when()).toBe(first);
    // Without Shift the arrows go on to the next photo, as before.
    await key("ArrowRight");
    expect(when()).not.toBe(first);
  } finally { size(1000, 600); }
});

it("one key each: keep, leave, not sure, undo; the end sums it up and nothing has moved before the last press", async () => {
  await mount(); await open();
  await press(button("Choose the good ones")); await settle();
  await key("k");
  expect(when()).toBe("Friday 1 May, 11:30");
  await key("l");
  expect(when()).toContain("3 of the same moment");
  // A hint for the one that is blurred, none for two that are alike.
  await vi.waitFor(() => expect(view()?.textContent).toContain("Looks blurred"));
  expect(view()?.textContent).not.toContain("Sharpest");
  await key("3");
  expect(button("Keep 1, leave 2")).not.toBeNull();
  await key("k");
  expect(view()?.querySelector('[role="status"]')?.textContent).toBe("Kept 1 of 3. 2 to go.");
  await key("z");
  expect(when()).toContain("3 of the same moment");
  await key("3"); await key("k");
  await key("n");
  await key("l");
  expect(view()?.textContent).toContain("You have been through all 7 photos");
  expect([button("2 kept"), button("4 left out"), button("1 not sure")].every(Boolean)).toBe(true);
  expect(files()).toHaveLength(7);
  const into = view()?.querySelector<HTMLInputElement>(".ph-into input"), call = (name: string) => act(() => { if (into) { into.value = name; into.dispatchEvent(new Event("input", { bubbles: true })); } });
  expect(into?.value).toBe("Kept photos");
  await call("");
  expect(document.getElementById(into?.getAttribute("aria-describedby") ?? "")?.className).toBe("ph-wrong");
  await call("Kept photos");
  await press(button("Copy 2 photos")); await settle();
  expect(view()).toBeNull();
  expect(files().filter((path) => path.startsWith("Kept photos/"))).toEqual(["Kept photos/PXL_20260501_101208.jpg", "Kept photos/PXL_20260502_101532.jpg"]);
  expect(root.textContent).toContain("Copied 2 photos to “Kept photos”.");
  await press([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Undo")); await settle();
  expect(files()).toEqual(Object.keys(TRIP).sort());
});

it("moves what was left out to Trash, and one Undo brings it back with its choices", async () => {
  await mount(); await open();
  await press(button("Choose the good ones")); await settle();
  await key("l"); await key("l"); await key("l");
  await key("Escape");
  await press(button("More")); await press(menuItem("Finish with what I chose")); await settle();
  expect(view()?.textContent).toContain("You have looked at 5 of 7 photos");
  expect(view()?.textContent).toContain("The 2 photos you have not looked at stay where they are.");
  await press(button("Move 5 photos to Trash")); await settle();
  expect(files()).toEqual(["PXL_20260502_120000.jpg", "PXL_20260502_180000.mp4"]);
  await press([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Undo")); await settle();
  expect(files()).toHaveLength(7);
  await open();
  expect(button("Go on, 2 to go")).not.toBeNull();
});

it("goes on another day where it stopped, and asks again about a photo that changed", async () => {
  await mount(); await open();
  await press(button("Choose the good ones")); await settle();
  await key("k"); await key("n");
  await key("Escape"); await key("Escape"); await settle(40);
  await act(() => render(null, root));
  const file = disk.fake.files.get("PXL_20260501_101208.jpg");
  if (file) file.mtime = 900;
  sdk.settings = { labsPhotos: true };
  await act(() => render(<App />, root)); await settle(); await open();
  expect(view()?.textContent).toContain("1 photo has changed since you chose.");
  await press(button("Go on, 6 to go")); await settle();
  expect(when()).toBe("Friday 1 May, 10:12");
  await key("k");
  // The one said "not sure" of is passed over.
  expect(when()).toContain("3 of the same moment");
});

it("shows only the kept ones, looks at the unsure ones a second time, and starts again with a way back", async () => {
  await mount(); await open();
  await press(button("Choose the good ones")); await settle();
  await key("k"); await key("n"); await key("n"); await key("k"); await key("k");
  await press(button("4 not sure")); await settle();
  expect(when()).toContain("11:30");
  expect(view()?.textContent).toContain("4 to go");
  await key("l"); await key("k");
  expect(view()?.textContent).toContain("6 kept");
  await press(button("6 kept")); await settle();
  expect(tiles()).toHaveLength(4);
  await press(button("More")); await press(menuItem("Start choosing again")); await settle();
  expect(button("Choose the good ones")).not.toBeNull();
  expect(tiles()).toHaveLength(5);
  await key("z");
  expect(button("See what you chose")).not.toBeNull();
});

it("shots put together by mistake are shown one by one, and stay so", async () => {
  await mount(); await open();
  await press(view()?.querySelector<HTMLElement>('[aria-label^="3 photos"]')); await settle();
  await press(button("Show one by one")); await settle();
  expect(when()).toBe("Saturday 2 May, 10:15");
  await key("k");
  expect(when()).toBe("Saturday 2 May, 10:15");
  await key("Escape");
  expect(tiles()).toHaveLength(7);
});

it("says how far the reading is, and lets go of everything when it closes", async () => {
  let go = () => {};
  disk.gate = new Promise((done) => { go = done; });
  await mount(); await open(); await settle(20);
  expect(view()?.textContent).toContain("Looking at when 7 photos were taken…");
  await act(async () => { go(); }); await settle();
  expect(tiles()).toHaveLength(5);
  const before = work.disposed;
  await key("Escape");
  // What was held in memory is let go with the view.
  expect(work.disposed).toBe(before + 1);
});

it("says which photo the arrows went to, and what a number key picked", async () => {
  await mount(); await open();
  await press(button("Choose the good ones")); await settle();
  const said = view()?.querySelector('[role="status"]');
  await key("ArrowRight");
  expect(said?.textContent).toBe("Photo, 2 of 5. 7 to go.");
  await key("ArrowRight");
  expect(said?.textContent).toBe("3 photos of the same moment, 3 of 5. 7 to go.");
  await key("2");
  expect(said?.textContent).toBe("Photo 2 picked. 7 to go.");
  await key("2");
  expect(said?.textContent).toBe("Photo 2 not picked. 7 to go.");
});
