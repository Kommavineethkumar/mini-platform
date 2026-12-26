// "Cut out a figure" (Labs, `labsCutOut`): the cut itself. The part of the page is drawn again from the PDF, in the page's own colours
// (the dark and sepia looks are filters on the page on screen, and never reach this), through the app's one queue of canvas work.
import type { Rotation } from "../core";
import type { PdfDocument, PdfRenderTask } from "../pdf";
import type { RenderQueue } from "../view/renderQueue";
import { drawn, lighter, plan, SCALE, type Box } from "./box";

export interface Picture { bytes: Uint8Array<ArrayBuffer>; w: number; h: number }
const TRIES = 5;

const png = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => {
  canvas.toBlob((b) => { if (b?.size) resolve(b); else reject(new Error("the cut could not be made into a picture")); }, "image/png");
});

/** One part of one page as a PNG, turned as the person has the page. `stop` cancels it. */
export function cutPicture(queue: RenderQueue, doc: PdfDocument, page: number, box: Box, rotation: Rotation, stop: AbortSignal): Promise<Picture> {
  return new Promise((resolve, reject) => {
    const key = `cut:${page}:${Math.random().toString(36).slice(2)}`, canvas = document.createElement("canvas");
    let task: PdfRenderTask | undefined;
    const end = () => { task?.cancel(); reject(new DOMException("The cut was stopped.", "AbortError")); };
    if (stop.aborted) { end(); return; }
    // The queue lets go of a job that has not begun without a word, so the signal ends the wait as well.
    stop.addEventListener("abort", () => { queue.cancel(key); end(); }, { once: true });
    queue.request({
      key, priority: 0, cancel: end,
      run: async () => {
        try {
          const p = await doc.getPage(page), rotate = (p.rotate + rotation) % 360, whole = p.getViewport({ scale: 1, rotation: rotate });
          let scale: number | null = plan(drawn(box, rotation), { w: whole.width, h: whole.height }).scale;
          for (let i = 0; i < TRIES && scale !== null; i++) {
            if (stop.aborted) return;
            const at = plan(drawn(box, rotation), { w: whole.width, h: whole.height }, Math.min(scale, SCALE));
            canvas.width = at.w; canvas.height = at.h;
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("no 2d canvas context");
            task = p.render({ canvasContext: ctx, viewport: p.getViewport({ scale: at.scale, rotation: rotate }), transform: [1, 0, 0, 1, at.dx, at.dy] });
            await task.promise;
            if (stop.aborted) return;
            const blob = await png(canvas), next = i < TRIES - 1 ? lighter(at.scale, blob.size) : null;
            if (next === null) { resolve({ bytes: new Uint8Array(await blob.arrayBuffer()), w: at.w, h: at.h }); return; }
            scale = next;
          }
        } catch (e) { reject(e); } finally { canvas.width = 0; canvas.height = 0; }
      },
    });
  });
}
