/**
 * The panel as the shell's side column has one header row, the app's own (the shell draws none over it). Its empty part is the
 * pane's drag handle, as the shell's header was: the pointer is relayed to the shell, which lifts and moves the pane
 * (ui/shell/src/frame/agentPlane.ts `PLANE_DRAG`). This frame keeps the pointer captured, so moves outside it still arrive here.
 */
export const PLANE_DRAG = "mini:plane-drag";
export type PlaneDragPhase = "start" | "move" | "end" | "cancel";

/** What a press on these does stays theirs: controls, and anything a person types into or picks from. */
const OWN_POINTER = "button,a,input,select,textarea,label,summary,[role='button'],[role='menu'],[role='menuitem'],[role='combobox'],[role='listbox'],[contenteditable='true'],[data-no-drag]";

/** Whether a press on `target` inside `row` starts a drag: the primary button, on the row's empty part. */
export function isDragPress(e: Pick<PointerEvent, "button" | "isPrimary">, target: EventTarget | null, row: Element): boolean {
  if (e.button !== 0 || e.isPrimary === false) return false;
  if (!(target instanceof Element) || !row.contains(target)) return false;
  const own = target.closest(OWN_POINTER);
  return !own || !row.contains(own);
}

type Post = (msg: { type: typeof PLANE_DRAG; phase: PlaneDragPhase; x?: number; y?: number; sx: number; sy: number }) => void;

/**
 * Relays one drag from `e` (a pointerdown on `row`) until it is let go, cancelled or Escape is pressed. `post` sends to the shell;
 * the default posts to the parent window with any origin (this frame's own origin is opaque, as the shell's is to it).
 */
export function relayPlaneDrag(e: PointerEvent, row: HTMLElement, post: Post = (m) => window.parent.postMessage(m, "*")): void {
  if (!isDragPress(e, e.target, row)) return;
  // No text selection or focus change from a press that is a drag.
  e.preventDefault();
  const id = e.pointerId;
  try { row.setPointerCapture(id); } catch { /* synthetic events, or the pointer is gone */ }
  post({ type: PLANE_DRAG, phase: "start", x: e.clientX, y: e.clientY, sx: e.screenX, sy: e.screenY });
  let last = { sx: e.screenX, sy: e.screenY };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    last = { sx: ev.screenX, sy: ev.screenY };
    post({ type: PLANE_DRAG, phase: "move", ...last });
  };
  const stop = (phase: "end" | "cancel", at = last) => {
    row.removeEventListener("pointermove", move);
    row.removeEventListener("pointerup", up);
    row.removeEventListener("pointercancel", cancel);
    row.removeEventListener("lostpointercapture", lost);
    window.removeEventListener("keydown", key, true);
    try { row.releasePointerCapture(id); } catch { /* already released */ }
    post({ type: PLANE_DRAG, phase, ...at });
  };
  const up = (ev: PointerEvent) => { if (ev.pointerId === id) stop("end", { sx: ev.screenX, sy: ev.screenY }); };
  const cancel = (ev: PointerEvent) => { if (ev.pointerId === id) stop("cancel"); };
  // Capture lost without a release (the window lost focus, the row unmounted): the shell puts the pane back.
  const lost = (ev: PointerEvent) => { if (ev.pointerId === id) stop("cancel"); };
  const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); stop("cancel"); } };
  row.addEventListener("pointermove", move);
  row.addEventListener("pointerup", up);
  row.addEventListener("pointercancel", cancel);
  row.addEventListener("lostpointercapture", lost);
  window.addEventListener("keydown", key, true);
}
