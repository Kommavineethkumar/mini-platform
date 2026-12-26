// @vitest-environment happy-dom
// Export, as the person meets it: the toolbar's Export button and its menu. What can be exported follows the selection
// (the selection, the frame in focus, the whole board); the files are handed over as downloads from a blob link and
// the PNG is drawn by the canvas's own renderer at two pixels to the unit; "Copy as PNG" writes the clipboard; and the
// board is never changed. The 2D canvas, the blob link and the clipboard are stand-ins.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { forgetChoices, keepChoice, readChoice } from "../src/deviceChoices";
import { EXPORT_CLEAR_KEY, ExportMenu, exportSaid, frameInFocus } from "../src/ExportMenu";
import { canvasTextMeasure, exportPng } from "../src/exportImage";
import type { BoxShape, Doc, Shape, ShapeId } from "../src/model";
import type { Palette } from "../src/render";
import { loadEvery } from "../src/late";

// What is fetched when it is first used is here already; its coming has a test of its own (late.ui.test.tsx).
beforeAll(loadEvery, 60_000);

const id = (n: number) => `s:${n}` as ShapeId;
const shape = (o: Partial<BoxShape>): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 50, rot: 0, fill: "neutral", stroke: "neutral", ...o });
/** A rect (1), a frame "Plan" (2) holding a text (3), a rect (4). */
const board = (): Doc => new Map<ShapeId, Shape>([
  [id(1), shape({})],
  [id(2), shape({ kind: "frame", x: 200, y: 100, w: 400, h: 300, text: "Plan", parent: { id: "root", pos: "b" } })],
  [id(3), shape({ kind: "text", x: 10, y: 10, text: "<b>hi</b>", parent: { id: id(2), pos: "a" } })],
  [id(4), shape({ x: 900, y: 700, parent: { id: "root", pos: "c" } })],
]);
const palette: Palette = {
  ground: "#ffffff", ink: "#000000", muted: "#777777", accent: "blue", sel: "lightblue", font: "sans-serif",
  fills: Object.fromEntries(["neutral", "accent", "ok", "progress", "danger", "private", "none"].map((f) => [f, { fill: "#eeeeee", stroke: "#999999" }])) as Palette["fills"],
  peers: [],
};

/** A canvas whose 2D context records what is drawn on it. */
function fakeCanvas(encode?: (cb: (blob: Blob | null) => void) => void) {
  const calls: { op: string; args: unknown[] }[] = [];
  const el = { width: 0, height: 0, toBlob: (cb: (b: Blob | null) => void, type: string) => encode ? encode(cb) : cb(new Blob(["png"], { type })), getContext: (): unknown => g };
  let baseline: unknown = "alphabetic";
  const g = new Proxy({ canvas: el } as Record<string, unknown>, {
    get(t, k: string) {
      if (k in t) return t[k];
      if (k === "measureText") return (s: string) => ({ width: s.length * 8, actualBoundingBoxAscent: baseline === "top" ? -10 : baseline === "bottom" ? 90 : 70 });
      if (k === "getImageData") return () => ({ data: [255, 255, 255, 255] });
      return (...args: unknown[]) => { calls.push({ op: k, args }); };
    },
    set(t, k: string, v) { t[k] = v; if (k === "textBaseline") baseline = v; calls.push({ op: `=${k}`, args: [v] }); return true; },
  });
  return { el, calls };
}

/** Stand-ins for the 2D canvas, the blob link and the clipboard; what was drawn, downloaded and copied. */
function world(encode?: (cb: (blob: Blob | null) => void) => void) {
  const canvases: ReturnType<typeof fakeCanvas>[] = [];
  const downloads: { name: string; blob: Blob }[] = [];
  const copied: unknown[] = [];
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string, o?: ElementCreationOptions) => {
    if (tag !== "canvas") return create(tag, o);
    const c = fakeCanvas(encode);
    canvases.push(c);
    return c.el as unknown as HTMLElement;
  }) as typeof document.createElement);
  const blobs = new Map<string, Blob>();
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { const url = `blob:test/${blobs.size}`; blobs.set(url, b as Blob); return url; });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.getAttribute("href") ?? "");
    if (blob) downloads.push({ name: this.download, blob });
  });
  vi.stubGlobal("ClipboardItem", class { constructor(public items: Record<string, unknown>) {} });
  const write = vi.fn(async (items: { items: Record<string, unknown> }[]) => { for (const i of items) copied.push(await i.items["image/png"]); });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });
  /** The canvas a picture was painted on: the last one, since the ones before it only measured text. */
  const painted = () => { const c = canvases[canvases.length - 1]; if (!c) throw new Error("nothing was painted"); return c; };
  /** The text of the only file downloaded. */
  const file = () => { const [d] = downloads; if (!d || downloads.length !== 1) throw new Error(`${downloads.length} downloads`); return d.blob.text(); };
  return { canvases, downloads, copied, write, painted, file };
}

