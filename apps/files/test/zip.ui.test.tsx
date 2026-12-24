// @vitest-environment happy-dom
// Open and make zip files (Labs), as a person meets it: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { closeMore, menuItem, openMore, press } from "./menus";
import { makeZip } from "./zip.read.test";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx>, gate: undefined as Promise<void> | undefined }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      list: async (path = "", includeHidden = false, includeGit = false) => {
        const reply = await worker["files.list.v1"]({ path, includeHidden, includeGit }, ctx());
        reply.entries.sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1));
        return reply;
      },
      search: (query: string, path = "") => worker["files.search.v1"]({ query, path }, ctx()),
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      checkpoints: (path?: string) => worker["files.checkpoint.list.v1"](path ? { path } : {}, ctx()),
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
      trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
      trash: () => worker["files.trash.list.v1"](undefined, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({
  saved: new Map<string, unknown>(), toast: vi.fn(), settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>(), cap: vi.fn(),
}));
vi.mock("@mini/sdk", () => {
  const cap = async (id: string, op: string, args: Record<string, unknown>) => { sdk.cap(op, args); if (op === "create") await disk.gate; return disk.fake.ctx.cap(id, op, args); };
  return { mini: {
    get context() { return sdk.context; }, get settings() { return sdk.settings; }, view: { params: {}, slot: "full-page" },
    on: (event: string, fn: (value: unknown) => void) => { const all = sdk.listeners.get(event) ?? new Set(); sdk.listeners.set(event, all.add(fn)); return () => { all.delete(fn); }; },
    handle: () => () => {}, ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {} }, cap,
    fs: { watch: async () => () => {}, read: (path: string, args: object) => cap("host.fs", "read", { path, ...args }), list: async (path: string) => (await cap("host.fs", "list", { path }) as { entries: unknown[] }).entries },
    kv: { get: async (key: string) => sdk.saved.get(key), set: async (key: string, value: unknown) => { sdk.saved.set(key, value); } },
  } };
});
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => { await act(() => render(null, root)); sdk.saved.clear(); sdk.toast.mockClear(); sdk.cap.mockClear(); disk.gate = undefined; sdk.settings = {}; });
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((done) => setTimeout(done, 1)); }); };
const TRIP = [{ name: "Trip/plan.md", text: "# Lisbon plan\n\n[map](map.png)\n" }, { name: "Trip/Maps/alfama.txt", text: "Start at the river" }, { name: "Trip/.env", text: "SECRET" }, { name: "../evil.txt", text: "x" }];
async function mount(files: Record<string, string>, settings: Record<string, unknown> = { labsZip: true }, zips: Record<string, Parameters<typeof makeZip>[0]> = { "Trip photos.zip": TRIP }) {
  sdk.settings = settings;
  disk.fake = fakeCtx(files);
  for (const [path, inside] of Object.entries(zips)) { disk.fake.files.set(path, { content: "", kind: "file", mtime: 100, raw: Buffer.from(makeZip(inside)) }); disk.fake.unreadable.add(path); }
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"]')).not.toBeNull());
  await settle();
}
const row = (name: string) => [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((r) => r.querySelector(".file-name")?.textContent === name) ?? null;
const inZip = (name: string) => [...root.querySelectorAll<HTMLElement>('.zip-list [role="treeitem"]')].find((r) => r.querySelector(".file-name")?.textContent === name) ?? null;
const button = (text: string, scope: ParentNode = document.body) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const go = async (el: HTMLElement | null | undefined) => { expect(el).toBeTruthy(); await press(el); await settle(); };
const openZip = async (name = "Trip photos.zip") => { await go(row(name)); await vi.waitFor(async () => { await settle(); expect(root.querySelector(".zip-list, .zip-look")).not.toBeNull(); }); };
const key = async (name: string) => { await act(() => { root.querySelector(".zip-list")?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); }); await settle(); };
const result = () => root.querySelector('[data-mini-region="zip/job-result"]')?.textContent ?? "";
const ended = async (words: string) => vi.waitFor(async () => { await settle(); expect(result()).toContain(words); });

it("shows and offers nothing while the switch is off", async () => {
  await mount({ "a.md": "a" }, {});
  await go(row("Trip photos.zip"));
  expect(root.querySelector(".zip")).toBeNull();
  await act(() => openMore(root, "file"));
  expect(menuItem("Make a zip")).toBeNull();
  expect(sdk.cap).not.toHaveBeenCalled();
});

it("shows what is inside, says what stays and why, and looks at a file without taking it out", async () => {
  await mount({ "a.md": "a" });
  await openZip();
  expect(root.querySelector(".zip-sum")?.textContent).toContain("4 files, ");
  expect(root.querySelector(".zip-sum")?.textContent).toContain("Into a new folder “Trip photos”");
  expect(root.querySelector(".zip-note")?.textContent).toBe("2 files can't be taken out: 1 is a kind Files keeps closed, 1 has an unsafe name.");
  expect(inZip("plan.md")).toBeNull();
  await go(inZip("Trip"));
  expect(inZip(".env")?.textContent).toContain("Files keeps this one closed");
  await go(inZip("plan.md"));
  expect(root.querySelector(".zip-look h1")?.textContent).toBe("Lisbon plan");
  expect(root.querySelector(".zip-look .pv-link")).toBeNull();
  await go(button("Back to Trip photos.zip"));
  expect(document.activeElement).toBe(root.querySelector(".zip-list"));
  expect(root.querySelector(".at-cursor .file-name")?.textContent).toBe("plan.md");
  await go(inZip(".env"));
  expect(root.querySelector(".zip-look")?.textContent).toContain("Files never opens or writes keys");
  expect([...disk.fake.files.keys()]).toHaveLength(2);
});

