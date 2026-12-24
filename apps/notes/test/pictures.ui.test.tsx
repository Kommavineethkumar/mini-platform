// @vitest-environment happy-dom
// "Pictures in notes" (labs) in the Notes view: off, a paste and a drop, one that takes long, one that fails, a note that is
// left meanwhile, how they are drawn, the large view, and the "Save to Notes" sheet.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Args = { action: string; input: { name: string; path: string; mediaType: string; data: string } };
const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, cbs: new Set<(s: Record<string, unknown>) => void>(), context: { workspace: "local:ws_1" }, params: { noteId: "n_1" } as unknown, openView: vi.fn(), call: vi.fn(),
  cap: vi.fn(), api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    get context() { return mocks.context; }, get settings() { return mocks.settings; }, view: { get params() { return mocks.params; }, slot: "pane" }, cap: mocks.cap, call: mocks.call,
    on: (name: string, cb: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.cbs.add(cb); return () => mocks.cbs.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: mocks.openView },
  },
}));
import { App } from "../src/App";
import { CaptureView } from "../src/capture/CaptureView";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
// Nothing is laid out here, so nothing is ever on screen: without the observer a picture is read as it is drawn.
Reflect.deleteProperty(globalThis, "IntersectionObserver"); Reflect.deleteProperty(window, "IntersectionObserver");
// happy-dom has no picture decoder: every picture is 800 by 400.
Object.defineProperty(HTMLImageElement.prototype, "decode", { configurable: true, value: async () => {} });
Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", { configurable: true, get: () => 800 });
Object.defineProperty(HTMLImageElement.prototype, "naturalHeight", { configurable: true, get: () => 400 });
const host = document.createElement("div");
document.body.append(host);

const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4);
const png = (name: string, bytes = PNG) => new File([bytes], name, { type: "image/png" });
const NOTE = "# Kitchen refit\n\nThe tiler comes on Tuesday.";
/** The disk behind Files: what was kept, by path. */
let disk = new Map<string, string>();
/** Set to hold every keep until it is let go. */
let gate: Promise<void> | null = null;
let fail: { code: string; message?: string } | null = null;
const files = async (args: Args) => {
  if (args.action === "files.picture.keep.v1") {
    if (gate) await gate;
    if (fail) throw Object.assign(new Error(fail.message ?? ""), { code: fail.code });
    let path = `Pictures/${args.input.name}.png`;
    for (let n = 2; disk.has(path); n++) path = `Pictures/${args.input.name} ${n}.png`;
    disk.set(path, args.input.data);
    return { status: "ok", output: { path, name: path.slice(9), bytes: 12 } };
  }
  const data = disk.get(args.input.path);
  if (data === undefined) throw Object.assign(new Error(`${args.input.path} no longer exists.`), { code: "not_found" });
  return { status: "ok", output: { path: args.input.path, mediaType: "image/png", data, bytes: 12 } };
};
const asked = (action: string) => mocks.cap.mock.calls.map((c) => c[2] as Args).filter((a) => a?.action === action);

