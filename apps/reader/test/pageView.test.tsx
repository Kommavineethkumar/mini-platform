// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { options, render } from "preact";
import { act } from "preact/test-utils";
import type { Rotation } from "../src/core";
import type { PdfAnnotation, PdfDocument, PdfPage, PdfTextContent, PdfViewport } from "../src/pdf";
import { MAX_PAGE_MARKS } from "../src/view/MarksLayer";
import { PageView, type PageFind } from "../src/view/PageView";
import type { PageBox, Size } from "../src/view/layout";
import type { LinkTarget } from "../src/view/links";
import { RenderQueue } from "../src/view/renderQueue";

const engine = vi.hoisted(() => ({
  /** Every text layer built, in order. */
  layers: [] as { textDivs: HTMLElement[] }[],
  /** While true, a text layer's `render()` waits until the test calls the resolver it leaves here. */
  hold: false,
  held: [] as (() => void)[],
}));

vi.mock("../src/pdf", async (importOriginal) => {
  const { pageItemsOf } = await importOriginal<typeof import("../src/pdf")>();
  /** Like pdf.js's text layer: a span per item whose `str` is defined, in order; a span for "" is never added. */
  class TextLayer {
    readonly textDivs: HTMLElement[] = [];
    private readonly container: HTMLElement;
    constructor({ textContentSource, container }: { textContentSource: PdfTextContent; container: HTMLElement }) {
      this.container = container;
      for (const it of textContentSource.items) {
        if (it.str === undefined) continue;
        const span = document.createElement("span");
        span.textContent = it.str;
        this.textDivs.push(span);
      }
      engine.layers.push(this);
    }
    render() {
      this.container.append(...this.textDivs.filter((s) => s.textContent !== ""));
      return engine.hold ? new Promise<void>((done) => { engine.held.push(done); }) : Promise.resolve();
    }
    cancel() {}
  }
  return { pageItemsOf, loadPdfEngine: async () => ({ TextLayer }) };
});

const host = document.createElement("div");
document.body.append(host);

// Rule 1, tracked by ink rather than by size: a canvas is inked once something is drawn onto it, and setting its `width`
// or `height` wipes it, as in a browser. Every wipe queues a check for the end of the current turn's microtasks, and
// every `flush` step checks again, so a page that is, or becomes, `drawn` over an uninked visible canvas is recorded
// wherever it happens, not only where a test looks. Preact renders synchronously here (as it would before any frame in
// a browser), so the `drawn` class is the one a frame would show.
const inked = new WeakSet<HTMLCanvasElement>();
const violations: string[] = [];
const visible = () => host.querySelector("canvas");
const isDrawn = () => !!host.querySelector(".page")?.classList.contains("drawn");
const checkInk = (where: string) => {
  const c = visible();
  if (c && isDrawn() && !inked.has(c)) violations.push(`${where}: drawn over an uninked ${c.width}x${c.height} canvas`);
};
const savedOptions = { debounceRendering: options.debounceRendering, requestAnimationFrame: options.requestAnimationFrame };

afterEach(() => {
  render(null, host);
  vi.restoreAllMocks();
  Object.assign(options, savedOptions);
  const found = violations.splice(0);
  expect(found).toEqual([]);
});

/** Settles the queue, the job's awaits and the effects, checking rule 1 after every step. */
const flush = async () => {
  for (let i = 0; i < 10; i++) { await new Promise((r) => setTimeout(r, 0)); checkInk("flush"); }
};

interface Draw { scale: number; canvas: HTMLCanvasElement; finish(): void; fail(e: unknown): void; cancelled: boolean }

/** A one-page document whose draws finish (or fail) only when the test says so; `size` is its page's size at scale 1. */
function slowDoc(rotate = 0) {
  const draws: Draw[] = [];
  const size = { w: 100, h: 150 };
  /** The page's annotations: one link, `[10, 30, 60, 60]` in PDF space. Tests replace the implementation as they need. */
  const getAnnotations = vi.fn(async (): Promise<PdfAnnotation[]> => [{ subtype: "Link", rect: [10, 30, 60, 60], url: "https://example.com/" }]);
  /** The page's text, no items unless a test sets some. */
  const text = { content: { items: [], styles: {} } as PdfTextContent };
  const getTextContent = vi.fn(async () => text.content);
  const page = {
    pageNumber: 1, rotate,
    // Like pdf.js, `rotation` is the total rotation and defaults to the page's own /Rotate.
    getViewport: ({ scale, rotation = rotate }: { scale: number; rotation?: number }): PdfViewport => {
      const swap = rotation === 90 || rotation === 270;
      // pdf.js's mapping for a page box at the origin: y points up in PDF space and down on screen, turning clockwise.
      const point = (x: number, y: number): [number, number] => ({
        0: [x, size.h - y], 90: [y, x], 180: [size.w - x, y], 270: [size.h - y, size.w - x],
      } as Record<number, [number, number]>)[rotation]!.map((v) => v * scale) as [number, number];
      return {
        width: (swap ? size.h : size.w) * scale, height: (swap ? size.w : size.h) * scale, scale, rotation,
        convertToViewportRectangle: ([x1, y1, x2, y2]) => [...point(x1, y1), ...point(x2, y2)],
      };
    },
    getTextContent,
    getAnnotations,
    render: ({ canvasContext, viewport }: { canvasContext: { canvas: HTMLCanvasElement }; viewport: PdfViewport }) => {
      let resolve!: () => void, fail!: (e: unknown) => void;
      const promise = new Promise<void>((res, rej) => { resolve = res; fail = rej; });
      const canvas = canvasContext.canvas;
      const finish = () => { inked.add(canvas); resolve(); };
      const draw: Draw = { scale: viewport.scale, canvas, finish, fail, cancelled: false };
      draws.push(draw);
      return { promise, cancel() { draw.cancelled = true; fail({ name: "RenderingCancelledException" }); } };
    },
  } as unknown as PdfPage;
  const doc = { numPages: 1, getPage: async () => page } as unknown as PdfDocument;
  return { doc, draws, size, getAnnotations, getTextContent, text };
}

