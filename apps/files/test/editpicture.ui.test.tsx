// @vitest-environment happy-dom
// Crop and resize a picture (Labs), as a person meets it: Files runs against the real worker on a fake disk. Only the drawing
// itself is stood in for (this environment has no canvas); tools/e2e/labs-editpicture.e2e.mjs checks that with real pictures.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { outSize, type Edit } from "../src/pictureedit/model";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { menuItem, openMore, press } from "./menus";

const h = vi.hoisted(() => ({
  fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx>, toast: vi.fn(), create: vi.fn(),
  settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>(), handlers: new Map<string, () => Promise<unknown>>(),
  dims: { w: 2000, h: 1500 }, place: true, clear: false, weight: 400_000, made: [] as unknown[], letGo: vi.fn(), load: undefined as (() => Promise<never>) | undefined, wait: undefined as Promise<void> | undefined,
}));
vi.mock("../src/api", () => {
  const ctx = () => h.fake.ctx;
  return { explain: (e: unknown) => String((e as Error).message), api: {
    list: (path = "", includeHidden = false) => worker["files.list.v1"]({ path, includeHidden }, ctx()),
    read: (path: string) => worker["files.read.v1"]({ path }, ctx()),
    recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()), bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
    trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
  } };
});
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return h.context; }, get settings() { return h.settings; }, view: { params: {}, slot: "full-page" },
  on: (event: string, fn: (value: unknown) => void) => { const all = h.listeners.get(event) ?? new Set(); h.listeners.set(event, all.add(fn)); return () => { all.delete(fn); }; },
  handle: () => () => {}, fs: { watch: async () => () => {}, read: async () => btoa("bytes") }, cap: h.create,
  ui: { setTitle: () => {}, toast: h.toast, toastError: () => {} }, kv: { get: async () => undefined, set: async () => {} },
} }));
vi.mock("../src/pictureedit/load", () => ({ loadPicture: async () => h.load ? h.load() : { image: {}, dims: h.dims, bytes: 3_500_000, type: "image/jpeg", place: h.place, moves: false, letGo: h.letGo } }));
vi.mock("../src/pictureedit/draw", () => ({
  formats: async () => ["jpeg", "png"], fitted: () => ({ width: 200, height: 150 }), drawView: () => {}, shinesThrough: () => h.clear,
  weigh: async () => ({ bytes: h.weight }), makeCopy: async (_i: unknown, _s: unknown, edit: Edit) => { h.made.push(edit); await h.wait; return new Blob([new Uint8Array(h.weight)]); },
}));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
beforeEach(() => {
  h.settings = { labsPictureEdit: true, labsPreviews: true }; h.context = { workspace: "fixture" }; h.dims = { w: 2000, h: 1500 }; h.weight = 400_000; h.made = []; h.load = undefined; h.wait = undefined; h.place = true; h.clear = false;
  h.create.mockReset(); h.create.mockImplementation((cap: string, op: string, args: Record<string, unknown>) => h.fake.ctx.cap(cap, op, args));
  URL.createObjectURL = () => "blob:1"; URL.revokeObjectURL = () => {};
});
afterEach(async () => { await act(() => render(null, root)); h.toast.mockClear(); h.letGo.mockClear(); h.listeners.clear(); });
const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, ms / 6)); }); };
async function mount(files: Record<string, string> = { "Harbour.jpg": "a photo", "Icon.svg": "<svg/>", "Plan.md": "# Plan\n" }) {
  h.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector(".file-row")).not.toBeNull());
  await settle();
}
const row = (name: string) => [...root.querySelectorAll<HTMLElement>(".file-list .file-row")].find((el) => el.querySelector(".file-name")?.textContent === name);
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"].pe-dialog:not([aria-hidden="true"])');
const button = (text: string, within: ParentNode | null = dialog()) => [...(within?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === text);
const crop = () => dialog()?.querySelector<HTMLElement>(".pe-crop");
const size = () => crop()?.getAttribute("aria-label");
const key = async (name: string, more: KeyboardEventInit = {}, on: EventTarget | null | undefined = document.activeElement) => { await act(() => { on?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more })); }); };
const field = (label: string) => { const l = [...(dialog()?.querySelectorAll("label") ?? [])].find((el) => el.textContent === label); return dialog()?.querySelector<HTMLInputElement>(`[id="${l?.getAttribute("for")}"]`); };
const type = async (label: string, value: string) => { await act(() => { const el = field(label); if (el) { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); } }); };
const open = async (name = "Harbour.jpg") => {
  await press(row(name)); await settle();
  await openMore(root, "file"); await press(menuItem("Edit picture…"));
  await vi.waitFor(() => expect(crop()).toBeTruthy());
  await settle(260);
};
const files = () => [...h.fake.files.keys()].filter((p) => !p.startsWith("."));

