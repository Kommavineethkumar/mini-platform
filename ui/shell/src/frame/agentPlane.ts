/**
 * The Agent panel as the side column.
 *
 * When the Agent panel is the rightmost column it is a pane like any other: the same page card, the same square seam and the
 * same header strip as the view beside it. Only its header is folded: the shell draws the strip (Panes.tsx, an empty `.phead`)
 * and the app's own row sits on it and carries the controls, so the column has one header row, in the colour every pane wears.
 * `data-merged` on the pane and on its frame host makes both clear over that strip (styles.css); the agent document is told
 * (`PLANE_MESSAGE`) so it leaves the strip's height unpainted and adds the pane's More and Close to its row.
 *
 * (The names say "plane" because the panel used to sit clear on the window's material there; the messages keep their names.)
 */
export const AGENT_APP = "dev.mini.agent";
const AGENT_VIEW = "panel";
/** Sent to the agent frame: `{ type, merged }`. `merged` is true while the shell draws no header controls for the panel. */
export const PLANE_MESSAGE = "mini:plane";
/** Sent by the agent frame once its listener is attached; the shell answers with the current `PLANE_MESSAGE`. */
export const PLANE_READY = "mini:plane-ready";
/**
 * Sent by the agent frame from its merged header's More button, with the button's rect in the frame's coordinates: the shell
 * opens the pane's View options there. Only while the panel is the side column (its shell header is folded into the app's).
 */
export const PLANE_MENU = "mini:plane-menu";
/**
 * Sent by the agent frame while its merged header's empty part is dragged: `{ type, phase, x, y, sx, sy }`. `x`/`y` are the
 * pointer in the frame's coordinates at `start`; `sx`/`sy` are screen coordinates on every phase, so later points need no frame
 * rect (the frame may move with the lifted pane). The shell moves the pane as its own header would.
 */
export const PLANE_DRAG = "mini:plane-drag";
export type PlaneDragPhase = "start" | "move" | "end" | "cancel";
const DRAG_PHASES: ReadonlySet<unknown> = new Set<PlaneDragPhase>(["start", "move", "end", "cancel"]);

/** What the shell does for the merged header's controls: its More button and its drag. Points are in this window's coordinates. */
export interface PlaneHead {
  onMenu(x: number, y: number): void;
  onDrag(phase: PlaneDragPhase, x: number, y: number): void;
}

const finite = (...n: unknown[]): boolean => n.every((v) => typeof v === "number" && Number.isFinite(v));

/** Whether this view, in this place, is the Agent panel as the rightmost column of a multi-column stage. */
export function planeEligible(view: { appId: string; viewId: string; slot: string }, pos: "first" | "mid" | "last" | undefined, slideOver: boolean): boolean {
  return view.appId === AGENT_APP && view.viewId === AGENT_VIEW && view.slot === "pane" && pos === "last" && !slideOver;
}

/**
 * Starts keeping the side column's header in step for `pane`. With `head` the header is merged: the pane and its frame host are
 * marked `data-merged` and the agent frame is told. Returns the stop function, which puts everything back.
 */
export function trackPlane(pane: HTMLElement, frameId: string, head?: PlaneHead): () => void {
  const host = (): HTMLElement | null => document.querySelector<HTMLElement>(`.fl-host[data-frame="${CSS.escape(frameId)}"]`);
  let merged = head !== undefined;
  // A relayed drag: where it started, in this window and on screen.
  let drag: { x: number; y: number; sx: number; sy: number } | null = null;
  // The agent document lives in the frame layer, not in the pane: it is told (agent Panel.tsx listens) so it can take the shell
  // header's place. To that frame's own window, with any origin: app frames are sandboxed without allow-same-origin, so their
  // document's origin is opaque and a message aimed at the address's origin is dropped (frame/bridge.ts posts the same way).
  const tell = () => {
    const h = host();
    if (merged) { pane.setAttribute("data-merged", ""); h?.setAttribute("data-merged", ""); }
    else { pane.removeAttribute("data-merged"); h?.removeAttribute("data-merged"); }
    h?.querySelector("iframe")?.contentWindow?.postMessage({ type: PLANE_MESSAGE, merged }, "*");
  };
  // The frame can load (or its Panel mount) after the first message: it says when it listens, and gets the current answer.
  // Merged, its More button asks for the pane's View options under it, and its row's empty part drags the pane.
  const onMessage = (e: MessageEvent) => {
    const frame = host()?.querySelector("iframe");
    if (!e.source || e.source !== frame?.contentWindow) return;
    const d = e.data as { type?: unknown; x?: unknown; y?: unknown; sx?: unknown; sy?: unknown; phase?: unknown } | null;
    if (d?.type === PLANE_READY) tell();
    else if (d?.type === PLANE_MENU && head && finite(d.x, d.y)) {
      const r = frame.getBoundingClientRect();
      head.onMenu(r.left + (d.x as number), r.top + (d.y as number));
    } else if (d?.type === PLANE_DRAG && head && DRAG_PHASES.has(d.phase) && finite(d.sx, d.sy)) {
      const phase = d.phase as PlaneDragPhase, sx = d.sx as number, sy = d.sy as number;
      if (phase === "start") {
        if (!finite(d.x, d.y)) return;
        const r = frame.getBoundingClientRect();
        drag = { x: r.left + (d.x as number), y: r.top + (d.y as number), sx, sy };
      }
      if (!drag) return;
      head.onDrag(phase, drag.x + sx - drag.sx, drag.y + sy - drag.sy);
      if (phase === "end" || phase === "cancel") drag = null;
    }
  };

  window.addEventListener("message", onMessage);
  tell();

  return () => {
    window.removeEventListener("message", onMessage);
    // A drag still held when the panel leaves the plane is put back: no later phase reaches this listener.
    if (drag && head) head.onDrag("cancel", drag.x, drag.y);
    drag = null;
    // The frame may live on (moved to the sidebar or a middle column): it gets its own header back.
    merged = false;
    tell();
  };
}