let host: HTMLElement | undefined;
function mount(doc: Doc, selection: ShapeId[], pal: Palette | null = palette) {
  const say = vi.fn();
  unmount();
  const into = document.createElement("div");
  host = into;
  document.body.appendChild(into);
  act(() => { render(<ExportMenu doc={() => doc} selection={selection} palette={() => pal} say={say} />, into); });
  return { say };
}
function unmount() {
  if (host) { render(null, host); host.remove(); host = undefined; }
}
function found<T>(el: T | null | undefined, what: string): T {
  if (!el) throw new Error(`no ${what}`);
  return el;
}
const button = () => found(document.querySelector<HTMLButtonElement>('button[aria-label="Export"]'), "Export button");
const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const item = (label: string) => found(items().find((b) => (b.textContent ?? "").startsWith(label)), `menu item "${label}"`);
const click = (el: HTMLElement) => act(async () => { el.click(); await Promise.resolve(); });
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });

afterEach(() => {
  unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
  forgetChoices();
  localStorage.clear();
});

describe("the Export button and its menu", () => {
  it("is closed until asked for, then offers the three scopes, the background and the three things to do", async () => {
    world();
    mount(board(), [id(3)]);
    expect(button().getAttribute("aria-haspopup")).toBe("menu");
    expect(button().getAttribute("aria-expanded")).toBe("false");
    expect(items()).toHaveLength(0);
    await click(button());
    expect(button().getAttribute("aria-expanded")).toBe("true");
    expect(items().map((b) => (b.textContent ?? "").replace(/, .*/, "").replace(/New$/, ""))).toEqual(["Selection", "Frame", "Whole board", "Transparent background", "Download PNG", "Download SVG", "Copy as PNG", "Copy as text"]);
  });

  it("with nothing selected exports the whole board and offers no scope to pick", async () => {
    world();
    mount(board(), []);
    await click(button());
    expect(items().map((b) => b.textContent?.replace(/New$/, ""))).toEqual(["Transparent background", "Download PNG, 2064 × 1564 px", "Download SVG", "Copy as PNG", "Download PowerPoint, 1 slide", "Copy as text"]);
    expect(document.querySelectorAll('[role="separator"]')).toHaveLength(1);
    expect(item("Download PNG").disabled).toBe(false);
  });

  it("keeps a lapsed selection listed so the whole board can still be picked instead", async () => {
    world();
    const doc = board(), say = vi.fn();
    mount(doc, [id(3)]);
    await click(button());
    const into = found(host, "host");
    act(() => { render(<ExportMenu doc={() => doc} selection={[]} palette={() => palette} say={say} />, into); });
    expect(item("Selection").disabled).toBe(true);
    expect(item("Download PNG").disabled).toBe(true);
    await click(item("Whole board"));
    expect(items().map((b) => b.textContent?.replace(/New$/, ""))).toEqual(["Transparent background", "Download PNG, 2064 × 1564 px", "Download SVG", "Copy as PNG", "Download PowerPoint, 1 slide", "Copy as text"]);   // the whole board is implied again
    expect(item("Download PNG").disabled).toBe(false);
  });

  it("with shapes selected exports the selection unless told otherwise, and offers the frame in focus by name", async () => {
    world();
    mount(board(), [id(3)]);
    await click(button());
    expect(item("Selection").getAttribute("aria-current")).toBe("true");
    expect(item("Selection").textContent).toContain("1 shape");
    expect(item("Frame").disabled).toBe(false);
    expect(item("Frame").textContent).toContain("Plan");
    await click(item("Frame"));
    expect(item("Frame").getAttribute("aria-current")).toBe("true");
    expect(item("Selection").getAttribute("aria-current")).toBeNull();
    expect(items().length).toBeGreaterThan(0);
  });

  it("has nothing to do on an empty board", async () => {
    world();
    mount(new Map(), []);
    await click(button());
    for (const label of ["Download PNG", "Download SVG", "Copy as PNG"]) expect(item(label).disabled).toBe(true);
  });

  it("the frame in focus is the selected frame, else the frame holding the first selected shape", () => {
    const doc = board();
    expect(frameInFocus(doc, [id(1), id(2)])).toBe(id(2));
    expect(frameInFocus(doc, [id(3)])).toBe(id(2));
    expect(frameInFocus(doc, [id(1)])).toBeNull();
    expect(frameInFocus(doc, [])).toBeNull();
    expect(frameInFocus(doc, [id(9)])).toBeNull();
  });
});

