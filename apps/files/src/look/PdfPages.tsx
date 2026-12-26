// Quick look (Labs): a PDF as pages to scroll through. A page is drawn when it comes near, and let go when it is far, so a long one
// takes no more room than a short one.
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { EmptyPanel, useScrollEdges } from "@mini/kit";
import type { PdfDocument } from "../../../reader/src/pdf";
import { draw } from "../pdfpages/read";
import { nameOf, type LookItem } from "./item";
import { holdPdf, pdfWhy } from "./pdfs";

/** Wider than this a page is harder to read, not easier. */
const WIDEST = 860;

/** One drawing at a time, the page asked for last first. */
let line: Promise<unknown> = Promise.resolve();
const inTurn = (work: () => Promise<void>) => { line = line.then(work, work).catch(() => {}); };

function Page({ doc, at, width, shape }: { doc: PdfDocument; at: number; width: number; shape: number }) {
  const root = useRef<HTMLDivElement>(null), [near, setNear] = useState(() => typeof IntersectionObserver !== "function"), [own, setOwn] = useState(shape), [bad, setBad] = useState(false);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver !== "function") return;
    const seen = new IntersectionObserver((all) => setNear(all.at(-1)?.isIntersecting ?? false), { root: el.closest(".look-pages"), rootMargin: "900px 0px" });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    if (!near || !width) return;
    let live = true, mine: HTMLCanvasElement | undefined;
    inTurn(async () => {
      if (!live) return;
      try {
        const dense = Math.min(2.5, globalThis.devicePixelRatio || 1), { canvas, page } = await draw(doc, at, width * dense * Math.max(1, 1 / own));
        page.cleanup();
        if (!live) { canvas.width = canvas.height = 0; return; }
        mine = canvas;
        setOwn(canvas.width / canvas.height);
        root.current?.replaceChildren(canvas);
      } catch { if (live) setBad(true); }
    });
    return () => { live = false; mine?.remove(); if (mine) mine.width = mine.height = 0; };
  }, [near, width, doc]);
  return <div class="look-page" data-page={at + 1} style={{ aspectRatio: String(own) }}><div ref={root} class="look-paper" role="img" aria-label={`Page ${at + 1}`} />{bad && <p>This page could not be drawn.</p>}</div>;
}

export function PdfPages({ item }: { item: LookItem }): JSX.Element {
  const [doc, setDoc] = useState<PdfDocument>(), [shape, setShape] = useState(210 / 297), [why, setWhy] = useState(""), [width, setWidth] = useState(0), [at, setAt] = useState(1);
  const scroller = useRef<HTMLElement>(null);
  useEffect(() => {
    let live = true;
    const held = holdPdf(item.path, item.size, item.mtime, mini.context?.workspace);
    held.doc.then(async (next) => { const v = (await next.getPage(1)).getViewport({ scale: 1 }); if (live) { setShape(v.width / v.height || 210 / 297); setDoc(next); } }).catch((e) => { if (live) setWhy(pdfWhy(e)); });
    return () => { live = false; held.free(); };
  }, []);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    // In steps, so a window being drawn larger does not draw every page again and again.
    const look = () => setWidth((was) => { const next = Math.min(WIDEST, el.clientWidth - 48); return Math.abs(next - was) < 24 ? was : Math.max(120, next); });
    look();
    const seen = new ResizeObserver(look);
    seen.observe(el);
    return () => seen.disconnect();
  }, [!!doc]);
  useScrollEdges(scroller, doc?.numPages ?? 0);
  if (why) return <EmptyPanel fill icon="doc" title="This PDF can't be shown" body={why} announce />;
  if (!doc) return <EmptyPanel fill kind="loading" title={`Reading ${nameOf(item.path)}`} />;
  const pages = doc.numPages;
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const line = el.scrollTop + el.clientHeight * 0.4;
    let now = 1;
    for (const page of el.querySelectorAll<HTMLElement>(".look-page")) { if (page.offsetTop > line) break; now = Number(page.dataset.page); }
    setAt(now);
  };
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
  return <><section ref={scroller} class="look-pages mini-scroll-fade" data-scroll tabIndex={0} aria-label={`Pages of ${nameOf(item.path)}`} onScroll={onScroll} style={{ "--page": `${Math.min(WIDEST, width || WIDEST)}px` }}>
    {Array.from({ length: pages }, (_, i) => <Page key={i} doc={doc} at={i} width={width} shape={shape} />)}
  </section>{pages > 1 && <span class="look-pill" role="status">Page {at} of {pages}</span>}</>;
}