interface At { rotation?: Rotation; gen?: number; doc?: PdfDocument; live?: boolean; shape?: Size; onSize?(n: number, size: Size): void; onLink?(t: LinkTarget): void; find?: PageFind | null }

/** Real `PageView` and `RenderQueue` over `slowDoc`, with a 2d context stub that inks its canvas and records copies. */
function setup(rotate = 0) {
  options.debounceRendering = (cb) => cb();
  options.requestAnimationFrame = (cb) => { setTimeout(cb, 0); };
  for (const side of ["width", "height"] as const) {
    const set = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, side)!.set!;
    vi.spyOn(HTMLCanvasElement.prototype, side, "set").mockImplementation(function (this: HTMLCanvasElement, v: number) {
      set.call(this, v);
      inked.delete(this);
      queueMicrotask(() => checkInk(`after setting ${side}`));
    });
  }
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    const canvas = this;
    return { canvas, drawImage: (...a: unknown[]) => { inked.add(canvas); drawImage(...a); } } as never;
  });
  const { doc, draws, size, getAnnotations, getTextContent, text } = slowDoc(rotate);
  const queue = new RenderQueue();
  /** Lays the page out at `scale`; `shape` stands in for the page's own size, as the layout does before it is reported. */
  const at = (scale: number, o: At = {}) => {
    const rotation = o.rotation ?? 0;
    const own = o.shape ?? size;
    const swap = rotation === 90 || rotation === 270;
    const w = (swap ? own.h : own.w) * scale, h = (swap ? own.w : own.h) * scale;
    const box: PageBox = { page: 1, row: 0, x: 0, y: 0, w, h, scale };
    render(<PageView doc={o.doc ?? doc} box={box} rotation={rotation} live={o.live ?? true} label="1" queue={queue}
      gen={o.gen ?? 1} priority={0} onSize={o.onSize ?? (() => {})} onLink={o.onLink} find={o.find} />, host);
  };
  const el = () => host.querySelector(".page")!;
  const canvas = () => visible()!;
  const cssSize = () => [canvas().style.width, canvas().style.height];
  return { at, el, canvas, drawn: isDrawn, draws, size, drawImage, cssSize, getAnnotations, getTextContent, text, doc };
}