it("takes out all of it into a new folder, offers to open it, and one Undo moves it to Trash", async () => {
  await mount({ "Trip photos/mine.txt": "mine", "a.md": "a" });
  await openZip();
  await go(button("Take out all"));
  await ended("Took out 2 files into “Trip photos 2”. 2 files stay in the zip.");
  expect(disk.fake.files.get("Trip photos 2/Trip/Maps/alfama.txt")?.content).toBe("Start at the river");
  expect(row("Trip photos 2")).not.toBeNull();
  expect(root.querySelector(".zip-sum")?.textContent).toContain("“Trip photos 3”");
  await go(button("Undo"));
  await ended("Moved “Trip photos 2” to Trash.");
  expect(row("Trip photos 2")).toBeNull();
  expect(disk.fake.files.get("Trip photos/mine.txt")?.content).toBe("mine");
});

it("ticks with the keyboard and takes out only that", async () => {
  await mount({ "a.md": "a" });
  await openZip();
  await act(() => { root.querySelector<HTMLElement>(".zip-list")?.focus(); });
  await key("ArrowRight"); await key("ArrowDown"); await key(" ");
  expect(inZip("Maps")?.getAttribute("aria-checked")).toBe("true");
  expect(inZip("Trip")?.getAttribute("aria-checked")).toBe("mixed");
  expect(root.querySelector(".zip-sum")?.textContent).toContain("Into the workspace folder, beside the zip");
  await go(button("Take out"));
  await ended("Took out “Maps”.");
  expect(disk.fake.files.get("Maps/alfama.txt")?.content).toBe("Start at the river");
  await key("Escape");
  expect(root.querySelector('[aria-checked="true"]')).toBeNull();
});

it("says plainly that a file is no zip", async () => {
  await mount({ "broken.zip": "not a zip at all, only words" }, { labsZip: true }, {});
  await go(row("broken.zip"));
  await vi.waitFor(async () => { await settle(); expect(root.querySelector(".preview-content")?.textContent).toContain("This zip can't be opened"); });
  expect(root.querySelector(".preview-content")?.textContent).toContain("This is not a zip file, or its end is missing.");
});

it("makes a zip of a file at once, and of a folder after showing what goes in", async () => {
  await mount({ "Studio/plan.md": "# Plan", "Studio/.DS_Store": "x", "Studio/.env": "S", "notes.md": "words" }, { labsZip: true }, {});
  await go(row("notes.md"));
  await act(() => openMore(root, "file"));
  if (!menuItem("Make a zip")) await press(menuItem("More…"));
  await go(menuItem("Make a zip"));
  await ended("Made “notes.zip”: 1 file");
  expect(row("notes.zip")).not.toBeNull();
  await go(row("Studio"));
  await closeMore(root);
  await act(() => openMore(root));
  await press(menuItem("More…"));
  await go(menuItem("Make a zip…"));
  const dialog = () => document.body.querySelector('[aria-modal="true"]')?.textContent ?? "";
  await vi.waitFor(async () => { await settle(); expect(dialog()).toContain("1 file, 6 B before packing"); });
  expect(dialog()).toContain("Left out: 1 system file and 1 protected item.");
  expect(dialog()).toContain("Up to 10,000 files and 2 GB fit in one zip here.");
  expect(disk.fake.files.has("Studio.zip")).toBe(false);
  await go(button("Make zip"));
  await ended("Made “Studio.zip”: 1 file");
  await go(button("Show it"));
  await vi.waitFor(async () => { await settle(); expect(row("Studio.zip")).not.toBeNull(); });
  expect([...disk.fake.files.keys()].some((k) => k.includes(".mini-part-"))).toBe(false);
});

it("stops a zip in the middle and leaves nothing behind", async () => {
  await mount({ "Studio/a.md": "a", "Studio/b.md": "b" }, { labsZip: true, labsPick: true }, {});
  let open = () => {};
  disk.gate = new Promise<void>((done) => { open = done; });
  await act(() => { row("Studio")?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
  await go(button("Make a zip…"));
  await vi.waitFor(async () => { await settle(); expect(document.body.querySelector('[aria-modal="true"]')?.textContent ?? "").toContain("2 files"); });
  await go(button("Make zip"));
  await vi.waitFor(async () => { await settle(); expect(root.querySelector('[data-mini-region="zip/job"]')).not.toBeNull(); });
  await go(button("Stop"));
  open();
  await vi.waitFor(async () => { await settle(); expect(root.querySelector('[data-mini-region="zip/job"]')).toBeNull(); });
  expect(result()).toContain("Stopped. No zip was made.");
  expect(disk.fake.files.has("Studio.zip")).toBe(false);
  expect([...disk.fake.files.keys()].some((k) => k.includes(".mini-part-"))).toBe(false);
});

it("clears a hidden file that a closed window left behind, and nothing else", async () => {
  sdk.saved.set("files:zip-parts", [{ path: ".mini-part-old", at: 5 }, { path: "notes.md", at: 5 }, { path: ".mini-part-new", at: Date.now() }]);
  await mount({ "notes.md": "words", ".mini-part-old": "half", ".mini-part-new": "going" }, { labsZip: true }, {});
  await vi.waitFor(async () => { await settle(); expect(disk.fake.files.has(".mini-part-old")).toBe(false); });
  expect([...disk.fake.files.keys()].sort()).toEqual([".mini-part-new", "notes.md"]);
});