describe("downloading", () => {
  it("Download PowerPoint hands over the board's frames as a PowerPoint file, and is only offered when there is one", async () => {
    const w = world();
    const { say } = mount(board(), [id(4)]);
    await click(button());
    expect(items().some((b) => b.textContent?.startsWith("Download PowerPoint"))).toBe(false);   // a rect is no slide
    await click(item("Whole board"));
    await click(item("Download PowerPoint"));
    await settle();
    expect(items()).toHaveLength(0);
    expect(w.downloads.map((d) => d.name)).toEqual(["canvas-board.pptx"]);
    const bytes = await w.file();
    expect(bytes).toContain("<a:t>Plan</a:t>");
    expect(bytes).toContain("&lt;b&gt;hi&lt;/b&gt;");
    expect(say).toHaveBeenCalledWith("Saved as canvas-board.pptx", true);
  });

  it("says when the slides take their speaker notes along", async () => {
    world();
    const doc = board(), frame = [...doc.values()].find((s) => s.kind === "frame") as { notes?: string };
    const row = () => items().find((b) => b.textContent?.startsWith("Download PowerPoint"))?.querySelector(".mi-sub")?.textContent;
    mount(doc, []);
    await click(button());
    expect(row()).toBe(", 1 slide");
    await click(button());
    unmount();
    frame.notes = "Do not promise a date";
    mount(doc, []);
    await click(button());
    expect(row()).toBe(", 1 slide, notes");
  });

  it("says how large the PNG will be, for what is chosen, before it is saved", async () => {
    const PNG = () => [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent?.startsWith("Download PNG"))?.querySelector(".mi-sub")?.textContent ?? "";
    world();
    mount(board(), [id(3)]);
    await click(button());
    const picked = PNG();
    expect(picked).toMatch(/^, \d+ × \d+ px$/);
    await click(item("Frame"));
    expect(PNG()).toBe(", 864 × 696 px");
    await click(item("Whole board"));
    expect(PNG()).toBe(", 2064 × 1564 px");
    expect(picked).not.toBe(PNG());
  });

  it("says no size when there is nothing to draw", async () => {
    world();
    mount(new Map(), []);
    await click(button());
    expect(item("Download PNG").querySelector(".mi-sub")).toBeNull();
  });

  it("Download SVG hands over the selection as an SVG file, the teammate's text escaped, and closes the menu", async () => {
    const w = world();
    const { say } = mount(board(), [id(3)]);
    await click(button());
    await click(item("Download SVG"));
    await settle();
    expect(items()).toHaveLength(0);
    expect(w.downloads.map((d) => [d.name, d.blob.type])).toEqual([["canvas-selection.svg", "image/svg+xml;charset=utf-8"]]);
    const svg = await w.file();
    expect(svg).toContain('viewBox="194 94 132 82"');
    expect(svg).toContain("&lt;b&gt;hi&lt;/b&gt;");
    expect(svg).not.toContain("<b>");
    // The page's ground is painted unless the person asks for a see-through picture.
    expect(svg).toContain('fill="#ffffff"/>');
    expect(say).toHaveBeenCalledWith("Saved as canvas-selection.svg", true);
  });

  it("exports only the frame just chosen, not the previously selected whole board", async () => {
    const w = world();
    mount(board(), [id(3)]);
    await click(button());
    await click(item("Whole board"));
    const frame = item("Frame");
    const download = item("Download SVG");
    await act(() => { frame.click(); download.click(); });
    await settle();
    expect(w.downloads.map(d => d.name)).toEqual(["canvas-plan.svg"]);
    expect(await w.file()).toContain('viewBox="184 68 432 348"');
  });

  it("does not broaden an unavailable frame to the whole Canvas", async () => {
    const w = world();
    let current = board();
    const say = vi.fn();
    host = document.createElement("div");
    const into = host;
    document.body.append(into);
    const show = (selection: ShapeId[]) => act(() => {
      render(<ExportMenu doc={() => current} selection={selection} palette={() => palette} say={say} />, into);
    });
    show([id(3)]);
    await click(button());
    await click(item("Frame"));
    current = new Map([...current].filter(([key]) => key !== id(2) && key !== id(3)));
    show([]);
    expect(item("Whole board").getAttribute("aria-current")).toBeNull();
    expect(item("Download SVG").disabled).toBe(true);
    await click(item("Download SVG"));
    expect(w.downloads).toEqual([]);
    await click(item("Whole board"));
    await click(item("Download SVG"));
    expect(w.downloads.map(d => d.name)).toEqual(["canvas-board.svg"]);
  });

  it("requires a fresh Selection choice if different Canvas shapes are selected", async () => {
    const w = world();
    const doc = board();
    const say = vi.fn();
    const into = document.createElement("div");
    host = into;
    document.body.append(into);
    const show = (selection: ShapeId[]) => act(() => {
      render(<ExportMenu doc={() => doc} selection={selection} palette={() => palette} say={say} />, into);
    });
    show([id(3)]);
    await click(button());
    const stale = item("Download SVG");
    show([id(4)]);
    await click(stale);
    expect(w.downloads).toEqual([]);
    expect(item("Selection").getAttribute("aria-current")).toBeNull();
    expect(item("Download SVG").disabled).toBe(true);
    await click(item("Selection"));
    await click(item("Download SVG"));
    expect(w.downloads.map(d => d.name)).toEqual(["canvas-selection.svg"]);
    expect(await w.file()).toContain('viewBox="884 684 132 82"');
  });

  it("does not substitute a teammate's new frame for the Canvas frame reviewed", async () => {
    const w = world();
    const doc = new Map(board());
    mount(doc, [id(3)]);
    await click(button());
    await click(item("Frame"));
    const before = item("Download SVG");
    const moved = found(doc.get(id(3)), "selected shape");
    await act(() => {
      doc.set(id(5), shape({ kind: "frame", x: 700, y: 500, w: 300, h: 180, text: "Later", parent: { id: "root", pos: "d" } }));
      doc.set(id(3), { ...moved, parent: { id: id(5), pos: "a" } });
      before.click();
    });
    await settle();
    expect(w.downloads.map(d => d.name)).toEqual([]);
    await click(button());
    expect(item("Frame").textContent).toContain("Later");
    await click(item("Frame"));
    await click(item("Download SVG"));
    expect(w.downloads.map(d => d.name)).toEqual(["canvas-later.svg"]);
  });

  it("does not download or copy after dismissing the Canvas export menu", async () => {
    const w = world();
    mount(board(), [id(3)]);
    await click(button());
    const download = item("Download SVG"), copy = item("Copy as PNG");
    await act(() => { button().click(); download.click(); copy.click(); });
    await settle();
    expect(w.downloads).toEqual([]);
    expect(w.write).not.toHaveBeenCalled();
    expect(items()).toHaveLength(0);
    await click(button());
    const fresh = item("Download SVG");
    await act(() => { fresh.click(); fresh.click(); });
    await settle();
    expect(w.downloads.map(d => d.name)).toEqual(["canvas-selection.svg"]);
  });

  it("does not download the old Canvas PNG after its board view closes", async () => {
    const queued: ((blob: Blob | null) => void)[] = [];
    const w = world(complete => queued.push(complete));
    const old = mount(board(), [id(3)]);
    await click(button());
    await click(item("Download PNG"));
    const finishOld = found(queued.shift(), "the old PNG encode");
    const fresh = mount(board(), []);
    await click(button());
    await click(item("Download PNG"));
    const finishFresh = found(queued.shift(), "the fresh PNG encode");
    finishOld(new Blob(["old picture"], { type: "image/png" }));
    await settle();
    expect(w.downloads).toEqual([]);
    expect(old.say).not.toHaveBeenCalled();
    finishFresh(new Blob(["fresh picture"], { type: "image/png" }));
    await settle();
    expect(w.downloads.map(d => d.name)).toEqual(["canvas-board.png"]);
    expect(fresh.say).toHaveBeenCalledExactlyOnceWith("Saved as canvas-board.png", true);
  });

  it("finishes an older PNG download without announcing over a newer export", async () => {
    const queued: ((blob: Blob | null) => void)[] = [];
    const w = world(complete => queued.push(complete));
    const { say } = mount(board(), [id(3)]);
    await click(button());
    await click(item("Download PNG"));
    const finishPng = found(queued.shift(), "the first PNG encode");
    // The menu waits on the PNG; Export closes it, and opens it again for the next export.
    await click(button());
    expect(items()).toHaveLength(0);
    await click(button());
    await click(item("Download SVG"));
    await settle();
    expect(say).toHaveBeenCalledExactlyOnceWith("Saved as canvas-selection.svg", true);
    finishPng(new Blob(["picture"], { type: "image/png" }));
    await settle();
    expect(w.downloads.map(d => d.name)).toEqual(["canvas-selection.svg", "canvas-selection.png"]);
    expect(say).toHaveBeenCalledExactlyOnceWith("Saved as canvas-selection.svg", true);
  });

  it("a frame's file is named after the frame, and a see-through picture has no ground", async () => {
    const w = world();
    mount(board(), [id(3)]);
    await click(button());
    await click(item("Frame"));
    await click(item("Transparent background"));
    expect(item("Transparent background").getAttribute("aria-current")).toBe("true");
    await click(item("Download SVG"));
    await settle();
    expect(w.downloads[0]?.name).toBe("canvas-plan.svg");
    const svg = await w.file();
    expect(svg).toContain('viewBox="184 68 432 348"');
    expect(svg).not.toContain('fill="#ffffff"/>');
  });

  it("keeps the see-through background on this device, and takes it up when it was read only after the button was drawn", async () => {
    world();
    mount(board(), []);
    await click(button());
    await click(item("Transparent background"));
    mount(board(), []);
    await click(button());
    expect(item("Transparent background").getAttribute("aria-current")).toBe("true");
    await click(item("Transparent background"));
    expect(readChoice(EXPORT_CLEAR_KEY)).toBeNull();
    mount(board(), []);
    keepChoice(EXPORT_CLEAR_KEY, "on");
    await click(button());
    expect(item("Transparent background").getAttribute("aria-current")).toBe("true");
  });

  it("uses the latest Canvas background choice before the menu repaints", async () => {
    const w = world();
    mount(board(), [id(3)]);
    await click(button());
    const toggle = item("Transparent background");
    const svg = item("Download SVG");
    await act(() => { toggle.click(); svg.click(); });
    await settle();
    expect(await w.file()).not.toContain('fill="#ffffff"/>');

    await click(button());
    const again = item("Transparent background");
    const png = item("Download PNG");
    await act(() => { again.click(); again.click(); png.click(); });
    await settle();
    expect(w.downloads.map(d => d.name)).toEqual(["canvas-selection.svg", "canvas-selection.png"]);
    expect(w.painted().calls.filter(x => x.op === "=fillStyle").map(x => x.args[0])).not.toContain("#ffffff");
  });

  it("Download PNG draws the board with the canvas's renderer at two pixels to the unit, shapes only", async () => {
    const w = world();
    const { say } = mount(board(), []);
    await click(button());
    await click(item("Download PNG"));
    await settle();
    expect(w.downloads.map((d) => [d.name, d.blob.type])).toEqual([["canvas-board.png", "image/png"]]);
    const c = w.painted();
    // The shapes take 1000 by 750, with 16 around them: the picture starts at (-16, -16).
    expect([c.el.width, c.el.height]).toEqual([2064, 1564]);
    expect(c.calls.filter((x) => x.op === "setTransform").map((x) => x.args)).toContainEqual([2, 0, 0, 2, 32, 32]);
    expect(c.calls.filter((x) => x.op === "fillText").map((x) => x.args[0])).toEqual(["Plan", "<b>hi</b>"]);
    expect(c.calls.filter((x) => x.op === "=fillStyle").map((x) => x.args[0])).toContain("#ffffff");
    expect(say).toHaveBeenCalledWith("Saved as canvas-board.png", true);
  });

  it("a single frame's PNG is cropped to the frame, its name and the padding, as its SVG is (one bounds rule)", async () => {
    const w = world();
    // The text hangs far out of the frame, to its left.
    const doc: Doc = new Map([...board()].map(([k, s]) => [k, k === id(3) ? { ...s, x: -500 } : s]));
    await exportPng(doc, { kind: "frame", id: id(2) }, { palette, background: true });
    const c = w.painted();
    // 400 by 300 with the name's 16 above and 16 around: 432 by 348 units, at two pixels to the unit.
    expect([c.el.width, c.el.height]).toEqual([864, 696]);
    expect(c.calls.filter((x) => x.op === "setTransform").map((x) => x.args)).toContainEqual([2, 0, 0, 2, -368, -136]);
  });

  it("a see-through PNG paints no ground", async () => {
    world();
    const png = exportPng(board(), { kind: "board" }, { palette: { ...palette, ground: "#123456" }, background: false });
    await expect(png).resolves.toBeInstanceOf(Blob);
    const solid = world();
    await exportPng(board(), { kind: "board" }, { palette: { ...palette, ground: "#123456" }, background: true });
    expect(solid.painted().calls.filter((x) => x.op === "=fillStyle").map((x) => x.args[0])).toContain("#123456");
  });

  it("says so, and downloads nothing, when this engine cannot draw or the theme cannot be read", async () => {
    // happy-dom has no 2D canvas of its own.
    const downloads: unknown[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { downloads.push(b); return "blob:x"; });
    const a = mount(board(), []);
    await click(button());
    await click(item("Download PNG"));
    await settle();
    expect(a.say).toHaveBeenCalledWith("Could not export. Try again.", false);
    expect(downloads).toHaveLength(0);
    const b = mount(board(), [], null);
    await click(button());
    await click(item("Download SVG"));
    await settle();
    expect(b.say).toHaveBeenCalledWith("Could not export. Try again.", false);
    expect(downloads).toHaveLength(0);
  });
});