describe("PageView", () => {
  it("reports the real page shape from a successful draw when the initial sizing read failed", async () => {
    const { at, doc, size, draws } = setup();
    const onSize = vi.fn();
    const getPage = vi.fn(doc.getPage.bind(doc)).mockRejectedValueOnce(new Error("page size briefly unavailable"));
    await act(async () => { at(2, { doc: { ...doc, getPage }, shape: { w: 400, h: 100 }, rotation: 90, onSize }); });
    await flush();
    expect(draws).toHaveLength(1);
    expect(onSize).toHaveBeenCalledExactlyOnceWith(1, size);
  });

  it("is never marked drawn over an uninked canvas, from the first draw through a redraw", async () => {
    const { at, canvas, drawn, draws } = setup();

    at(1);
    await flush();
    expect(draws.map((d) => d.scale)).toEqual([1]);
    expect(drawn()).toBe(false);
    draws[0]!.finish();
    await flush();
    expect(drawn()).toBe(true);
    expect(canvas().width).toBe(100);

    // A relayout at a new scale: the old picture stays until the new one replaces it, and the canvas keeps its ink meanwhile.
    await act(async () => { at(2); });
    await flush();
    expect(draws.map((d) => d.scale)).toEqual([1, 2]);
    expect(drawn()).toBe(true);
    draws[1]!.finish();
    await flush();
    expect(drawn()).toBe(true);
    expect(canvas().width).toBe(200);
  });

  it("keeps the old picture through a redraw at a new scale and swaps in the new one in one turn", async () => {
    const { at, canvas, drawn, draws, drawImage, cssSize } = setup();
    at(1);
    await flush();
    draws[0]!.finish();
    await flush();
    expect(drawn()).toBe(true);
    expect(drawImage).toHaveBeenCalledTimes(1);
    // The current picture is shown at its bitmap's size over the output scale (1 here): one bitmap pixel per device pixel.
    expect(cssSize()).toEqual(["100px", "150px"]);
    drawImage.mockClear();

    await act(async () => { at(2); });
    expect(drawn()).toBe(true); // from the moment the layout changes
    expect(cssSize()).toEqual(["100%", "100%"]); // the kept picture is stretched to the new box
    await flush();
    expect(draws.map((d) => d.scale)).toEqual([1, 2]);
    // The job draws on a detached canvas; the visible one keeps its bitmap and its picture.
    const detached = draws[1]!.canvas;
    expect(detached).not.toBe(canvas());
    expect(detached.isConnected).toBe(false);
    expect([detached.width, detached.height]).toEqual([200, 300]);
    expect(drawn()).toBe(true);
    expect([canvas().width, canvas().height]).toEqual([100, 150]);
    expect(drawImage).not.toHaveBeenCalled();

    draws[1]!.finish();
    await flush();
    expect(drawn()).toBe(true);
    expect([canvas().width, canvas().height]).toEqual([200, 300]);
    expect(cssSize()).toEqual(["200px", "300px"]);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledWith(detached, 0, 0);
    expect([detached.width, detached.height]).toEqual([0, 0]);
  });

  it("keeps the old picture when a redraw is cancelled, releases its detached canvas, and lets the next job paint", async () => {
    const { at, canvas, drawn, draws, drawImage } = setup();
    at(1);
    await flush();
    draws[0]!.finish();
    await flush();
    drawImage.mockClear();

    await act(async () => { at(2); });
    await flush();
    const detached = draws[1]!.canvas;
    expect([detached.width, detached.height]).toEqual([200, 300]);

    await act(async () => { at(3); });
    await flush();
    expect(draws[1]!.cancelled).toBe(true);
    expect([detached.width, detached.height]).toEqual([0, 0]);
    expect(drawn()).toBe(true);
    expect([canvas().width, canvas().height]).toEqual([100, 150]);
    expect(drawImage).not.toHaveBeenCalled();

    expect(draws.map((d) => d.scale)).toEqual([1, 2, 3]);
    draws[2]!.finish();
    await flush();
    expect(drawn()).toBe(true);
    expect([canvas().width, canvas().height]).toEqual([300, 450]);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect([draws[2]!.canvas.width, draws[2]!.canvas.height]).toEqual([0, 0]);
  });

  it("shows an empty page after a rotation until the new job paints", async () => {
    const { at, canvas, drawn, draws } = setup();
    at(1);
    await flush();
    draws[0]!.finish();
    await flush();
    expect(drawn()).toBe(true);

    await act(async () => { at(1, { rotation: 90 }); });
    expect(drawn()).toBe(false); // from the moment the layout changes, not a sideways picture
    await flush();
    expect(draws).toHaveLength(2);
    expect(drawn()).toBe(false);
    expect(canvas().width).toBe(0);

    draws[1]!.finish();
    await flush();
    expect(drawn()).toBe(true);
    expect([canvas().width, canvas().height]).toEqual([150, 100]);
  });

  it("shows an empty page when the aspect ratio changes by more than 1% until the new job paints", async () => {
    const { at, canvas, drawn, draws, size } = setup();
    at(1);
    await flush();
    draws[0]!.finish();
    await flush();
    expect(drawn()).toBe(true);

    size.h = 160; // 100 x 150 -> 100 x 160: the shape changes by about 6%
    await act(async () => { at(2); });
    expect(drawn()).toBe(false);
    await flush();
    expect(draws).toHaveLength(2);
    expect(drawn()).toBe(false);
    expect(canvas().width).toBe(0);

    draws[1]!.finish();
    await flush();
    expect(drawn()).toBe(true);
    expect([canvas().width, canvas().height]).toEqual([200, 320]);
  });

  it("hides a picture whose box changes shape at the same scale, and shows it again when the box fits, with no redraw", async () => {
    const { at, canvas, drawn, draws } = setup();
    at(1);
    await flush();
    draws[0]!.finish();
    await flush();
    expect(drawn()).toBe(true);

    await act(async () => { at(1, { shape: { w: 100, h: 100 } }); }); // a stand-in box of another shape
    expect(drawn()).toBe(false);
    await flush();
    expect(drawn()).toBe(false);
    expect(draws).toHaveLength(1);

    await act(async () => { at(1); }); // the page's own size: the box takes the picture's shape again
    await flush();
    expect(drawn()).toBe(true);
    expect(draws).toHaveLength(1);
    expect([canvas().width, canvas().height]).toEqual([100, 150]);
  });

  it("never shows the old document's picture under a new generation or document, until the new job paints", async () => {
    const { at, canvas, drawn, draws } = setup();
    at(1);
    await flush();
    draws[0]!.finish();
    await flush();
    expect(drawn()).toBe(true);

    await act(async () => { at(1, { gen: 2 }); });
    expect(drawn()).toBe(false);
    await flush();
    expect(drawn()).toBe(false);
    expect(draws).toHaveLength(2);
    draws[1]!.finish();
    await flush();
    expect(drawn()).toBe(true);

    const other = slowDoc();
    await act(async () => { at(1, { gen: 3, doc: other.doc }); });
    expect(drawn()).toBe(false);
    await flush();
    expect(drawn()).toBe(false);
    expect(other.draws).toHaveLength(1);
    other.draws[0]!.finish();
    await flush();
    expect(drawn()).toBe(true);
    expect([canvas().width, canvas().height]).toEqual([100, 150]);
  });

  it("gives the canvas up when the page stops being live mid-redraw, and draws from nothing when it is live again", async () => {
    const { at, canvas, drawn, draws } = setup();
    at(1);
    await flush();
    draws[0]!.finish();
    await flush();

    await act(async () => { at(2); });
    await flush();
    const detached = draws[1]!.canvas;
    expect([detached.width, detached.height]).toEqual([200, 300]);

    await act(async () => { at(2, { live: false }); });
    await flush();
    expect(draws[1]!.cancelled).toBe(true);
    expect([detached.width, detached.height]).toEqual([0, 0]);
    expect([canvas().width, canvas().height]).toEqual([0, 0]);
    expect(drawn()).toBe(false);

    await act(async () => { at(2); });
    await flush();
    expect(draws).toHaveLength(3);
    expect(drawn()).toBe(false);
    draws[2]!.finish();
    await flush();
    expect(drawn()).toBe(true);
    expect([canvas().width, canvas().height]).toEqual([200, 300]);
  });

  it("shows the error, not the old picture, when a redraw fails, and gives the canvas up", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { at, el, canvas, drawn, draws, text } = setup();
    text.content.items.push({ str: "Previously selectable text" });
    at(1);
    await flush();
    draws[0]!.finish();
    await flush();
    expect(drawn()).toBe(true);
    expect(el().querySelector(".textLayer")?.textContent).toBe("Previously selectable text");

    await act(async () => { at(2); });
    await flush();
    const detached = draws[1]!.canvas;
    draws[1]!.fail(new Error("broken page"));
    await flush();
    expect(el().querySelector(".page-error")).not.toBeNull();
    expect(drawn()).toBe(false);
    expect(el().querySelector(".textLayer")?.textContent).toBe("");
    expect([canvas().width, canvas().height]).toEqual([0, 0]);
    expect([detached.width, detached.height]).toEqual([0, 0]);
  });

  it("starts a retry after a failed draw with no picture, and shows the page when the new job paints", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { at, el, canvas, drawn, draws } = setup();
    at(1);
    await flush();
    draws[0]!.fail(new Error("broken page"));
    await flush();
    const retry = el().querySelector<HTMLButtonElement>(".page-error button");
    if (!retry) throw new Error("missing PDF retry button");
    retry.focus();
    expect(document.activeElement).toBe(retry);

    await act(async () => { retry.click(); });
    await flush();
    expect(el().querySelector(".page-error")).toBeNull();
    expect(document.activeElement).toBe(el());
    expect(draws).toHaveLength(2);
    expect(drawn()).toBe(false);
    expect(canvas().width).toBe(0);
    draws[1]!.finish();
    await flush();
    expect(drawn()).toBe(true);
    expect([canvas().width, canvas().height]).toEqual([100, 150]);
  });
});

