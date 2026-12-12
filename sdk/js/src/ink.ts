// Circle it (the shell's lab `labs.circleit`; @mini/types/ink, CONTRACT § 5 "Ink"): while the shell says the lab is on
// (`ink.watch {on: true}`), a pen stroke in this frame is forwarded to the shell as points in the frame's viewport, so the
// shell can read it as a command on what is under it. Only the pen: mouse and touch are never looked at. Only points: never
// what is under them. A press on a control is the app's (`inkLeavesAlone`), and so is a press with the pen's side button or
// its eraser. A pen tap that does not move still reaches what it touched: the press is the shell's, so the tap focuses the
// field under it and puts the caret where the pen touched, where the engine can tell.
//
// With the lab off, or in a shell that never sends `ink.watch`, nothing here listens.
import { INK_MAX_PTS, inkLeavesAlone, type InkPhase } from "@mini/types/ink";

export interface InkTransport { post(type: string, payload: Record<string, unknown>): void }

/** Moving less than this (CSS px) from where the pen came down is a tap, not a stroke. */
export const TAP_SLOP = 6;

/** Forward pen strokes made in `doc` to the shell. Returns a function that stops. */
export function installInk(t: InkTransport, doc: Document): () => void {
  const win = doc.defaultView;
  if (!win) return () => {};
  let id: number | null = null;
  let target: Element | null = null;
  let start: [number, number] = [0, 0];
  let far = 0;
  let queue: [number, number][] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const send = (phase: InkPhase, pts: [number, number][]) => {
    // One message per INK_MAX_PTS points; a `start` or `end` with its points split goes out as moves then the phase.
    let rest = pts;
    let first = true;
    while (rest.length > INK_MAX_PTS) {
      t.post("ink.stroke", { phase: first && phase === "start" ? "start" : "move", pts: rest.slice(0, INK_MAX_PTS) });
      rest = rest.slice(INK_MAX_PTS);
      first = false;
    }
    t.post("ink.stroke", { phase: !first && phase === "start" ? "move" : phase, pts: rest });
  };
  const flush = () => { if (timer) { clearTimeout(timer); timer = null; } if (queue.length) { const q = queue; queue = []; send("move", q); } };
  const pt = (e: PointerEvent): [number, number] => [Math.round(e.clientX * 10) / 10, Math.round(e.clientY * 10) / 10];

  const down = (e: PointerEvent) => {
    if (e.pointerType !== "pen" || !e.isTrusted || e.button !== 0 || id !== null) return;
    const el = e.target instanceof Element ? e.target : null;
    if (inkLeavesAlone(el)) return;
    // The press is ink's: no text selection starts, no focus moves, the page does not scroll under the pen.
    e.preventDefault();
    id = e.pointerId; target = el; start = pt(e); far = 0; queue = [];
    try { (el as Element & { setPointerCapture?: (id: number) => void } | null)?.setPointerCapture?.(e.pointerId); } catch { /* a captured stroke is nicer, not needed */ }
    send("start", [start]);
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    e.preventDefault();
    const p = pt(e);
    far = Math.max(far, Math.hypot(p[0] - start[0], p[1] - start[1]));
    queue.push(p);
    if (queue.length >= INK_MAX_PTS) flush();
    else timer ??= setTimeout(flush, 16);
  };
  const up = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    const p = pt(e);
    const last = queue[queue.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) queue.push(p);
    if (timer) { clearTimeout(timer); timer = null; }
    const q = queue; queue = [];
    send("end", q);
    if (far < TAP_SLOP) tapThrough(target, start, doc);
    id = null; target = null;
  };
  const cancel = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    if (timer) { clearTimeout(timer); timer = null; }
    queue = []; id = null; target = null;
    t.post("ink.stroke", { phase: "cancel", pts: [] });
  };
  // WebKit scrolls under a stylus unless its touch is stopped too; the pointer events above still come.
  const touch = (e: TouchEvent) => {
    const stylus = Array.from(e.changedTouches as unknown as ArrayLike<Touch & { touchType?: string }>).some((x) => x.touchType === "stylus");
    if (stylus && e.cancelable && !inkLeavesAlone(e.target instanceof Element ? e.target : null)) e.preventDefault();
  };
  win.addEventListener("pointerdown", down, true);
  win.addEventListener("pointermove", move, true);
  win.addEventListener("pointerup", up, true);
  win.addEventListener("pointercancel", cancel, true);
  win.addEventListener("touchstart", touch, { capture: true, passive: false });
  return () => {
    if (timer) clearTimeout(timer);
    if (id !== null) t.post("ink.stroke", { phase: "cancel", pts: [] });
    id = null; target = null; queue = [];
    win.removeEventListener("pointerdown", down, true);
    win.removeEventListener("pointermove", move, true);
    win.removeEventListener("pointerup", up, true);
    win.removeEventListener("pointercancel", cancel, true);
    win.removeEventListener("touchstart", touch, { capture: true });
  };
}

type CaretAt = (x: number, y: number) => { offsetNode: Node; offset: number } | null;

/** A pen tap the shell took: focus the field it touched and, where the engine says where, put the caret there. */
function tapThrough(el: Element | null, at: [number, number], doc: Document): void {
  const field = el?.closest?.("textarea, [contenteditable=''], [contenteditable=true], [tabindex]") as HTMLElement | null;
  if (!field || typeof field.focus !== "function") return;
  try { field.focus({ preventScroll: true }); } catch { field.focus(); }
  const caretAt = (doc as Document & { caretPositionFromPoint?: CaretAt }).caretPositionFromPoint;
  if (typeof caretAt !== "function") return;
  const c = caretAt.call(doc, at[0], at[1]);
  if (!c) return;
  if (field instanceof (doc.defaultView?.HTMLTextAreaElement ?? HTMLTextAreaElement) && c.offsetNode === field) field.setSelectionRange(c.offset, c.offset);
  else if (field.isContentEditable && field.contains(c.offsetNode)) doc.getSelection()?.collapse(c.offsetNode, c.offset);
}