describe("Copy as PNG", () => {
  it("puts the selection on the clipboard as a PNG", async () => {
    const w = world();
    const { say } = mount(board(), [id(1)]);
    await click(button());
    await click(item("Copy as PNG"));
    await settle();
    expect(w.write).toHaveBeenCalledTimes(1);
    expect((w.copied[0] as Blob).type).toBe("image/png");
    expect([w.painted().el.width, w.painted().el.height]).toEqual([264, 164]);
    expect(w.downloads).toHaveLength(0);
    expect(say).toHaveBeenCalledWith("Copied as PNG.", true);
  });

  it("says to download instead when the clipboard refuses or is not there", async () => {
    const w = world();
    w.write.mockRejectedValueOnce(new Error("NotAllowedError"));
    const { say } = mount(board(), [id(1)]);
    await click(button());
    await click(item("Copy as PNG"));
    await settle();
    expect(say).toHaveBeenLastCalledWith("Could not copy the picture here. Download the PNG instead.", false);
    vi.unstubAllGlobals();
    await click(button());
    await click(item("Copy as PNG"));
    await settle();
    expect(say).toHaveBeenCalledTimes(2);
    expect(say.mock.calls[1]).toEqual(["Could not copy the picture here. Download the PNG instead.", false]);
  });
});