describe("PageView links", () => {
  const anchors = () => [...host.querySelectorAll<HTMLAnchorElement>(".page .linkLayer a")];
  const boxOf = (a: HTMLElement) => [a.style.left, a.style.top, a.style.width, a.style.height];
  const finishPicture = async (draws: Draw[]) => {
    const draw = draws.at(-1);
    if (!draw || draw.cancelled) throw new Error("missing current page draw");
    draw.finish();
    await flush();
  };
  /** A promise the test settles by hand. */
  const later = <T,>() => {
    let resolve!: (v: T) => void, reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };

  it("with no onLink, never reads annotations and draws no link layer", async () => {
    const { at, el, getAnnotations } = setup();
    await act(async () => { at(1); });
    await flush();
    expect(getAnnotations).not.toHaveBeenCalled();
    expect(host.querySelector(".linkLayer")).toBeNull();
    expect([...el().children].map((c) => c.tagName.toLowerCase() + (c.className ? `.${c.className}` : ""))).toEqual(["canvas", "div.textLayer"]);
  });

  it("does not put a clickable or tabbable link on a page until its picture is visible", async () => {
    const { at, draws, drawn, getAnnotations } = setup();
    const onLink = vi.fn();
    await act(async () => { at(1, { onLink }); });
    await flush();
    expect(getAnnotations).toHaveBeenCalledOnce();
    expect(drawn()).toBe(false);
    expect(anchors()).toHaveLength(0);

    const paint = draws[0];
    if (!paint) throw new Error("missing page draw");
    paint.finish();
    await flush();
    expect(drawn()).toBe(true);
    const [link] = anchors();
    if (!link) throw new Error("missing painted link");
    expect(link.tabIndex).toBe(0);
    await act(() => link.click());
    expect(onLink).toHaveBeenCalledExactlyOnceWith({ kind: "url", url: "https://example.com/" });
  });

  it("with onLink, reads annotations once and draws the links after the text layer; a click reports the target", async () => {
    const { at, el, draws, getAnnotations } = setup();
    const onLink = vi.fn();
    await act(async () => { at(1, { onLink }); });
    await flush();
    await finishPicture(draws);
    expect(getAnnotations).toHaveBeenCalledTimes(1);
    const kids = [...el().children];
    expect(kids.indexOf(el().querySelector(".linkLayer")!)).toBe(kids.indexOf(el().querySelector(".textLayer")!) + 1);
    expect(anchors()).toHaveLength(1);
    expect(anchors()[0]!.title).toBe("https://example.com/");
    // [10, 30, 60, 60] on a 100 × 150 page, y up: 10% in, (150 - 60) / 150 = 60% down, 50% wide, 20% tall.
    expect(boxOf(anchors()[0]!)).toEqual(["10%", "60%", "50%", "20%"]);
    await act(async () => { anchors()[0]!.click(); });
    expect(onLink).toHaveBeenCalledTimes(1);
    expect(onLink).toHaveBeenCalledWith({ kind: "url", url: "https://example.com/" });
  });

  it("follows zoom and rotation without reading annotations again; a new gen reads them again", async () => {
    const { at, draws, getAnnotations } = setup();
    const onLink = vi.fn();
    await act(async () => { at(1, { onLink }); });
    await flush();
    await act(async () => { at(2.5, { onLink }); });
    await flush();
    await finishPicture(draws);
    expect(boxOf(anchors()[0]!)).toEqual(["10%", "60%", "50%", "20%"]);
    // Turned 90° clockwise the page is 150 × 100: x' = y, y' = x.
    await act(async () => { at(2.5, { onLink, rotation: 90 }); });
    await flush();
    await finishPicture(draws);
    expect(boxOf(anchors()[0]!)).toEqual(["20%", "10%", "20%", "50%"]);
    // 180°: x' = w - x, y' = y.
    await act(async () => { at(1, { onLink, rotation: 180 }); });
    await flush();
    await finishPicture(draws);
    expect(boxOf(anchors()[0]!)).toEqual(["40%", "20%", "50%", "20%"]);
    // 270°: x' = h - y, y' = w - x, so the corners come back reversed.
    await act(async () => { at(1, { onLink, rotation: 270 }); });
    await flush();
    await finishPicture(draws);
    expect(boxOf(anchors()[0]!)).toEqual(["60%", "40%", "20%", "50%"]);
    expect(getAnnotations).toHaveBeenCalledTimes(1);

    await act(async () => { at(1, { onLink, gen: 2 }); });
    await flush();
    await finishPicture(draws);
    expect(getAnnotations).toHaveBeenCalledTimes(2);
    expect(anchors()).toHaveLength(1);
  });

  it("adds the page's own /Rotate to the reader's rotation", async () => {
    const { at, draws, getAnnotations } = setup(90);
    const onLink = vi.fn();
    const shape = { w: 150, h: 100 }; // the intrinsic page size already includes its own rotation
    // /Rotate 90, reader 0: total 90, the page shows 150 × 100 and x' = y, y' = x. [10, 30, 60, 60] has corners (30, 10)
    // and (60, 60): 30/150 = 20% in, 10/100 = 10% down, 30/150 = 20% wide, 50/100 = 50% tall. Without /Rotate it would be
    // the upright box, 10% 60% 50% 20%.
    await act(async () => { at(1, { onLink, shape }); });
    await flush();
    await finishPicture(draws);
    expect(boxOf(anchors()[0]!)).toEqual(["20%", "10%", "20%", "50%"]);
    // /Rotate 90, reader 90: total 180, 100 × 150 and x' = w - x, y' = y: corners (90, 30) and (40, 60), so 40% in, 20% down,
    // 50% wide, 20% tall. Without /Rotate it would be the 90° box above.
    await act(async () => { at(1, { onLink, rotation: 90, shape }); });
    await flush();
    await finishPicture(draws);
    expect(boxOf(anchors()[0]!)).toEqual(["40%", "20%", "50%", "20%"]);
    expect(getAnnotations).toHaveBeenCalledTimes(1);
  });

  it("shows the links only while the page is live, and brings them back without reading them again", async () => {
    const { at, draws, getAnnotations } = setup();
    const onLink = vi.fn();
    await act(async () => { at(1, { onLink }); });
    await flush();
    await finishPicture(draws);
    expect(host.querySelector(".linkLayer")).not.toBeNull();
    await act(async () => { at(1, { onLink, live: false }); });
    await flush();
    expect(host.querySelector(".linkLayer")).toBeNull();
    await act(async () => { at(1, { onLink }); });
    await flush();
    await finishPicture(draws);
    expect(host.querySelector(".linkLayer")).not.toBeNull();
    expect(anchors()).toHaveLength(1);
    expect(getAnnotations).toHaveBeenCalledTimes(1);
  });

  it("reports a click to the newest onLink", async () => {
    const { at, draws, getAnnotations } = setup();
    const a = vi.fn();
    const b = vi.fn();
    await act(async () => { at(1, { onLink: a }); });
    await flush();
    await act(async () => { at(1, { onLink: b }); });
    await flush();
    await finishPicture(draws);
    await act(async () => { anchors()[0]!.click(); });
    expect(b).toHaveBeenCalledTimes(1);
    expect(a).not.toHaveBeenCalled();
    expect(getAnnotations).toHaveBeenCalledTimes(1);
  });

  it("hides the links while a failed page shows its error, and brings them back after a Retry paints", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { at, el, draws, drawn, getAnnotations } = setup();
    const onLink = vi.fn();
    await act(async () => { at(1, { onLink }); });
    await flush();
    draws[0]!.finish();
    await flush();
    expect(anchors()).toHaveLength(1);

    await act(async () => { at(2, { onLink }); });
    await flush();
    draws[1]!.fail(new Error("broken page"));
    await flush();
    expect(el().querySelector(".page-error")).not.toBeNull();
    expect(host.querySelector(".linkLayer")).toBeNull();

    await act(async () => { el().querySelector<HTMLButtonElement>(".page-error button")!.click(); });
    await flush();
    draws[2]!.finish();
    await flush();
    expect(drawn()).toBe(true);
    expect(anchors()).toHaveLength(1);
    expect(getAnnotations).toHaveBeenCalledTimes(1);
  });

  it("retries a failed annotation read when an explicit Retry recovers the page", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { at, el, draws, drawn, getAnnotations } = setup();
    getAnnotations.mockRejectedValueOnce(new Error("annotations temporarily unavailable"));
    await act(async () => { at(1, { onLink: vi.fn() }); });
    await flush();
    const initialDraw = draws[0];
    if (!initialDraw) throw new Error("The initial draw did not start");
    initialDraw.fail(new Error("page temporarily unavailable"));
    await flush();
    const retry = el().querySelector<HTMLButtonElement>(".page-error button");
    if (!retry) throw new Error("Could not find the failed page's Retry button");
    expect(getAnnotations).toHaveBeenCalledTimes(1);
    await act(() => retry.click());
    await flush();
    const retriedDraw = draws[1];
    if (!retriedDraw) throw new Error("The draw did not retry");
    retriedDraw.finish();
    await flush();
    expect(drawn()).toBe(true);
    expect(getAnnotations).toHaveBeenCalledTimes(2);
    expect(anchors()).toHaveLength(1);
  });

  it.each(["link", "empty", "retired"] as const)("retries only a drawn Reader page's failed links (%s)", async outcome => {
    const { at, draws, drawn, getAnnotations, getTextContent } = setup();
    const onLink = vi.fn();
    getAnnotations.mockRejectedValueOnce(new Error("annotations temporarily unavailable"));
    await act(async () => { at(1, { onLink }); });
    await flush();
    await finishPicture(draws);
    expect(drawn()).toBe(true);
    expect(getAnnotations).toHaveBeenCalledTimes(1);
    expect(anchors()).toHaveLength(0);
    const retry = [...host.querySelectorAll("button")].find(b => b.textContent === "Retry links");
    if (!retry) throw new Error("The drawn page is missing annotation-only Retry links");
    const reads = getTextContent.mock.calls.length;
    const held = later<PdfAnnotation[]>();
    getAnnotations.mockImplementationOnce(() => held.promise);
    await act(() => { retry.click(); retry.click(); });
    await flush();
    expect(getAnnotations).toHaveBeenCalledTimes(2);
    expect(draws).toHaveLength(1);
    expect(getTextContent).toHaveBeenCalledTimes(reads);
    expect(drawn()).toBe(true);
    if (outcome === "retired") {
      getAnnotations.mockResolvedValueOnce([]);
      await act(async () => { at(1, { onLink, gen: 2 }); });
      await flush();
      await finishPicture(draws);
    }
    await act(async () => { held.resolve(outcome === "empty" ? [] : [{ subtype: "Link", rect: [0, 0, 10, 10], dest: "fixture-anchor" }]); });
    await flush();
    expect(anchors()).toHaveLength(outcome === "link" ? 1 : 0);
    expect([...host.querySelectorAll("button")].some(b => b.textContent === "Retry links")).toBe(false);
    expect(getAnnotations).toHaveBeenCalledTimes(outcome === "retired" ? 3 : 2);
    if (outcome !== "retired") {
      expect(draws).toHaveLength(1);
      expect(getTextContent).toHaveBeenCalledTimes(reads);
    }
    expect(onLink).not.toHaveBeenCalled();
  });

  it("does not read annotations while the page is not live", async () => {
    const { at, draws, getAnnotations } = setup();
    const onLink = vi.fn();
    await act(async () => { at(1, { onLink, live: false }); });
    await flush();
    expect(getAnnotations).not.toHaveBeenCalled();
    await act(async () => { at(1, { onLink }); });
    await flush();
    expect(getAnnotations).toHaveBeenCalledTimes(1);
    await act(async () => { at(1, { onLink, live: false }); });
    await act(async () => { at(1, { onLink }); });
    await flush();
    expect(getAnnotations).toHaveBeenCalledTimes(1);
    await finishPicture(draws);
    expect(anchors()).toHaveLength(1);
  });

  it("draws no layer when annotations reject or are not a list, and leaves the page as it was", async () => {
    for (const bad of [() => Promise.reject(new Error("bad annotations")), async () => ({ length: 1 }) as never, async () => null as never]) {
      const { at, el, draws, getAnnotations } = setup();
      getAnnotations.mockImplementation(bad);
      await act(async () => { at(1, { onLink: vi.fn() }); });
      await flush();
      draws[0]!.finish();
      await flush();
      expect(getAnnotations).toHaveBeenCalledTimes(1);
      expect(host.querySelector(".linkLayer")).toBeNull();
      expect(el().querySelector(".textLayer")).not.toBeNull();
      expect(el().classList.contains("drawn")).toBe(true);
      // Neither a rotation nor leaving and coming back asks again for the same generation.
      await act(async () => { at(1, { onLink: vi.fn(), rotation: 90 }); });
      await act(async () => { at(1, { onLink: vi.fn(), rotation: 90, live: false }); });
      await act(async () => { at(1, { onLink: vi.fn(), rotation: 90 }); });
      await flush();
      expect(getAnnotations).toHaveBeenCalledTimes(1);
      render(null, host);
      vi.restoreAllMocks();
    }
  });

  it("drops a result that arrives after the page stops being live or changes gen", async () => {
    const { at, draws, getAnnotations } = setup();
    const onLink = vi.fn();
    const first = later<PdfAnnotation[]>();
    getAnnotations.mockImplementationOnce(() => first.promise);
    await act(async () => { at(1, { onLink }); });
    await act(async () => { at(1, { onLink, live: false }); });
    await act(async () => { first.resolve([{ subtype: "Link", rect: [0, 0, 10, 10], url: "https://stale.example/" }]); });
    await flush();
    expect(host.querySelector(".linkLayer")).toBeNull();
    // The dropped result was not kept: live again, the page reads its links a second time, and the layer appears only once
    // that read resolves. Kept, the late result would show at once with no second read.
    const again = later<PdfAnnotation[]>();
    getAnnotations.mockImplementationOnce(() => again.promise);
    await act(async () => { at(1, { onLink }); });
    await flush();
    expect(getAnnotations).toHaveBeenCalledTimes(2);
    expect(host.querySelector(".linkLayer")).toBeNull();
    await act(async () => { again.resolve([{ subtype: "Link", rect: [0, 0, 10, 10], url: "https://again.example/" }]); });
    await flush();
    await finishPicture(draws);
    expect(anchors().map((a) => a.title)).toEqual(["https://again.example/"]);

    const second = later<PdfAnnotation[]>();
    getAnnotations.mockImplementationOnce(() => second.promise);
    await act(async () => { at(1, { onLink, gen: 2 }); });
    await act(async () => { at(1, { onLink, gen: 3 }); });
    await flush();
    await act(async () => { second.resolve([{ subtype: "Link", rect: [0, 0, 10, 10], url: "https://stale.example/" }]); });
    await flush();
    await finishPicture(draws);
    expect(anchors().map((a) => a.title)).toEqual(["https://example.com/"]);
    // first, again, second (gen 2) and gen 3's own read. Kept, gen 2's late result would replace gen 3's links; `linksNow`
    // hides it, but the page would then read a fifth time.
    expect(getAnnotations).toHaveBeenCalledTimes(4);
  });
});