it("shows nothing while it is off, and goes away when it is switched off", async () => {
  h.settings = { labsPreviews: true };
  await mount();
  await press(row("Harbour.jpg")); await settle();
  expect(root.textContent).not.toContain("Edit picture…");
  await openMore(root, "file");
  expect(menuItem("Rename file")).not.toBeNull();
  expect(menuItem("Edit picture…")).toBeNull();
  await openMore(root, "file");
  await act(() => { h.settings = { labsPictureEdit: true }; for (const fn of h.listeners.get("settings") ?? []) fn(h.settings); });
  await open();
  await act(() => { h.settings = {}; for (const fn of h.listeners.get("settings") ?? []) fn(h.settings); });
  await settle();
  expect(dialog()).toBeNull();
  expect(h.letGo).toHaveBeenCalled();
});

it("is offered on a picture, with the grid on or off, and not on a drawing or a text", async () => {
  await mount();
  for (const previews of [true, false]) {
    await act(() => { h.settings = { labsPictureEdit: true, labsPreviews: previews }; for (const fn of h.listeners.get("settings") ?? []) fn(h.settings); });
    await press(row("Harbour.jpg")); await settle();
    expect(button("Edit picture…", root)).toBeTruthy();
    for (const other of ["Icon.svg", "Plan.md"]) { await press(row(other)); await settle(); expect(button("Edit picture…", root)).toBeUndefined(); }
  }
});

it("moves, resizes and types the crop from the keyboard, and takes it back step by step", async () => {
  await mount(); await open();
  expect(document.activeElement).toBe(crop());
  expect(size()).toBe("Crop, 2,000 by 1,500");
  await key("ArrowLeft", { shiftKey: true }); await key("ArrowLeft", { shiftKey: true });
  expect(size()).toBe("Crop, 1,960 by 1,500");
  await key("ArrowRight");
  expect(field("From the left")?.value).toBe("20");
  await type("Crop width", "1000"); await type("Crop height", "500");
  expect(size()).toBe("Crop, 1,000 by 500");
  await type("Crop width", ""); // cleared while typing: the crop waits for a number
  expect(size()).toBe("Crop, 1,000 by 500");
  await type("Width", "400");
  expect(field("Height")?.value).toBe("200");
  await type("Width", "90000");
  expect(dialog()?.textContent).toContain("More than this would only blur it.");
  for (const want of ["1,000 by 500", "1,000 by 1,500", "1,960 by 1,500", "1,960 by 1,500", "2,000 by 1,500"]) { await key("z", { ctrlKey: true }); expect(size()).toBe(`Crop, ${want}`); }
  expect(button("Undo")?.disabled).toBe(true);
  await key("z", { ctrlKey: true, shiftKey: true });
  expect(size()).toBe("Crop, 1,960 by 1,500");
  await press(button("Start over"));
  expect(size()).toBe("Crop, 2,000 by 1,500");
});