const wait = async (ms = 90) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const start = async (text = NOTE, on = true, mode?: string) => {
  mocks.settings = on ? { labsPictures: true } : {};
  mocks.api.list.mockResolvedValue([{ id: "n_1", text, title: "Kitchen refit", pinned: false, createdAt: 1, updatedAt: 5 }, { id: "n_2", text: "Other", title: "Other", pinned: false, createdAt: 1, updatedAt: 4 }]);
  await act(async () => { render(<App />, host); }); await wait();
  if (mode) { const b = [...host.querySelectorAll<HTMLElement>('[aria-label="Editor mode"] button')].find((x) => x.textContent === mode); await act(async () => { b?.click(); }); await wait(); }
};
const box = (): HTMLTextAreaElement => { const ta = host.querySelector("textarea"); if (!ta) throw new Error("no text box"); return ta; };
const caret = async (at: number, end = at) => { await act(async () => { box().focus(); box().setSelectionRange(at, end); }); };
const type = async (text: string) => { await act(async () => { const ta = box(), at = ta.selectionStart; ta.value = ta.value.slice(0, at) + text + ta.value.slice(ta.selectionEnd); ta.setSelectionRange(at + text.length, at + text.length); ta.dispatchEvent(new InputEvent("input", { bubbles: true })); }); };
const give = async (kind: "paste" | "drop" | "dragover", list: File[], text = "", el: Element = box()) => {
  const e = new Event(kind, { bubbles: true, cancelable: true });
  const data = { files: list, types: list.length ? ["Files"] : ["text/plain"], getData: () => text, dropEffect: "none" };
  Object.assign(e, { clipboardData: data, dataTransfer: data, clientY: 9999 });
  await act(async () => { el.dispatchEvent(e); });
  return e.defaultPrevented;
};
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no "${name}"`); await act(async () => { b.click(); }); await wait(); };
const strip = () => host.querySelector(".note-pics")?.textContent ?? "";

let n = 0;
beforeEach(() => {
  vi.clearAllMocks(); disk = new Map(); gate = null; fail = null; mocks.params = { noteId: "n_1" };
  // A workspace of its own for each test: pictures already read are kept by workspace.
  mocks.context = { workspace: `local:ws_${++n}` };
  mocks.cap.mockImplementation(async (_cap: string, _op: string, args: Args) => files(args));
  mocks.api.update.mockImplementation(async (id: string, p: object) => ({ id, text: NOTE, title: "Kitchen refit", pinned: false, createdAt: 1, updatedAt: 9, ...p }));
});
afterEach(async () => { render(null, host); await wait(5); });

describe("the switch", () => {
  it("off: a paste and a drop are the browser's own, a picture is its label, and nothing is asked of Files", async () => {
    await start(`${NOTE}\n\n![Rota](Pictures/Rota.png)`, false, "Split");
    expect(await give("paste", [png("image.png")])).toBe(false);
    expect(await give("drop", [png("a.png")])).toBe(false);
    expect(host.querySelector(".preview")?.textContent).toContain("Rota");
    expect(host.querySelector(".md-pics, .note-pics, .md-pic-small")).toBeNull();
    expect(mocks.cap.mock.calls.filter((c) => (c[2] as Args | undefined)?.action?.startsWith("files."))).toEqual([]);
  });
});

describe("a paste", () => {
  it("is kept under the note's name, and its line is written at the caret, ready to go on", async () => {
    await start(); await caret(NOTE.length);
    expect(await give("paste", [png("image.png")])).toBe(true);
    await wait();
    expect(asked("files.picture.keep.v1").map((a) => [a.input.name, a.input.mediaType, a.input.data])).toEqual([["Kitchen refit", "image/png", Buffer.from(PNG).toString("base64")]]);
    expect(box().value).toBe(`${NOTE}\n\n![Kitchen refit](Pictures/Kitchen%20refit.png)\n\n`);
    expect([document.activeElement === box(), box().selectionStart]).toEqual([true, box().value.length]);
    // Small under the text, from what was pasted: it is not read back.
    await wait(300);
    expect(button("Show Kitchen refit large")).toBeDefined();
    expect(asked("files.picture.read.v1")).toEqual([]);
  });
  it("of words is left alone, also when a picture of them comes with it", async () => {
    await start(); await caret(3);
    expect(await give("paste", [], "hello")).toBe(false);
    expect(await give("paste", [png("image.png")], "Item\tCost")).toBe(false);
    expect(asked("files.picture.keep.v1")).toEqual([]);
  });
  it("that takes long says so, and goes where it was put while the person writes on", async () => {
    let go = () => {}; gate = new Promise((ok) => { go = ok; });
    await start(); await caret(NOTE.length);
    await give("paste", [png("Tiles.png")]);
    expect(strip()).toBe("");
    await wait(350);
    expect(strip()).toContain("Keeping the picture…");
    await caret(0, 0); await type("Draft. ");
    go(); await wait(80);
    expect(box().value).toBe(`Draft. ${NOTE}\n\n![Tiles](Pictures/Tiles.png)\n\n`);
    expect(box().selectionStart).toBe(7);
    expect(strip()).not.toContain("Keeping");
  });
  it("that fails changes nothing in the note, says why, and can be tried again", async () => {
    fail = { code: "not_found", message: "No installed app provides files.picture.keep.v1 here." };
    await start(); await caret(5);
    await give("paste", [png("Tiles.png")]); await wait();
    expect(box().value).toBe(NOTE);
    expect(box().selectionStart).toBe(5);
    expect(host.querySelector('.note-pics [role="alert"]')?.textContent).toContain("The picture was not added. Pictures are kept by the Files app, which is not installed or is switched off here.");
    fail = null;
    await press("Try again");
    expect(box().value).toContain("![Tiles](Pictures/Tiles.png)");
    expect(host.querySelector('.note-pics [role="alert"]')).toBeNull();
  });
  it("for a note that was left meanwhile is not put into another one unasked", async () => {
    let go = () => {}; gate = new Promise((ok) => { go = ok; });
    await start(); await caret(NOTE.length);
    await give("paste", [png("Tiles.png")]);
    await act(async () => { [...host.querySelectorAll<HTMLElement>("button, [role=option], .row")].find((r) => r.textContent?.startsWith("Other"))?.click(); }); await wait();
    expect(box().value).toBe("Other");
    go(); await wait(80);
    expect(box().value).toBe("Other");
    expect(strip()).toContain("The picture is in your Pictures folder, but the note was closed before it was added.");
    await press("Add to this note");
    expect(box().value).toContain("![Tiles](Pictures/Tiles.png)");
  });
  it("waits for the person's OK when their rules ask for one, and a no is a no", async () => {
    let asks = 0, answer = "allowed";
    mocks.cap.mockImplementation(async (_c: string, op: string, args: Args) => (op === "wait" ? { status: answer } : args.action === "files.picture.keep.v1" && ++asks % 2 ? { status: "pending", request: "req_1" } : files(args)));
    await start(); await caret(NOTE.length);
    await give("paste", [png("Tiles.png")]); await wait();
    expect(box().value).toContain("![Tiles](Pictures/Tiles.png)");
    answer = "denied";
    await give("paste", [png("More.png")]); await wait();
    expect(strip()).toContain("You said no, so nothing was kept.");
  });
});

describe("a drop", () => {
  it("of two photos puts them side by side; the text says it can take them first", async () => {
    await start();
    expect(await give("dragover", [png("a.png")])).toBe(true);
    expect(host.querySelector(".pic-drop")?.textContent).toBe("Drop to add the picture");
    await give("drop", [png("Before.png"), png("After.png")]); await wait();
    expect(host.querySelector(".pic-drop")).toBeNull();
    expect(box().value).toContain("![Before](Pictures/Before.png)\n![After](Pictures/After.png)");
  });
  it("keeps the good one of two, and says which was not", async () => {
    await start();
    await give("drop", [png("Before.png"), png("Broken.png", Uint8Array.of(1, 2, 3))]); await wait();
    expect(box().value).toContain("![Before](Pictures/Before.png)");
    expect(box().value).not.toContain("Broken");
    expect(strip()).toContain("1 of 2 pictures were not added. Notes can keep PNG, JPEG, WebP and GIF pictures.");
  });
  it("of another file is refused in words", async () => {
    await start();
    expect(await give("drop", [new File(["x"], "Prices.pdf", { type: "application/pdf" })])).toBe(true);
    expect(strip()).toContain("Only pictures can be dropped into a note.");
    await press("Dismiss");
    expect(strip()).toBe("");
    expect(box().value).toBe(NOTE);
  });
  it("into the preview adds it to the text there", async () => {
    await start(NOTE, true, "Preview");
    const page = host.querySelector(".preview"); if (!page) throw new Error("no preview");
    await give("drop", [png("Tiles.png")], "", page); await wait(300);
    expect(host.querySelector(".preview .md-pics img")?.getAttribute("alt")).toBe("Tiles");
  });
});

describe("in the note", () => {
  const TEXT = `![Rota](Pictures/Rota.png)\n\nKitchen refit\n\n![Before](Pictures/Before.png)\n![Gone](Pictures/Gone.png)\n\n- [ ] Tap ![Tap](Pictures/Tap.png)\n\n![Map](https://example.com/map.png)`;
  beforeEach(() => { for (const f of ["Rota", "Before", "Tap"]) disk.set(`Pictures/${f}.png`, Buffer.from(PNG).toString("base64")); });
  it("pictures are drawn with their label as the words for them; the title stays the title; the web is a link", async () => {
    await start(TEXT, true, "Preview");
    const page = host.querySelector(".preview");
    expect([...(page?.querySelectorAll(".md-pics img") ?? [])].map((i) => i.getAttribute("alt"))).toEqual(["Rota", "Before"]);
    expect(page?.querySelector("h1")?.textContent).toBe("Kitchen refit");
    expect(page?.querySelectorAll(".md-pics-row.of-2")).toHaveLength(1);
    expect(page?.querySelector(".md-pic.gone")?.textContent).toBe("GoneThis picture is not on this device");
    expect(page?.querySelector(".md-task .md-pic-small img")).not.toBeNull();
    expect(page?.querySelector('a[href="https://example.com/map.png"]')?.textContent).toBe("Map");
    expect(page?.querySelector('img[src^="http"]')).toBeNull();
  });
  it("one is read once however often it is shown, and typing does not read it again", async () => {
    await start(`${NOTE}\n\n![Rota](Pictures/Rota.png)\n\nagain\n\n![Rota](Pictures/Rota.png)`, true, "Split");
    await caret(3); await type("x"); await wait(300);
    expect(asked("files.picture.read.v1")).toHaveLength(1);
  });
  it("a press shows it large, the arrow keys go to the next, and Files is one press away", async () => {
    await start(`${NOTE}\n\n![Rota](Pictures/Rota.png)\n\n![Before](Pictures/Before.png)`, true, "Preview");
    const from = button("Show Rota large"); await act(async () => { from?.focus(); });
    await press("Show Rota large");
    const dialog = () => document.querySelector('[role="dialog"]');
    expect(dialog()?.textContent).toContain("1 of 2");
    await act(async () => { dialog()?.querySelector(".pic-stage")?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); }); await wait();
    expect(dialog()?.getAttribute("aria-label") ?? dialog()?.textContent).toContain("Before");
    expect(dialog()?.querySelector('[role="status"]')?.textContent).toBe("Before, 2 of 2");
    await press("Show in Files");
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.files", view: "main", params: { path: "Pictures/Before.png" } });
    expect(dialog()).toBeNull();
  });
  it("flipped off while open: links again, and what was typed stays", async () => {
    await start(TEXT, true, "Split");
    expect(host.querySelector(".md-pics")).not.toBeNull();
    mocks.settings = {}; await act(async () => { for (const cb of [...mocks.cbs]) cb({}); }); await wait();
    expect(host.querySelector(".md-pics, .md-pic-small, .note-pics")).toBeNull();
    expect(box().value).toBe(TEXT);
  });
});

