// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Rotation } from "../src/core";
import type { PdfDocument, PdfPage, PdfViewport } from "../src/pdf";
import { PageView } from "../src/view/PageView";
import type { PageBox } from "../src/view/layout";
import { RenderQueue } from "../src/view/renderQueue";

vi.mock("../src/pdf", () => ({
  loadPdfEngine: async () => ({ TextLayer: class { render() { return Promise.resolve(); } cancel() {} } }),
}));

const host = document.createElement("div");
document.body.append(host);
afterEach(() => { render(null, host); vi.restoreAllMocks(); });

/** Settles the queue and the job's awaits; `check` runs after every step, so an invariant is held throughout, not only at the end. */
const flush = (check?: () => void) => act(async () => {
  for (let i = 0; i < 5; i++) { await new Promise((r) => setTimeout(r, 0)); check?.(); }
});

interface Draw { scale: number; canvas: HTMLCanvasElement; finish(): void; fail(e: unknown): void; cancelled: boolean }

/** A one-page document whose draws finish (or fail) only when the test says so; `size` is its page's size at scale 1. */
function slowDoc() {
  const draws: Draw[] = [];
  const size = { w: 100, h: 150 };
  const page = {
    pageNumber: 1, rotate: 0,
    getViewport: ({ scale, rotation = 0 }: { scale: number; rotation?: number }): PdfViewport => {
      const swap = rotation === 90 || rotation === 270;
      return { width: (swap ? size.h : size.w) * scale, height: (swap ? size.w : size.h) * scale, scale, rotation };
    },
    streamTextContent: () => ({}) as ReadableStream,
    render: ({ canvasContext, viewport }: { canvasContext: { canvas: HTMLCanvasElement }; viewport: PdfViewport }) => {
      let finish!: () => void, fail!: (e: unknown) => void;
      const promise = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; });
      const draw: Draw = { scale: viewport.scale, canvas: canvasContext.canvas, finish, fail, cancelled: false };
      draws.push(draw);
      return { promise, cancel() { draw.cancelled = true; fail({ name: "RenderingCancelledException" }); } };
    },
  } as unknown as PdfPage;
  const doc = { numPages: 1, getPage: async () => page } as unknown as PdfDocument;
  return { doc, draws, size };
}

/** Real `PageView` and `RenderQueue` over `slowDoc`, with a 2d context stub that knows its canvas and records copies. */
function setup() {
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return { canvas: this, drawImage } as never;
  });
  const { doc, draws, size } = slowDoc();
  const queue = new RenderQueue();
  const at = (scale: number, rotation: Rotation = 0) => {
    const swap = rotation === 90 || rotation === 270;
    const w = (swap ? size.h : size.w) * scale, h = (swap ? size.w : size.h) * scale;
    const box: PageBox = { page: 1, row: 0, x: 0, y: 0, w, h, scale };
    render(<PageView doc={doc} box={box} rotation={rotation} live label="1" queue={queue} gen={1} priority={0} onSize={() => {}} />, host);
  };
  const el = () => host.querySelector(".page")!;
  const canvas = () => host.querySelector("canvas")!;
  const drawn = () => el().classList.contains("drawn");
  /** Rule 1: never `drawn` over an empty visible canvas. */
  const neverDrawnOverEmpty = () => { if (drawn()) expect(canvas().width).toBeGreaterThan(0); };
  return { at, el, canvas, drawn, draws, size, drawImage, neverDrawnOverEmpty };
}

describe("PageView", () => {
  it("is never marked drawn over an empty canvas, from the first draw through a redraw", async () => {
    const { at, canvas, drawn, draws, neverDrawnOverEmpty } = setup();

    at(1);
    neverDrawnOverEmpty();
    await flush(neverDrawnOverEmpty);
    expect(draws.map((d) => d.scale)).toEqual([1]);
    expect(drawn()).toBe(false);
    draws[0]!.finish();
    await flush(neverDrawnOverEmpty);
    expect(drawn()).toBe(true);
    expect(canvas().width).toBe(100);

    // A relayout at a new scale: the old picture stays until the new one replaces it, and the canvas is never empty meanwhile.
    await act(async () => { at(2); });
    neverDrawnOverEmpty();
    await flush(neverDrawnOverEmpty);
    expect(draws.map((d) => d.scale)).toEqual([1, 2]);
    draws[1]!.finish();
    await flush(neverDrawnOverEmpty);
    expect(drawn()).toBe(true);
    expect(canvas().width).toBe(200);
  });

  it("keeps the old picture through a redraw at a new scale and swaps in the new one in one turn", async () => {
    const { at, canvas, drawn, draws, drawImage } = setup();
    at(1);
    await flush();
    draws[0]!.finish();
    await flush();
    expect(drawn()).toBe(true);
    expect(drawImage).toHaveBeenCalledTimes(1);
    drawImage.mockClear();

    await act(async () => { at(2); });
    expect(drawn()).toBe(true); // from the moment the layout changes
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

    await act(async () => { at(1, 90); });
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
});