describe("while an export is made", () => {
  it("the pressed row says Exporting… with a spinner, every export row waits, and the menu closes once it is done", async () => {
    const queued: ((blob: Blob | null) => void)[] = [];
    const w = world(complete => queued.push(complete));
    const { say } = mount(board(), []);
    await click(button());
    const before = items().length;
    await click(item("Download PNG"));
    // Still open, the same rows in the same place: only the pressed one changed its words.
    expect(items()).toHaveLength(before);
    const busy = item("Exporting…");
    expect(busy.disabled).toBe(true);
    expect(busy.textContent).toBe("Exporting…");
    expect(busy.querySelector('[aria-hidden="true"] .mini-spin')).not.toBeNull();
    expect(item("Download SVG").disabled).toBe(true);
    expect(item("Copy as PNG").disabled).toBe(true);
    expect(items().some(b => b.textContent === "Download PNG")).toBe(false);
    // A second press while it works makes no second file.
    await click(busy);
    expect(queued).toHaveLength(1);
    expect(say).not.toHaveBeenCalled();
    found(queued.shift(), "the PNG encode")(new Blob(["picture"], { type: "image/png" }));
    await settle();
    expect(items()).toHaveLength(0);
    expect(w.downloads.map(d => d.name)).toEqual(["canvas-board.png"]);
    expect(say).toHaveBeenCalledExactlyOnceWith("Saved as canvas-board.png", true);
  });

  it("the person can close the menu while it works, and still hears how it went, once", async () => {
    const queued: ((blob: Blob | null) => void)[] = [];
    world(complete => queued.push(complete));
    const { say } = mount(board(), []);
    await click(button());
    await click(item("Download PNG"));
    await click(button());
    expect(items()).toHaveLength(0);
    // Opened again while the first one works: a fresh menu, nothing waiting in it.
    await click(button());
    expect(item("Download PNG").disabled).toBe(false);
    await click(button());
    found(queued.shift(), "the PNG encode")(null);
    await settle();
    expect(say).toHaveBeenCalledExactlyOnceWith("Could not export. Try again.", false);
  });

  it("an SVG is written at once: the menu closes with no busy row", async () => {
    world();
    const { say } = mount(board(), [id(3)]);
    await click(button());
    await click(item("Download SVG"));
    expect(items()).toHaveLength(0);
    expect(document.querySelector(".mini-spin")).toBeNull();
    await settle();
    expect(say).toHaveBeenCalledExactlyOnceWith("Saved as canvas-selection.svg", true);
  });

  it("says the file's real name, and one plain line when it fails", () => {
    expect(exportSaid("png", "ok", "canvas-q3-plan.png")).toBe("Saved as canvas-q3-plan.png");
    expect(exportSaid("svg", "ok", "canvas-board.svg")).toBe("Saved as canvas-board.svg");
    expect(exportSaid("png", "failed")).toBe("Could not export. Try again.");
    expect(exportSaid("svg", "failed")).toBe("Could not export. Try again.");
    expect(exportSaid("png", "empty")).toBe("Nothing to export. Choose what to export and try again.");
    expect(exportSaid("copy", "ok")).toBe("Copied as PNG.");
    expect(exportSaid("copy", "empty")).toBe("Nothing to copy. Choose what to copy and try again.");
  });
});