it("says what the copy will be before it is saved, and saves it beside the picture under a free name", async () => {
  await mount({ "Trip/Harbour.png": "a photo", "Trip/Harbour edited.jpg": "an earlier one" });
  await press(row("Trip")); await settle();
  await open("Harbour.png");
  expect(dialog()?.querySelector(".pe-weight")?.textContent).toBe("3.3 MB to about 390 KB89% smaller");
  expect(dialog()?.textContent).toContain("The copy leaves out where it was taken.");
  expect(dialog()?.textContent).toContain("Harbour edited 2.jpg");
  expect(button("WebP")).toBeUndefined(); // this browser can't write it
  await press(button("16:9")); await press(button("Turn left"));
  await press(button("Save a copy"));
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await settle();
  expect(h.made).toHaveLength(1);
  const made = h.made[0] as Edit;
  expect(outSize(made.crop, made.size)).toEqual({ w: 1125, h: 2000 });
  expect(h.create).toHaveBeenCalledTimes(1);
  expect(h.create.mock.calls[0]?.slice(0, 2)).toEqual(["host.fs", "create"]);
  expect(files().sort()).toEqual(["Trip/Harbour edited 2.jpg", "Trip/Harbour edited.jpg", "Trip/Harbour.png"]);
  expect(h.fake.files.get("Trip/Harbour.png")?.content).toBe("a photo");
  expect(h.toast).toHaveBeenCalledWith("Saved Harbour edited 2.jpg, 390.6 KB", "Undo");
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("Harbour edited 2.jpg");
  expect(row("Harbour edited 2.jpg")?.getAttribute("aria-selected")).toBe("true");
  await settle(300);
  await key("z", { ctrlKey: true }, window);
  await vi.waitFor(() => expect(files()).not.toContain("Trip/Harbour edited 2.jpg"));
  expect(files()).toContain("Trip/Harbour edited.jpg");
});

it("saves once however often it is pressed, stays open with the reason when it fails, and can be tried again", async () => {
  await mount(); await open();
  h.create.mockImplementationOnce(async () => { throw new Error("The disk is full."); });
  await press(button("Save a copy")); await settle(60);
  expect(dialog()?.querySelector(".pe-foot")?.textContent).toContain("Nothing was saved. The disk is full.");
  expect(files()).toHaveLength(3);
  let go = () => {};
  h.wait = new Promise((ok) => { go = ok; });
  await press(button("Save a copy")); await press(button("Save a copy"));
  await key("Escape"); await settle(60);
  expect(dialog()).not.toBeNull();
  await act(async () => { go(); });
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(files().filter((f) => f.includes("edited"))).toEqual(["Harbour edited.jpg"]);
});

it("does not write more than Files can, and says so before and after", async () => {
  h.weight = 11 * 1024 * 1024;
  await mount(); await open();
  expect(dialog()?.textContent).toContain("over the 10 MB limit");
  await press(button("Save a copy")); await settle(60);
  expect(dialog()?.querySelector(".pe-foot")?.textContent).toContain("Nothing was saved. The copy would be 11.0 MB");
  expect(h.create).not.toHaveBeenCalled();
});

it("asks before it leaves changes behind, and only then", async () => {
  await mount(); await open();
  await key("Escape"); await settle();
  expect(dialog()).toBeNull();
  await open();
  await key("ArrowUp", { shiftKey: true });
  await key("Escape");
  expect(dialog()?.textContent).toContain("Leave without saving a copy?");
  await key("Escape");
  expect(button("Save a copy")).toBeTruthy();
  await press(button("Close")); await press(button("Leave without saving")); await settle();
  expect(dialog()).toBeNull();
  expect(files()).toHaveLength(3);
});

it("says white for see-through parts only when a JPEG would lose them, and nothing about a place that is not there", async () => {
  h.place = false; h.clear = true;
  h.load = async () => ({ image: {}, dims: h.dims, bytes: 90_000, type: "image/png", place: false, moves: true, letGo: h.letGo }) as never;
  await mount(); await open();
  expect(dialog()?.textContent).not.toContain("where it was taken");
  expect(dialog()?.textContent).toContain("This picture moves. The copy keeps only its first picture.");
  expect(dialog()?.textContent).not.toContain("turn white");
  await press(button("JPEG"));
  expect(dialog()?.textContent).toContain("See-through parts turn white, because JPEG can't keep them.");
});

it("closes when the workspace changes, without writing into the new one", async () => {
  await mount(); await open();
  let go = () => {};
  h.wait = new Promise((ok) => { go = ok; });
  await press(button("Save a copy")); await settle(60);
  await act(() => { h.context = { workspace: "other" }; for (const fn of h.listeners.get("context") ?? []) fn(h.context); });
  await act(async () => { go(); }); await settle(60);
  expect(dialog()).toBeNull();
  expect(h.create).not.toHaveBeenCalled();
});
