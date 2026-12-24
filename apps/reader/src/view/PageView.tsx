// One PDF page: a canvas with a selectable text layer on top, drawn through the shared render queue. No filter touches the
// canvas in Light mode; Dark, Sepia and HDR are CSS filters on the already drawn canvas (no re-render). A page that
// stops being live gives its canvas back (`width = 0`), so a 300-page book never holds 300 canvases. Find hits are marked
// over the picture from the same text items the text layer was built from.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { Rotation } from "../core";
import { loadPdfEngine, pageItemsOf, type PageItems, type PdfDocument, type PdfPage, type PdfRenderTask } from "../pdf";
import { findInItems, type FindOptions } from "./find";
import type { PageBox, Size } from "./layout";
import { LinkLayer, type LinkBox } from "./LinkLayer";
import { linksOf, type LinkTarget, type PageLink, type Rect } from "./links";
import type { Passage } from "../labs/passage";
import { MarksLayer, marksFor, passageMarks, type MarkRect } from "./MarksLayer";
import { outputScale, type RenderJob, type RenderQueue } from "./renderQueue";

/** What find marks on a page: the query and options, and the ordinal of the match the reader is on here, if any. */
export interface PageFind { query: string; opts: FindOptions; current: number | null;
  /** One passage to light instead of a query's matches (the Labs tools). */
  passage?: Passage }

/** A page as it is drawn now, for something laid over it that has to find its text (reviewMarks/PageMarks.tsx). */
export interface DrawnPage {
  page: number;
  /** The page's box in px. */
  height: number;
  el(): HTMLElement | null;
  /** The text layer's items and its span for each; null until it is there, or when it cannot be. */
  text: { items: PageItems; divs: readonly HTMLElement[] } | null;
  /** The text could not be prepared: `text` will not come. */
  textless: boolean;
}

export interface PageViewProps {
  doc: PdfDocument;
  box: PageBox;
  rotation: Rotation;
  live: boolean;
  label: string;
  queue: RenderQueue;
  gen: number;
  /** Queue priority while the page waits to be drawn: its distance in pages from the page at the pane's centre. */
  priority: number;
  onSize(page: number, size: Size): void;
  /** Follows one of the page's links. Without it the page never reads its annotations and draws no link layer. */
  onLink?(t: LinkTarget): void;
  /** Hits to mark on the page. Absent, null, or a query of only white space: no marks. */
  find?: PageFind | null;
  /** What this page's draws are called in the queue, so the same page can be on screen twice. "page" unless given. */
  slot?: string;
  /** Laid over the page's picture and text, under its links, while they show. */
  over?: (drawn: DrawnPage) => ComponentChildren;
  /** Something laid over the page shows the form's boxes (fill/): their contents are left out of the picture. */
  boxesApart?: boolean;
}

/** A page's links for one document generation; `page` is null when its annotations could not be read (no links). */
interface Links { doc: PdfDocument; gen: number; attempt: number; page: PdfPage | null; links: PageLink[] }

/** The drawn text layer of one document generation: the items it was built from and its span for each. */
interface TextItems { doc: PdfDocument; gen: number; items: PageItems; divs: readonly HTMLElement[] }

const NO_MARKS: MarkRect[] = [];

/** Boxes in percent of the page box, from a scale-1 viewport at the page's total rotation: they hold at any zoom and
 *  through a gesture preview, and a rotation only rebuilds them. The corners are reordered, as rotation may flip them. */
function linkBoxes(page: PdfPage, rotation: Rotation): (r: Rect) => LinkBox {
  const vp = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
  return (r) => {
    const [x1, y1, x2, y2] = vp.convertToViewportRectangle(r);
    const left = Math.min(x1, x2), top = Math.min(y1, y2);
    return { left: (left * 100) / vp.width, top: (top * 100) / vp.height,
      width: (Math.abs(x2 - x1) * 100) / vp.width, height: (Math.abs(y2 - y1) * 100) / vp.height };
  };
}

