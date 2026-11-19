// The page view: PDF pages as canvases with a selectable text layer, drawn only near the viewport and released when far
// away (a 300-page book must not keep 300 canvases). The canvas is left untouched by CSS in Light mode; Dark, Sepia and HDR
// are CSS filters on the already drawn canvas (no re-render), exactly the trick of the original viewer.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { loadPdfEngine, type PdfDocument, type PdfRenderTask } from "./pdf";

interface Size { w: number; h: number }

function PageSlot({ doc, n, scale, size, near, onSize }: { doc: PdfDocument; n: number; scale: number; size: Size; near: boolean; onSize: (n: number, s: Size) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current, text = textRef.current;
    if (!canvas || !text) return;
    if (!near) { canvas.width = 0; canvas.height = 0; text.replaceChildren(); setDrawn(false); return; }
    let cancelled = false;
    let task: PdfRenderTask | undefined;
    let layer: { cancel(): void } | undefined;
    (async () => {
      try {
        const page = await doc.getPage(n);
        if (cancelled) return;
        const viewport = page.getViewport({ scale });
        onSize(n, { w: viewport.width / scale, h: viewport.height / scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        task = page.render({ canvasContext: ctx, viewport, ...(dpr !== 1 ? { transform: [dpr, 0, 0, dpr, 0, 0] } : {}) });
        await task.promise;
        if (cancelled) return;
        setDrawn(true);
        text.replaceChildren();
        const { TextLayer } = await loadPdfEngine(); // already loaded: a page exists only once the engine opened its document
        if (cancelled) return;
        const tl = new TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport });
        layer = tl;
        await tl.render();
      } catch (e) {
        if ((e as { name?: string })?.name !== "RenderingCancelledException" && !cancelled) console.warn(`reader: page ${n} failed`, e);
      }
    })();
    return () => { cancelled = true; task?.cancel(); layer?.cancel(); };
  }, [doc, n, scale, near]);

  return (
    <div class={`page${drawn ? " drawn" : ""}`} data-page={n} role="group" aria-label={`Page ${n}`} style={{ width: `${size.w * scale}px`, height: `${size.h * scale}px`, "--scale-factor": scale } as never}>
      <canvas ref={canvasRef} role="img" aria-label={`Page ${n} of the PDF as an image. Switch to the reading view for text.`} />
      <div class="textLayer" ref={textRef} />
    </div>
  );
}

export interface PageListProps {
  doc: PdfDocument;
  pages: number;
  /** Width available for a page at scale 1 fit; the page is fit to this and then multiplied by `zoom`. */
  fitWidth: number;
  zoom: number;
  scroller: { current: HTMLElement | null };
}

export function PageList({ doc, pages, fitWidth, zoom, scroller }: PageListProps) {
  const [sizes, setSizes] = useState<Map<number, Size>>(new Map());
  const [near, setNear] = useState<Set<number>>(new Set([1, 2]));
  const first = sizes.get(1) ?? { w: 612, h: 792 };
  const scale = Math.max(0.1, (fitWidth / first.w) * zoom);
  const hostRef = useRef<HTMLDivElement>(null);

  // Reset when the document changes.
  useEffect(() => { setSizes(new Map()); setNear(new Set([1, 2])); }, [doc]);

  const onSize = useMemo(() => (n: number, s: Size) => setSizes((m) => {
    const prev = m.get(n);
    if (prev && Math.abs(prev.w - s.w) < 0.5 && Math.abs(prev.h - s.h) < 0.5) return m;
    return new Map(m).set(n, s);
  }), []);

  useEffect(() => {
    const host = hostRef.current, root = scroller.current;
    if (!host || !root || !("IntersectionObserver" in window)) { setNear(new Set(Array.from({ length: Math.min(pages, 6) }, (_, i) => i + 1))); return; }
    const io = new IntersectionObserver((entries) => {
      setNear((prev) => {
        const next = new Set(prev);
        for (const e of entries) {
          const n = Number((e.target as HTMLElement).dataset.page);
          if (e.isIntersecting) next.add(n); else next.delete(n);
        }
        return next.size === prev.size && [...next].every((n) => prev.has(n)) ? prev : next;
      });
    }, { root, rootMargin: "120% 0px" });
    host.querySelectorAll(".page").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [pages, doc, scale]);

  return (
    <div class="pages" ref={hostRef} data-mini-region="off">
      {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
        <PageSlot key={n} doc={doc} n={n} scale={scale} size={sizes.get(n) ?? first} near={near.has(n)} onSize={onSize} />
      ))}
    </div>
  );
}

/** Scroll position -> page number: the last page whose top is above a line a quarter down the viewport. */
export function pageAt(scroller: HTMLElement): number {
  const pages = scroller.querySelectorAll<HTMLElement>(".page");
  if (!pages.length) return 1;
  const line = scroller.getBoundingClientRect().top + Math.min(160, scroller.clientHeight * 0.3);
  let page = 1;
  for (const p of pages) {
    if (p.getBoundingClientRect().top > line) break;
    page = Number(p.dataset.page) || page;
  }
  return page;
}
