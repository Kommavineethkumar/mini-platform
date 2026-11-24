// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { options, render } from "preact";
import { act } from "preact/test-utils";
import type { Rotation } from "../src/core";
import type { PdfAnnotation, PdfDocument, PdfPage, PdfViewport } from "../src/pdf";
import { PageView } from "../src/view/PageView";
import type { PageBox, Size } from "../src/view/layout";
import type { LinkTarget } from "../src/view/links";
import { RenderQueue } from "../src/view/renderQueue";

vi.mock("../src/pdf", () => ({
  loadPdfEngine: async () => ({ TextLayer: class { render() { return Promise.resolve(); } cancel() {} } }),
}));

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
    streamTextContent: () => ({}) as ReadableStream,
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
  return { doc, draws, size, getAnnotations };
}

interface At { rotation?: Rotation; gen?: number; doc?: PdfDocument; live?: boolean; shape?: Size; onLink?(t: LinkTarget): void }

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
  const { doc, draws, size, getAnnotations } = slowDoc(rotate);
  const queue = new RenderQueue();
  /** Lays the page out at `scale`; `shape` stands in for the page's own size, as the layout does before it is reported. */
  const at = (scale: number, o: At = {}) => {
    const rotation = o.rotation ?? 0;
    const own = o.shape ?? size;
    const swap = rotation === 90 || rotation === 270;
    const w = (swap ? own.h : own.w) * scale, h = (swap ? own.w : own.h) * scale;
    const box: PageBox = { page: 1, row: 0, x: 0, y: 0, w, h, scale };
    render(<PageView doc={o.doc ?? doc} box={box} rotation={rotation} live={o.live ?? true} label="1" queue={queue}
      gen={o.gen ?? 1} priority={0} onSize={() => {}} onLink={o.onLink} />, host);
  };
  const el = () => host.querySelector(".page")!;
  const canvas = () => visible()!;
  const cssSize = () => [canvas().style.width, canvas().style.height];
  return { at, el, canvas, drawn: isDrawn, draws, size, drawImage, cssSize, getAnnotations };
}

describe("PageView", () => {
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
    const { at, el, canvas, drawn, draws } = setup();
    at(1);
    await flush();
    draws[0]!.finish();
    await flush();
    expect(drawn()).toBe(true);

    await act(async () => { at(2); });
    await flush();
    const detached = draws[1]!.canvas;
    draws[1]!.fail(new Error("broken page"));
    await flush();
    expect(el().querySelector(".page-error")).not.toBeNull();
    expect(drawn()).toBe(false);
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
    expect(retry).not.toBeNull();

    await act(async () => { retry!.click(); });
    await flush();
    expect(el().querySelector(".page-error")).toBeNull();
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

  it("with onLink, reads annotations once and draws the links after the text layer; a click reports the target", async () => {
    const { at, el, getAnnotations } = setup();
    const onLink = vi.fn();
    await act(async () => { at(1, { onLink }); });
    await flush();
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
    const { at, getAnnotations } = setup();
    const onLink = vi.fn();
    await act(async () => { at(1, { onLink }); });
    await flush();
    await act(async () => { at(2.5, { onLink }); });
    await flush();
    expect(boxOf(anchors()[0]!)).toEqual(["10%", "60%", "50%", "20%"]);
    // Turned 90° clockwise the page is 150 × 100: x' = y, y' = x.
    await act(async () => { at(2.5, { onLink, rotation: 90 }); });
    await flush();
    expect(boxOf(anchors()[0]!)).toEqual(["20%", "10%", "20%", "50%"]);
    // 180°: x' = w - x, y' = y.
    await act(async () => { at(1, { onLink, rotation: 180 }); });
    await flush();
    expect(boxOf(anchors()[0]!)).toEqual(["40%", "20%", "50%", "20%"]);
    // 270°: x' = h - y, y' = w - x, so the corners come back reversed.
    await act(async () => { at(1, { onLink, rotation: 270 }); });
    await flush();
    expect(boxOf(anchors()[0]!)).toEqual(["60%", "40%", "20%", "50%"]);
    expect(getAnnotations).toHaveBeenCalledTimes(1);

    await act(async () => { at(1, { onLink, gen: 2 }); });
    await flush();
    expect(getAnnotations).toHaveBeenCalledTimes(2);
    expect(anchors()).toHaveLength(1);
  });

  it("adds the page's own /Rotate to the reader's rotation", async () => {
    const { at, getAnnotations } = setup(90);
    const onLink = vi.fn();
    // /Rotate 90, reader 0: total 90, the page shows 150 × 100 and x' = y, y' = x. [10, 30, 60, 60] has corners (30, 10)
    // and (60, 60): 30/150 = 20% in, 10/100 = 10% down, 30/150 = 20% wide, 50/100 = 50% tall. Without /Rotate it would be
    // the upright box, 10% 60% 50% 20%.
    await act(async () => { at(1, { onLink }); });
    await flush();
    expect(boxOf(anchors()[0]!)).toEqual(["20%", "10%", "20%", "50%"]);
    // /Rotate 90, reader 90: total 180, 100 × 150 and x' = w - x, y' = y: corners (90, 30) and (40, 60), so 40% in, 20% down,
    // 50% wide, 20% tall. Without /Rotate it would be the 90° box above.
    await act(async () => { at(1, { onLink, rotation: 90 }); });
    await flush();
    expect(boxOf(anchors()[0]!)).toEqual(["40%", "20%", "50%", "20%"]);
    expect(getAnnotations).toHaveBeenCalledTimes(1);
  });

  it("shows the links only while the page is live, and brings them back without reading them again", async () => {
    const { at, getAnnotations } = setup();
    const onLink = vi.fn();
    await act(async () => { at(1, { onLink }); });
    await flush();
    expect(host.querySelector(".linkLayer")).not.toBeNull();
    await act(async () => { at(1, { onLink, live: false }); });
    await flush();
    expect(host.querySelector(".linkLayer")).toBeNull();
    await act(async () => { at(1, { onLink }); });
    await flush();
    expect(host.querySelector(".linkLayer")).not.toBeNull();
    expect(anchors()).toHaveLength(1);
    expect(getAnnotations).toHaveBeenCalledTimes(1);
  });

  it("reports a click to the newest onLink", async () => {
    const { at, getAnnotations } = setup();
    const a = vi.fn();
    const b = vi.fn();
    await act(async () => { at(1, { onLink: a }); });
    await flush();
    await act(async () => { at(1, { onLink: b }); });
    await flush();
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

  it("does not read annotations while the page is not live", async () => {
    const { at, getAnnotations } = setup();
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
    const { at, getAnnotations } = setup();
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
    expect(anchors().map((a) => a.title)).toEqual(["https://again.example/"]);

    const second = later<PdfAnnotation[]>();
    getAnnotations.mockImplementationOnce(() => second.promise);
    await act(async () => { at(1, { onLink, gen: 2 }); });
    await act(async () => { at(1, { onLink, gen: 3 }); });
    await flush();
    await act(async () => { second.resolve([{ subtype: "Link", rect: [0, 0, 10, 10], url: "https://stale.example/" }]); });
    await flush();
    expect(anchors().map((a) => a.title)).toEqual(["https://example.com/"]);
    // first, again, second (gen 2) and gen 3's own read. Kept, gen 2's late result would replace gen 3's links; `linksNow`
    // hides it, but the page would then read a fifth time.
    expect(getAnnotations).toHaveBeenCalledTimes(4);
  });
});