/** The page box's position and size from the layout, plus the scale the text layer reads. */
export function boxStyle(box: PageBox): Record<string, string | number> {
  return { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px`, "--scale-factor": box.scale };
}

const isCancellation = (e: unknown): boolean => (e as { name?: string } | null)?.name === "RenderingCancelledException";

/** What the visible canvas holds: a picture of which page, document and rotation, drawn at which scale, its shape, and
 *  its size in CSS pixels (the bitmap's size over the output scale it was drawn with). */
interface Picture { doc: PdfDocument; gen: number; page: number; rotation: Rotation; scale: number; aspect: number; css: Size }

/** How far a box's aspect ratio may stray from its picture's and still show it stretched. Both sides are unrounded
 *  (the viewport's size and the layout's box), so this only has to absorb float error, not the canvas's whole pixels. */
const ASPECT_TOLERANCE = 0.01;

/** The picture is of this page, of this document, at this rotation (at any scale). */
const isOf = (p: Picture | null, doc: PdfDocument, gen: number, page: number, rotation: Rotation): p is Picture =>
  !!p && p.doc === doc && p.gen === gen && p.page === page && p.rotation === rotation;

/** Stretched to fill `box`, the picture keeps its shape within ASPECT_TOLERANCE. */
const fitsShape = (p: Picture, box: PageBox): boolean =>
  box.w > 0 && box.h > 0 && Math.abs(box.w / box.h / p.aspect - 1) <= ASPECT_TOLERANCE;

export function PageView({ doc, box, rotation, live, label, queue, gen, priority, onSize, onLink, find, slot = "page", over, boxesApart = false }: PageViewProps) {
  const n = box.page;
  const scale = box.scale;
  const pageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  /** What the visible canvas holds; the ref is the same value for the render job, which must read it as it is now. */
  const [picture, setPicture] = useState<Picture | null>(null);
  const pictureRef = useRef<Picture | null>(null);
  const hold = (p: Picture | null) => { pictureRef.current = p; setPicture(p); };
  const boxRef = useRef(box);
  boxRef.current = box;
  // Shown when the canvas holds this page at this rotation and the picture's shape fits the box, at any scale: the
  // current picture, or one a redraw keeps meanwhile. The same test the job uses to keep a picture, so a page is never
  // hidden over a picture the job would keep. Derived from the layout, so a rotation or a new shape hides the picture in
  // the very render that changes the box; a stand-in box of another shape shows it once the page's own size lands.
  const drawn = isOf(picture, doc, gen, n, rotation) && fitsShape(picture, box);
  // The current picture is shown at the size it was drawn for, so at an uncapped output scale each bitmap pixel lands on
  // one device pixel (the box may be up to a pixel wider: page background); a kept picture is stretched to fill the box.
  const canvasStyle = drawn && picture.scale === scale
    ? { width: `${picture.css.w}px`, height: `${picture.css.h}px` }
    : { width: "100%", height: "100%" };
  const [failed, setFailed] = useState(false);
  const [textFailure, setTextFailure] = useState<Picture | null>(null);
  const textFailureId = useId();
  const textUnavailable = live && drawn && picture === textFailure && picture.scale === scale;
  const [attempt, setAttempt] = useState(0);
  /** The job this page has asked for and that has not started yet, so a priority change can move it in the queue. */
  const waiting = useRef<RenderJob | null>(null);
  const priorityRef = useRef(priority);
  priorityRef.current = priority;
  const onSizeRef = useRef(onSize);
  onSizeRef.current = onSize;
  const onLinkRef = useRef(onLink);
  onLinkRef.current = onLink;
  const wantsLinks = onLink !== undefined;
  const [links, setLinks] = useState<Links | null>(null);
  const linksNow = links !== null && links.doc === doc && links.gen === gen ? links : null;
  const toBox = useMemo(() => (linksNow?.page ? linkBoxes(linksNow.page, rotation) : null), [linksNow, rotation]);
  const follow = useMemo(() => (t: LinkTarget) => onLinkRef.current?.(t), []);

  // Find marks: the matches of the drawn text layer's items, measured over its spans. Matches are worked out again only
  // for new items, a new query or new options; a new `current` only measures again. None of it redraws or reads the page.
  const [textItems, setTextItems] = useState<TextItems | null>(null);
  const textNow = textItems !== null && textItems.doc === doc && textItems.gen === gen ? textItems : null;
  const query = find?.query ?? "";
  const findOn = query.trim() !== "";
  const matchCase = find?.opts.matchCase === true, wholeWord = find?.opts.wholeWord === true;
  const current = find?.current ?? null;
  const passage = find?.passage;
  const matches = useMemo(() => (textNow && findOn ? findInItems(textNow.items, query, { matchCase, wholeWord }) : null),
    [textNow, findOn, query, matchCase, wholeWord]);
  const [marks, setMarks] = useState<MarkRect[]>(NO_MARKS);
  // Measured before the paint, so no frame shows marks for text that has gone (a redraw clearing the text layer, a new
  // generation) or for an earlier `current`: once painted, the marks are those of the props.
  useLayoutEffect(() => {
    const el = pageRef.current;
    setMarks(passage && textNow && el ? passageMarks(textNow.divs, textNow.items, passage, el)
      : matches && matches.length > 0 && textNow && el ? marksFor(textNow.divs, matches, current, el) : NO_MARKS);
  }, [matches, textNow, current, passage]);
  // Only over the picture they were measured on: a turn, or a picture given up for a redraw, takes them off with it.
  const shownMarks = live && !failed && drawn ? marks : NO_MARKS;

  // The page's size at scale 1 (its own /Rotate applied, the person's rotation not), whether or not it is drawn.
  const sized = useRef<{ doc: PdfDocument; gen: number; page: number } | null>(null);
  const reportSize = (page: PdfPage) => {
    const old = sized.current;
    if (old?.doc === doc && old.gen === gen && old.page === n) return;
    const v = page.getViewport({ scale: 1 });
    sized.current = { doc, gen, page: n };
    onSizeRef.current(n, { w: v.width, h: v.height });
  };
  useEffect(() => {
    let stale = false;
    void doc.getPage(n).then((page) => {
      if (!stale) reportSize(page);
    }).catch(() => { /* the render job can still learn the dimensions when the page becomes readable */ });
    return () => { stale = true; };
  }, [doc, n, gen]);

  // The page's links, read once per document generation while live and only when someone follows them. A result that
  // lands after the page leaves, stops being live or changes generation is dropped. Retry a failed annotation read only
  // when the person explicitly retries the page; a successful read (including an empty one) stays cached.
  const haveLinks = linksNow !== null && (linksNow.page !== null || linksNow.attempt === attempt);
  useEffect(() => {
    if (!wantsLinks || !live || haveLinks) return;
    let stale = false;
    const keep = (page: PdfPage | null, list: PageLink[]) => { if (!stale) setLinks({ doc, gen, attempt, page, links: list }); };
    doc.getPage(n)
      .then(async (page) => keep(page, linksOf(await page.getAnnotations())))
      .catch(() => keep(null, []));
    return () => { stale = true; };
  }, [doc, n, gen, live, wantsLinks, haveLinks, attempt]);

  // Draw while live; a new scale, rotation, document generation or retry cancels the old job and asks again.
  useEffect(() => {
    const canvas = canvasRef.current, text = textRef.current;
    if (!canvas || !text) return;
    const key = `${slot}:${n}`;
    /** Give the visible canvas up: no picture, no memory. */
    const clear = () => { canvas.width = 0; canvas.height = 0; hold(null); };
    if (!live) {
      clear();
      text.replaceChildren();
      setTextItems(null);
      setFailed(false);
      setTextFailure(null);
      return;
    }
    let cancelled = false;
    let task: PdfRenderTask | undefined;
    let layer: { cancel(): void } | undefined;
    /** The canvas this job draws on, off screen, until its picture is copied to the visible one. */
    let detached: HTMLCanvasElement | undefined;
    const release = () => {
      if (!detached) return;
      detached.width = 0; detached.height = 0;
      detached = undefined;
    };
    const stop = () => {
      cancelled = true;
      task?.cancel();
      layer?.cancel();
      release();
    };
    const job: RenderJob = {
      key,
      priority: priorityRef.current,
      cancel: stop,
      run: async () => {
        if (waiting.current === job) waiting.current = null;
        if (cancelled) return;
        setFailed(false);
        setTextFailure(null);
        let pictured: Picture | null = null;
        try {
          const page = await doc.getPage(n);
          if (cancelled) return;
          reportSize(page);
          if (cancelled) return;
          const viewport = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 });
          const out = outputScale(viewport.width, viewport.height, window.devicePixelRatio || 1);
          // A picture of this page at this rotation whose shape fits the new box stays on screen, stretched by CSS, until
          // this draw replaces it; any other (none yet, other rotation or shape, earlier document) is given up now.
          const kept = pictureRef.current;
          if (!isOf(kept, doc, gen, n, rotation) || !fitsShape(kept, boxRef.current)) clear();
          // One path for a first draw and a redraw: paint off screen, then show. pdf.js no longer paints progressively
          // onto the visible canvas, which was hidden until done anyway.
          const off = document.createElement("canvas");
          detached = off;
          off.width = Math.floor(viewport.width * out);
          off.height = Math.floor(viewport.height * out);
          const offCtx = off.getContext("2d");
          if (!offCtx) throw new Error("no 2d canvas context");
          task = page.render({ canvasContext: offCtx, viewport, ...(out !== 1 ? { transform: [out, 0, 0, out, 0, 0] } : {}), ...(boxesApart ? { annotationMode: 2 as const } : {}) });
          await task.promise;
          if (cancelled) return;
          // In one synchronous turn, so no frame shows the visible canvas between being wiped by its sizing and refilled.
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("no 2d canvas context");
          canvas.width = off.width;
          canvas.height = off.height;
          ctx.drawImage(off, 0, 0);
          release();
          pictured = {
            doc, gen, page: n, rotation, scale, aspect: viewport.width / viewport.height,
            css: { w: canvas.width / out, h: canvas.height / out },
          };
          hold(pictured);
          // Cleared only now, long after any cancelled layer could still be appending to it.
          text.replaceChildren();
          setTextItems(null);
          const { TextLayer } = await loadPdfEngine(); // already loaded: a page exists only once the engine opened its document
          if (cancelled) return;
          // One read of the text serves both the layer and find, so the items find matches are the spans' own text.
          const tc = await page.getTextContent();
          if (cancelled) return;
          const tl = new TextLayer({ textContentSource: tc, container: text, viewport });
          layer = tl;
          await tl.render();
          if (cancelled) return;
          setTextItems({ doc, gen, items: pageItemsOf(tc), divs: tl.textDivs });
        } catch (e) {
          if (cancelled || isCancellation(e)) return;
          // An error must not leave selectable text from the previous picture or a partially built text layer.
          text.replaceChildren();
          setTextItems(null);
          console.warn(`reader: page ${n} failed`, e);
          // A lost text layer leaves the drawn picture readable; only a page that could not be drawn shows the error, over
          // an empty page: no stale picture under it and no memory held.
          if (!pictured) { clear(); setFailed(true); }
          else setTextFailure(pictured);
        } finally {
          release(); // every exit: shown, cancelled (also released by `stop` at once), failed
        }
      },
    };
    waiting.current = job;
    queue.cancel(key);
    queue.request(job);
    return () => {
      if (waiting.current === job) waiting.current = null;
      queue.cancel(key);
      stop();
    };
  }, [live, doc, n, scale, rotation, gen, attempt, queue, slot, boxesApart]);

  // A page still waiting moves up or down the queue as the current page changes.
  useEffect(() => {
    const job = waiting.current;
    if (!job || job.priority === priority) return;
    job.priority = priority;
    queue.request(job);
  }, [priority, queue]);

  // Give the canvas memory back as soon as the page leaves.
  useEffect(() => () => {
    const canvas = canvasRef.current;
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }, []);

  return (
    <div ref={pageRef} class={`page${drawn ? " drawn" : ""}`} data-page={n} role="group" tabIndex={-1} aria-label={`Page ${label}`}
      aria-describedby={textUnavailable ? textFailureId : undefined} style={boxStyle(box) as never}>
      <canvas ref={canvasRef} style={canvasStyle} role="img" aria-label={`Page ${label} of the PDF as an image. Switch to the reading view for text.`} />
      {/* Under the text layer, so selection and links stay on top; only while the page shows its picture and text. */}
      {shownMarks.length > 0 && <MarksLayer rects={shownMarks} />}
      <div class="textLayer" ref={textRef} />
      {over && live && !failed && drawn && over({ page: n, height: box.h, el: () => pageRef.current, text: textNow, textless: textUnavailable })}
      {/* Annotations may arrive before the picture. Only show their click and Tab targets over a visible page.
          The links stay held for the generation and come back without a second read. */}
      {wantsLinks && live && !failed && drawn && toBox && linksNow!.links.length > 0 && <LinkLayer links={linksNow!.links} toBox={toBox} onLink={follow} />}
      {textUnavailable && <p id={textFailureId} class="page-text-unavailable" role="status">Text selection is unavailable on this page.</p>}
      {failed && (
        <div class="page-error">
          <p>This page could not be shown</p>
          <Button onClick={(event) => {
            // The retry button disappears during the redraw; keep its focus on this page instead of falling to the document.
            const page = pageRef.current;
            if (page && page.ownerDocument.activeElement === event.currentTarget) page.focus({ preventScroll: true });
            setAttempt((a) => a + 1);
          }}>Retry</Button>
        </div>
      )}
    </div>
  );
}