describe("the board is only read", () => {
  it("is the same after every kind of export", async () => {
    world();
    const doc = board(), before = JSON.stringify([...doc]);
    mount(doc, [id(3)]);
    for (const label of ["Download PNG", "Download SVG", "Copy as PNG"]) {
      await click(button());
      await click(item(label));
      await settle();
    }
    expect(JSON.stringify([...doc])).toBe(before);
  });
});

describe("the font's measurements for the SVG", () => {
  it("come from the canvas: widths from measureText, the baselines from where a capital sits", () => {
    world();
    const m = canvasTextMeasure("sans-serif");
    expect(m.width("abcd", 16)).toBe(32);
    expect(m.ascent).toBeCloseTo(0.8);
    expect(m.descent).toBeCloseTo(0.2);
  });
  it("are an estimate where there is no 2D canvas", () => {
    const m = canvasTextMeasure("sans-serif");
    expect(m.ascent).toBe(0.8);
    expect(m.width("abcd", 10)).toBeCloseTo(22);
  });
});

it("retires an export review when a different board has the same shape IDs", async () => {
  const w = world();
  const into = document.createElement("div");
  host = into;
  document.body.appendChild(into);
  const a = board(), b = new Map(board());
  b.set(id(2), shape({ kind: "frame", text: "Replacement board frame" }));
  const say = vi.fn();
  const paint = (boardKey: string, doc: Doc) => act(async () => {
    // Public prop is added by the candidate; spreading keeps this same fixture runnable on prior code.
    const scope = { boardKey };
    render(<ExportMenu {...scope} doc={() => doc} selection={[id(2)]} palette={() => palette} say={say} />, into);
  });
  await paint("team/board-a", a);
  await click(button());
  expect(button().getAttribute("aria-expanded")).toBe("true");
  const previous = item("Download SVG");
  await paint("team/board-b", b);
  const current = items().find(b => b.textContent?.startsWith("Download SVG"));
  if (current) await click(current);
  await click(previous);
  expect(w.downloads).toHaveLength(0);
  expect(button().getAttribute("aria-expanded")).toBe("false");
  await click(button());
  await click(item("Download SVG"));
  expect(w.downloads).toHaveLength(1);
  expect(await w.file()).toContain("Replacement board frame");
});