describe("PageView find marks", () => {
  // happy-dom lays nothing out, so measures are stubbed: every element's box is 1000 x 100 000 at the origin, and a range
  // in the span at row `i` of the text layer is at y = 10 i, ten pixels a character and ten tall. A mark's row is then
  // its `top` in percent times 100.
  beforeEach(() => {
    engine.layers.length = 0;
    engine.hold = false;
    engine.held.length = 0;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => ({ left: 0, top: 0, width: 1000, height: 100_000, right: 1000, bottom: 100_000, x: 0, y: 0 }) as DOMRect);
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
      const span = this.startContainer.parentElement!;
      const row = [...span.parentElement!.children].indexOf(span);
      const left = this.startOffset * 10, width = (this.endOffset - this.startOffset) * 10;
      return [{ left, top: row * 10, width, height: 10, right: left + width, bottom: row * 10 + 10 }] as unknown as DOMRectList;
    });
  });

  /** A page whose items are `strs`, each ending a line. */
  const lines = (...strs: string[]): PdfTextContent => ({ items: strs.map((str) => ({ str, hasEOL: true })), styles: {} });
  const ANY = { matchCase: false, wholeWord: false };
  const find = (query: string, current: number | null = null, opts = ANY): PageFind => ({ query, opts, current });
  const marks = () => [...host.querySelectorAll<HTMLElement>(".marksLayer > .mark")];
  const rows = () => marks().map((m) => Math.round(parseFloat(m.style.top) * 100));
  const currentRows = () => marks().filter((m) => m.classList.contains("current")).map((m) => Math.round(parseFloat(m.style.top) * 100));
  const kids = (el: Element) => [...el.children].map((c) => c.tagName.toLowerCase() + (c.className ? `.${c.className}` : ""));

  /** Draws the page with `content` and `f`, and lets the text layer render. */
  async function drawn(content: PdfTextContent, f: PageFind | null = find("needle"), o: Omit<At, "find"> = {}) {
    const s = setup();
    s.text.content = content;
    at(s, 1, f, o);
    await flush();
    s.draws[0]!.finish();
    await flush();
    return s;
  }
  const at = (s: ReturnType<typeof setup>, scale: number, f: PageFind | null | undefined, o: Omit<At, "find"> = {}) =>
    act(() => { s.at(scale, { ...o, find: f }); });

  it("draws no marks layer for no find, an empty query or one of only white space", async () => {
    const s = await drawn(lines("needle", "hay"), null);
    for (const f of [undefined, null, find(""), find(" \t ")]) {
      await at(s, 1, f);
      await flush();
      expect(s.el().querySelector(".marksLayer")).toBeNull();
      expect(kids(s.el())).toEqual(["canvas", "div.textLayer"]);
    }
    await at(s, 1, find("needle"));
    await flush();
    expect(rows()).toEqual([0]);
  });

  it("marks the hits once the text layer has rendered and not before, between the canvas and the text layer", async () => {
    engine.hold = true;
    const s = await drawn(lines("needle", "hay", "a needle"));
    expect(engine.layers).toHaveLength(1);
    expect(s.el().querySelectorAll(".textLayer span")).toHaveLength(3);
    expect(s.el().querySelector(".marksLayer")).toBeNull();
    engine.held[0]!();
    await flush();
    expect(rows()).toEqual([0, 2]);
    expect(kids(s.el())).toEqual(["canvas", "div.marksLayer", "div.textLayer"]);
  });

  it("marks the current match current and no other", async () => {
    const s = await drawn(lines("needle", "hay", "needle", "needle"), find("needle", 1));
    expect(rows()).toEqual([0, 2, 3]);
    expect(currentRows()).toEqual([2]);
    await at(s, 1, find("needle", null));
    await flush();
    expect(currentRows()).toEqual([]);
  });

  it("follows a change of find alone without a redraw or a second read of the text or the annotations", async () => {
    const s = await drawn(lines("needle", "hay", "Needle"), find("needle"), { onLink: () => {} });
    expect(rows()).toEqual([0, 2]);
    await at(s, 1, find("hay"), { onLink: () => {} });
    await flush();
    expect(rows()).toEqual([1]);
    await at(s, 1, find("needle", null, { matchCase: true, wholeWord: false }), { onLink: () => {} });
    await flush();
    expect(rows()).toEqual([0]);
    await at(s, 1, find("Needle", 0, { matchCase: true, wholeWord: false }), { onLink: () => {} });
    await flush();
    expect(currentRows()).toEqual([2]);
    expect(s.draws).toHaveLength(1);
    expect(s.getTextContent).toHaveBeenCalledTimes(1);
    expect(s.getAnnotations).toHaveBeenCalledTimes(1);
    expect(engine.layers).toHaveLength(1);
  });

  it("removes the marks when the page stops being live, and brings them back with the next draw", async () => {
    const s = await drawn(lines("needle"));
    expect(rows()).toEqual([0]);
    await at(s, 1, find("needle"), { live: false });
    await flush();
    expect(s.el().querySelector(".marksLayer")).toBeNull();
    await at(s, 1, find("needle"));
    await flush();
    expect(s.el().querySelector(".marksLayer")).toBeNull();
    s.draws[1]!.finish();
    await flush();
    expect(rows()).toEqual([0]);
  });

  it("removes the marks when a redraw fails, whether drawing the page or reading its text", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await drawn(lines("needle"));
    expect(rows()).toEqual([0]);
    await at(s, 2, find("needle"));
    await flush();
    s.draws[1]!.fail(new Error("broken page"));
    await flush();
    expect(s.el().querySelector(".marksLayer")).toBeNull();
    expect(s.el().querySelector(".page-error")).toBeTruthy();
    expect(s.el().querySelector(".page-text-unavailable")).toBeNull();

    await act(() => { s.el().querySelector("button")!.click(); });
    await flush();
    s.draws[2]!.finish();
    await flush();
    expect(rows()).toEqual([0]);
    s.getTextContent.mockRejectedValueOnce(new Error("broken text"));
    await at(s, 3, find("needle"));
    await flush();
    s.draws[3]!.finish();
    await flush();
    expect(s.drawn()).toBe(true);
    expect(s.el().querySelector(".marksLayer")).toBeNull();
  });

  it("labels unavailable text selection only when the drawn page’s text read fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = setup();
    const status = () => s.el().querySelector('[role="status"].page-text-unavailable');
    let fail!: (reason: Error) => void;
    const pending = new Promise<PdfTextContent>((_, reject) => { fail = reject; });
    s.getTextContent.mockReturnValueOnce(pending);
    await at(s, 1, find("needle"));
    await flush();
    s.draws[0]!.finish();
    await flush();
    expect(s.drawn()).toBe(true);
    expect(status()).toBeNull();

    fail(new Error("Private fixture text parser details"));
    await flush();
    expect(s.drawn()).toBe(true);
    expect(status()?.textContent).toBe("Text selection is unavailable on this page.");
    expect(s.el().textContent).not.toContain("Private fixture text parser details");
    expect(s.el().querySelector(".page-error")).toBeNull();
    expect(s.el().querySelector(".textLayer span")).toBeNull();
    expect(s.getTextContent).toHaveBeenCalledTimes(1);

    s.text.content = lines();
    await at(s, 2, find("needle"));
    expect(status()).toBeNull();
    await flush();
    s.draws[1]!.finish();
    await flush();
    expect(s.drawn()).toBe(true);
    expect(status()).toBeNull();
    expect(s.el().querySelector(".textLayer span")).toBeNull();
    expect(s.getTextContent).toHaveBeenCalledTimes(2);
  });

  it("does not show a replaced PDF’s late text failure on the current page", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = setup();
    let fail!: (reason: Error) => void;
    s.getTextContent.mockReturnValueOnce(new Promise<PdfTextContent>((_, reject) => { fail = reject; }));
    await at(s, 1, find("needle"));
    await flush();
    s.draws[0]!.finish();
    await flush();
    expect(s.getTextContent).toHaveBeenCalledTimes(1);

    const next = { ...s.doc };
    await at(s, 1, find("needle"), { doc: next, gen: 2 });
    await flush();
    fail(new Error("Old fictional PDF text failed"));
    await flush();
    expect(s.el().querySelector(".page-text-unavailable")).toBeNull();
    s.draws[1]!.finish();
    await flush();
    expect(s.drawn()).toBe(true);
    expect(s.el().querySelector(".page-text-unavailable")).toBeNull();
  });

  it("marks the new spans after a redraw", async () => {
    const s = await drawn(lines("needle", "hay", "needle"));
    expect(rows()).toEqual([0, 2]);
    s.text.content = lines("hay", "needle");
    await at(s, 2, find("needle"));
    await flush();
    s.draws[1]!.finish();
    await flush();
    expect(engine.layers).toHaveLength(2);
    expect(rows()).toEqual([1]);
    expect(s.el().querySelectorAll(".textLayer span")).toHaveLength(2);
  });

  it("takes the marks off a page as it turns or changes generation, and marks the new text layer once it is in", async () => {
    const s = await drawn(lines("needle"));
    expect(rows()).toEqual([0]);
    await at(s, 1, find("needle"), { rotation: 90 });
    expect(s.el().querySelector(".marksLayer")).toBeNull();
    await flush();
    expect(s.el().querySelector(".marksLayer")).toBeNull();
    s.draws[1]!.finish();
    await flush();
    expect(rows()).toEqual([0]);
    await at(s, 1, find("needle"), { rotation: 90, gen: 2 });
    expect(s.el().querySelector(".marksLayer")).toBeNull();
    await flush();
    s.draws[2]!.finish();
    await flush();
    expect(rows()).toEqual([0]);
  });

  it("never paints a frame with marks over a page whose picture or text layer is gone", async () => {
    const s = await drawn(lines("needle"));
    const seen: string[] = [];
    const look = (where: string) => {
      const el = s.el();
      if (el.querySelector(".marksLayer") && (!el.classList.contains("drawn") || !el.querySelector(".textLayer span"))) seen.push(where);
    };
    // Effects run after a paint: look at the page as it was painted, just before they run.
    options.requestAnimationFrame = (cb) => { setTimeout(() => { look("frame"); cb(); }, 0); };
    // A new generation: the page as rendered, before any effect.
    await act(() => { s.at(1, { find: find("needle"), gen: 2 }); look("new generation"); });
    await flush();
    s.draws[1]!.finish();
    await flush();
    expect(rows()).toEqual([0]);
    // A zoom keeps the picture up, and its redraw clears the text layer and reads the text again (held here).
    let release!: (c: PdfTextContent) => void;
    s.getTextContent.mockImplementationOnce(() => new Promise<PdfTextContent>((r) => { release = r; }));
    await at(s, 2, find("needle"), { gen: 2 });
    await flush();
    s.draws[2]!.finish();
    await flush();
    expect(s.drawn()).toBe(true);
    expect(s.el().querySelector(".marksLayer")).toBeNull();
    release(lines("needle"));
    await flush();
    expect(rows()).toEqual([0]);
    expect(seen).toEqual([]);
  });

  it("builds no text layer for a draw cancelled while the text is being read", async () => {
    const s = setup();
    let release!: (c: PdfTextContent) => void;
    s.getTextContent.mockImplementationOnce(() => new Promise<PdfTextContent>((r) => { release = r; }));
    await at(s, 1, find("needle"));
    await flush();
    s.draws[0]!.finish();
    await flush();
    expect(s.getTextContent).toHaveBeenCalledTimes(1);
    await at(s, 1, find("needle"), { live: false });
    await flush();
    release(lines("needle"));
    await flush();
    expect(engine.layers).toHaveLength(0);
    expect(s.el().querySelector(".textLayer")!.childNodes).toHaveLength(0);
    expect(s.el().querySelector(".marksLayer")).toBeNull();
  });

  it(`draws at most ${MAX_PAGE_MARKS} marks and keeps the current match among them when it lies beyond`, async () => {
    const many = Array.from({ length: MAX_PAGE_MARKS + 100 }, () => "a");
    await drawn(lines(...many), find("a", MAX_PAGE_MARKS + 50));
    expect(marks()).toHaveLength(MAX_PAGE_MARKS);
    expect(currentRows()).toEqual([MAX_PAGE_MARKS + 50]);
    expect(rows().filter((r) => r !== MAX_PAGE_MARKS + 50)).toEqual(Array.from({ length: MAX_PAGE_MARKS - 1 }, (_, i) => i));
    // Laying out 2,100 lines takes about 3 seconds on its own, more than the 5 second default allows while every
    // package's tests run at once.
  }, 30_000);
});
