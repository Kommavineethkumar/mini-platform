// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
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

const flush = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });

/** A one-page document whose draws finish only when the test says so. */
function slowDoc() {
  const draws: Array<{ scale: number; finish(): void }> = [];
  const page = {
    pageNumber: 1, rotate: 0,
    getViewport: ({ scale, rotation = 0 }: { scale: number; rotation?: number }): PdfViewport => ({ width: 100 * scale, height: 150 * scale, scale, rotation }),
    streamTextContent: () => ({}) as ReadableStream,
    render: ({ viewport }: { viewport: PdfViewport }) => {
      let finish!: () => void;
      const promise = new Promise<void>((resolve) => { finish = resolve; });
      draws.push({ scale: viewport.scale, finish });
      return { promise, cancel() {} };
    },
  } as unknown as PdfPage;
  const doc = { numPages: 1, getPage: async () => page } as unknown as PdfDocument;
  return { doc, draws };
}

describe("PageView", () => {
  it("is not marked drawn while a redraw has cleared its canvas", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
    const { doc, draws } = slowDoc();
    const queue = new RenderQueue();
    const at = (scale: number) => {
      const box: PageBox = { page: 1, row: 0, x: 0, y: 0, w: 100 * scale, h: 150 * scale, scale };
      render(<PageView doc={doc} box={box} rotation={0} live label="1" queue={queue} gen={1} priority={0} onSize={() => {}} />, host);
    };
    const el = () => host.querySelector(".page")!;
    const canvas = () => host.querySelector("canvas")!;

    at(1);
    await flush();
    expect(draws.map((d) => d.scale)).toEqual([1]);
    draws[0]!.finish();
    await flush();
    expect(el().classList.contains("drawn")).toBe(true);
    expect(canvas().width).toBe(100);

    // A relayout at a new scale: the new job resizes the canvas, which wipes the picture it held.
    await act(async () => { at(2); });
    await flush();
    expect(draws.map((d) => d.scale)).toEqual([1, 2]);
    expect(canvas().width).toBe(200);
    expect(el().classList.contains("drawn")).toBe(false);

    draws[1]!.finish();
    await flush();
    expect(el().classList.contains("drawn")).toBe(true);
  });
});