describe("copying Canvas text feedback", () => {
  function heldClipboard() {
    const replies: ((ok: boolean) => void)[] = [];
    const writeText = vi.fn((_text: string) => new Promise<void>((resolve, reject) => {
      replies.push(ok => ok ? resolve() : reject(new Error("fixture denied")));
    }));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    return { writeText, reply: (i: number, ok: boolean) => found(replies[i], "clipboard attempt")(ok) };
  }

  it.each([true, false])("keeps the latest Canvas text result (success %s)", async (ok) => {
    world();
    const clipboard = heldClipboard();
    const { say } = mount(board(), [id(3)]);
    await click(button());
    await click(item("Copy as text"));
    await click(button());
    await click(item("Whole board"));
    await click(item("Copy as text"));
    clipboard.reply(1, ok);
    await settle();
    clipboard.reply(0, !ok);
    await settle();
    expect(clipboard.writeText).toHaveBeenCalledTimes(2);
    expect(clipboard.writeText.mock.calls[0]?.[0]).toContain("<b>hi</b>");
    expect(clipboard.writeText.mock.calls[0]?.[0]).not.toContain("Plan");
    expect(clipboard.writeText.mock.calls[1]?.[0]).toContain("Plan");
    expect(say).toHaveBeenCalledTimes(1);
    const [message, observed] = say.mock.calls[0] ?? [];
    expect(observed).toBe(ok);
    expect(message).toMatch(ok ? /^Copied \d+ lines of text\.$/ : /^Couldn't copy the text\. Try again\.$/);
  });

  it("does not announce a Canvas text result over a newer image export", async () => {
    const w = world();
    const clipboard = heldClipboard();
    const { say } = mount(board(), [id(3)]);
    await click(button());
    await click(item("Copy as text"));
    await click(button());
    await click(item("Download SVG"));
    clipboard.reply(0, true);
    await settle();
    expect(clipboard.writeText).toHaveBeenCalledTimes(1);
    expect(w.downloads.map(d => d.name)).toEqual(["canvas-selection.svg"]);
    expect(say).toHaveBeenCalledExactlyOnceWith("Saved as canvas-selection.svg", true);
  });

  it("does not report an old Canvas text result after leaving its board", async () => {
    world();
    const clipboard = heldClipboard();
    const before = mount(board(), [id(3)]);
    await click(button());
    await click(item("Copy as text"));
    const after = mount(board(), []);
    clipboard.reply(0, false);
    await settle();
    expect(clipboard.writeText).toHaveBeenCalledTimes(1);
    expect(before.say).not.toHaveBeenCalled();
    expect(after.say).not.toHaveBeenCalled();
  });
});

// Labs, "Boards as notes, tables and files" (docs/dev/SIMPLE_FIRST.md: at most about ten rows, the rest behind "More…" in place).
describe("the menu with the ways to keep a board", () => {
  const keep = vi.fn(), files = vi.fn(), mermaid = vi.fn(), notes = vi.fn();
  const calm = (selection: ShapeId[], doc = board()) => {
    const say = vi.fn(), into = document.createElement("div");
    unmount();
    host = into;
    document.body.append(into);
    const rows = (frame: ShapeId | null) => ["note", "table"].map((kind) => ({ icon: "note", label: `Keep as a ${kind}`, run: () => keep(kind, frame) }));
    act(() => { render(<ExportMenu doc={() => doc} selection={selection} palette={() => palette} say={say} keepAs={rows} onSaveFiles={files} onCopyMermaid={mermaid} onSaveNotes={notes} />, into); });
    return { say };
  };
  const labels = () => items().map((b) => (b.textContent ?? "").replace(/, .*/, "").replace(/New$/, ""));
  const REST = ["Transparent background", "Download SVG", "Copy as PNG", "Copy as text", "Copy as Mermaid"];
  afterEach(() => { for (const f of [keep, files, mermaid, notes]) f.mockReset(); });

  it("has the scopes, what to keep it as, the usual downloads and More…, and never more than ten rows", async () => {
    world();
    calm([id(2)]);
    await click(button());
    expect(labels()).toEqual(["Selection", "Frame", "Whole board", "Keep as a note", "Keep as a table", "Save to Files…", "Download PNG", "Download PowerPoint", "More…"]);
    expect(items().length).toBeLessThanOrEqual(10);
    expect(document.querySelectorAll('[role="separator"]')).toHaveLength(2);
    await click(item("Keep as a table"));
    expect(keep.mock.calls).toEqual([["table", id(2)]]);
    calm([id(1)]);
    await click(button());
    // Loose shapes are no frame, so their words go to Notes as before; and a rect is no slide.
    expect(labels()).toEqual(["Selection", "Whole board", "Write up as a note…", "Save to Files…", "Download PNG", "More…"]);
  });

  it("shows the rest in place of More…, with the keyboard on the first of them, and every one still works", async () => {
    const w = world(), writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: w.write, writeText } });
    calm([]);
    await click(button());
    await click(item("More…"));
    expect(labels()).toEqual(["Keep as a note", "Keep as a table", "Save to Files…", "Download PNG", "Download PowerPoint", ...REST]);
    expect(document.activeElement).toBe(item("Transparent background"));
    await click(item("Download SVG")); await settle();
    expect(w.downloads.map((d) => d.name)).toEqual(["canvas-board.svg"]);
    for (const label of ["Copy as PNG", "Copy as text", "Copy as Mermaid"]) {
      await click(button());
      // It is short again each time it opens.
      expect(items().some((b) => REST.includes((b.textContent ?? "").replace(/New$/, "")))).toBe(false);
      await click(item("More…")); await click(item(label)); await settle();
    }
    expect(w.write).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(mermaid).toHaveBeenCalledExactlyOnceWith([]);
  });

  it("keeps Transparent background in sight for as long as it is on, and does not move it under the pointer", async () => {
    const w = world();
    calm([]);
    await click(button()); await click(item("More…"));
    const at = labels();
    await click(item("Transparent background"));
    expect(labels()).toEqual(at);
    await click(item("Download SVG")); await settle();
    expect(await w.file()).not.toContain('fill="#ffffff"/>');
    await click(button());
    expect(labels()).toEqual(["Keep as a note", "Keep as a table", "Save to Files…", "Transparent background", "Download PNG", "Download PowerPoint", "More…"]);
    expect(item("Transparent background").getAttribute("aria-current")).toBe("true");
    await click(item("More…"));
    expect(labels().filter((l) => l === "Transparent background")).toHaveLength(1);
    expect(document.activeElement).toBe(item("Download SVG"));
    await click(button());
    await click(button()); await click(item("Save to Files…"));
    expect(files).toHaveBeenCalledExactlyOnceWith({ kind: "board" }, true);
    await click(button()); await click(item("Transparent background"));
    expect(item("Transparent background").getAttribute("aria-current")).toBeNull();
  });

  it("puts the keyboard on a row that can be pressed when there is nothing to export", async () => {
    world();
    calm([], new Map());
    await click(button()); await click(item("More…"));
    expect((document.activeElement as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(item("Transparent background"));
  });
});