describe("the Save to Notes sheet", () => {
  const params = { capture: { url: "https://example.com/market", title: "Market prices", selection: "Bread 140", app: "Browser", picture: { path: "Pictures/Price list.png", title: "Price list" } } };
  const open = async (on: boolean) => {
    mocks.settings = on ? { labsPictures: true } : {}; mocks.params = params; disk.set("Pictures/Price list.png", Buffer.from(PNG).toString("base64"));
    mocks.call.mockResolvedValue({ id: "n_9", note: { title: "Market prices" } });
    await act(async () => { render(<CaptureView />, host); });
    // Two steps, as `act` draws at the end of each: the sheet first looks up whether this pane saved it before (dealtWith.ts),
    // and only once it is drawn does it ask for its picture.
    await wait(); await wait();
    // The sheet comes once it knows whether this was saved before, and only then reads its picture: one draw more.
    await wait();
  };
  for (const on of [true, false]) it(`${on ? "on: shows it" : "off: names it"}, and saves it above the text either way`, async () => {
    await open(on);
    expect(host.querySelector(".capture-picture")?.textContent).toContain("Price list");
    // The sheet first asks whether this one was saved already, and the picture is read beside that.
    if (on) await vi.waitFor(() => { expect(host.querySelector(".capture-picture img")).not.toBeNull(); }, { timeout: 3000 });
    expect(!!host.querySelector(".capture-picture img")).toBe(on);
    expect(asked("files.picture.read.v1")).toHaveLength(on ? 1 : 0);
    await press("Save");
    expect(mocks.call.mock.calls.find(([a]) => a === "notes.create.v1")?.[1]).toHaveProperty("text", "Market prices\n\n![Price list](Pictures/Price%20list.png)\n\n> Bread 140");
  });
});
