// One PDF page: a canvas with a selectable text layer on top, drawn through the shared render queue. The canvas is left
// untouched by CSS in Light mode; Dark, Sepia and HDR are CSS filters on the already drawn canvas (no re-render). A page that
// stops being live gives its canvas back (`width = 0`), so a 300-page book never holds 300 canvases.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { Rotation } from "../core";
import { loadPdfEngine, type PdfDocument, type PdfRenderTask } from "../pdf";
import type { PageBox, Size } from "./layout";
import { outputScale, type RenderJob, type RenderQueue } from "./renderQueue";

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
}

/** The page box's position and size from the layout, plus the scale the text layer reads. */
export function boxStyle(box: PageBox): Record<string, string | number> {
  return { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px`, "--scale-factor": box.scale };
}

const isCancellation = (e: unknown): boolean => (e as { name?: string } | null)?.name === "RenderingCancelledException";

export function PageView({ doc, box, rotation, live, label, queue, gen, priority, onSize }: PageViewProps) {
  const n = box.page;
  const scale = box.scale;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  /** The job this page has asked for and that has not started yet, so a priority change can move it in the queue. */
  const waiting = useRef<RenderJob | null>(null);
  const priorityRef = useRef(priority);
  priorityRef.current = priority;
  const onSizeRef = useRef(onSize);
  onSizeRef.current = onSize;

  // The page's size at scale 1 (its own /Rotate applied, the person's rotation not), whether or not it is drawn.
  useEffect(() => {
    let stale = false;
    doc.getPage(n).then((page) => {
      if (stale) return;
      const v = page.getViewport({ scale: 1 });
      onSizeRef.current(n, { w: v.width, h: v.height });
    }, () => { /* the render job reports a page that cannot be read */ });
    return () => { stale = true; };
  }, [doc, n, gen]);

  // Draw while live; a new scale, rotation, document generation or retry cancels the old job and asks again.
  useEffect(() => {
    const canvas = canvasRef.current, text = textRef.current;
    if (!canvas || !text) return;
    const key = `page:${n}`;
    if (!live) {
      canvas.width = 0; canvas.height = 0;
      text.replaceChildren();
      setDrawn(false);
      setFailed(false);
      return;
    }
    let cancelled = false;
    let task: PdfRenderTask | undefined;
    let layer: { cancel(): void } | undefined;
    const stop = () => {
      cancelled = true;
      task?.cancel();
      layer?.cancel();
    };
    const job: RenderJob = {
      key,
      priority: priorityRef.current,
      cancel: stop,
      run: async () => {
        if (waiting.current === job) waiting.current = null;
        if (cancelled) return;
        setFailed(false);
        let pictured = false;
        try {
          const page = await doc.getPage(n);
          if (cancelled) return;
          const viewport = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 });
          const out = outputScale(viewport.width, viewport.height, window.devicePixelRatio || 1);
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("no 2d canvas context");
          // Sizing the canvas wipes the picture an earlier job drew, so the page is not drawn again until this job paints.
          setDrawn(false);
          canvas.width = Math.floor(viewport.width * out);
          canvas.height = Math.floor(viewport.height * out);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          task = page.render({ canvasContext: ctx, viewport, ...(out !== 1 ? { transform: [out, 0, 0, out, 0, 0] } : {}) });
          await task.promise;
          if (cancelled) return;
          pictured = true;
          setDrawn(true);
          // Cleared only now, long after any cancelled layer could still be appending to it.
          text.replaceChildren();
          const { TextLayer } = await loadPdfEngine(); // already loaded: a page exists only once the engine opened its document
          if (cancelled) return;
          const tl = new TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport });
          layer = tl;
          await tl.render();
        } catch (e) {
          if (cancelled || isCancellation(e)) return;
          console.warn(`reader: page ${n} failed`, e);
          // A lost text layer leaves the drawn picture readable; only a page that could not be drawn shows the error.
          if (!pictured) { setDrawn(false); setFailed(true); }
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
  }, [live, doc, n, scale, rotation, gen, attempt, queue]);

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
    <div class={`page${drawn ? " drawn" : ""}`} data-page={n} role="group" aria-label={`Page ${label}`} style={boxStyle(box) as never}>
      <canvas ref={canvasRef} role="img" aria-label={`Page ${label} of the PDF as an image. Switch to the reading view for text.`} />
      <div class="textLayer" ref={textRef} />
      {failed && (
        <div class="page-error">
          <p>This page could not be shown</p>
          <Button onClick={() => setAttempt((a) => a + 1)}>Retry</Button>
        </div>
      )}
    </div>
  );
}
