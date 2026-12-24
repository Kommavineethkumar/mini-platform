/**
 * The Agent panel on the plane (design brief D5).
 *
 * When the Agent panel is the rightmost column it is not a card: the pane is drawn clear (`data-plane`, styles.css) and the page
 * card behind the panes stops at its left edge. The card reads `--card-right` (styles.css `.shell::before`), so this keeps that
 * variable equal to the column's width plus the seam, from a ResizeObserver on the pane, never per frame.
 *
 * It falls back to the ordinary solid card (no `data-plane`, `--card-right` unset) wherever the plane is not a translucent
 * material that keeps text at 4.5:1: no backdrop (no `html.mini-vibrant`), reduced transparency, increased contrast, forced colours, or a stage that draws no card.
 * The pane before it and the grip between them are marked by Panes.tsx (`data-plane-edge`, `data-plane-grip`), which places them.
 */
import { contrastRatio } from "@mini/kit";
import { TEXT_RATIO } from "../state/materials";

export const AGENT_APP = "dev.mini.agent";
const AGENT_VIEW = "panel";
/** Sent to the agent frame: `{ type, on }`. `on` is true while the panel sits clear on the plane. */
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
 * The plane is not a translucent material that keeps text at 4.5:1. It is solid when the platform draws no backdrop (no
 * `html.mini-vibrant`: Windows, Linux, the browser), when the person asks for less transparency (`data-transparency="reduced"`, or
 * the OS asks and they did not choose `full`), under increased contrast or forced colours, and on a stage that draws no card.
 */
export function planeIsSolid(pane: HTMLElement): boolean {
  const root = document.documentElement;
  const media = (q: string) => typeof matchMedia === "function" && matchMedia(q).matches;
  const chosen = root.dataset.transparency;
  if (!root.classList.contains("mini-vibrant")) return true;
  if (media("(forced-colors: active)") || media("(prefers-contrast: more)") || chosen === "reduced" || root.dataset.contrast === "more") return true;
  if (media("(prefers-reduced-transparency: reduce)") && chosen !== "full") return true;
  // A stage that draws no page card (setup, immersive, launcher strip, frame skins, Liquid Glass) has no plate to stop short.
  if (getComputedStyle(pane).getPropertyValue("--card-display").trim() === "none") return true;
  return inkLosesOnPlane(root);
}

/**
 * A plane colour the page can read (a chrome material) is measured: the ink on it must keep TEXT_RATIO. A translucent or
 * unresolved colour cannot be measured (the native vibrancy backdrop is drawn by the OS, not the page), so it is left to the settings above.
 */
function inkLosesOnPlane(root: HTMLElement): boolean {
  const cs = getComputedStyle(root);
  const plane = cs.getPropertyValue("--chrome-plane").trim();
  const ink = cs.getPropertyValue("--chrome-ink").trim();
  if (!plane || !ink) return false;
  try { return contrastRatio(ink, plane) < TEXT_RATIO; } catch { return false; }
}

/**
 * Starts keeping the plane look and `--card-right` in step for `pane`. `seam` is the track between two columns (px). Returns the
 * stop function, which puts everything back.
 */
export function trackPlane(pane: HTMLElement, seam: number, frameId: string, head?: PlaneHead): () => void {
  const root = document.documentElement;
  const shell = pane.closest<HTMLElement>(".shell");
  // On the shell, never the root: a value on the root draws the whole window again, the sidebar's every row with it (restyleCost.test.ts).
  const card = shell ?? root;
  const host = (): HTMLElement | null => document.querySelector<HTMLElement>(`.fl-host[data-frame="${CSS.escape(frameId)}"]`);
  let told: boolean | null = null;
  // With `head` the panel is the side column with one header: the shell draws none and the app's own row carries its controls.
  let merged = head !== undefined;
  // A relayed drag: where it started, in this window and on screen.
  let drag: { x: number; y: number; sx: number; sy: number } | null = null;
  // The agent document lives in the frame layer, not in the pane: it is told (agent Panel.tsx listens) so it can drop its own
  // ground and, merged, take the shell header's place.
  // To that frame's own window, with any origin: app frames are sandboxed without allow-same-origin, so their document's origin
  // is opaque and a message aimed at the address's origin is dropped (frame/bridge.ts posts the same way). It carries two flags.
  // Merged, the shell draws the header strip every pane wears under the frame (Panes.tsx `.phead-under`), so the pane and its
  // frame host are marked `data-merged` (styles.css makes them clear over it) and the app's row sits on that strip.
  const post = (on: boolean) => {
    const h = host();
    if (merged) { pane.setAttribute("data-merged", ""); h?.setAttribute("data-merged", ""); }
    else { pane.removeAttribute("data-merged"); h?.removeAttribute("data-merged"); }
    h?.querySelector("iframe")?.contentWindow?.postMessage({ type: PLANE_MESSAGE, on, merged }, "*");
  };
  const tell = (on: boolean) => {
    const h = host();
    if (on) h?.setAttribute("data-plane", ""); else h?.removeAttribute("data-plane");
    if (told === on) return;
    told = on;
    post(on);
  };
  // The frame can load (or its Panel mount) after the first message: it says when it listens, and gets the current answer.
  // Merged, its More button asks for the pane's View options under it, and its row's empty part drags the pane.
  const onMessage = (e: MessageEvent) => {
    const frame = host()?.querySelector("iframe");
    if (!e.source || e.source !== frame?.contentWindow) return;
    const d = e.data as { type?: unknown; x?: unknown; y?: unknown; sx?: unknown; sy?: unknown; phase?: unknown } | null;
    if (d?.type === PLANE_READY && told !== null) post(told);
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

  const refresh = () => {
    if (!pane.isConnected) return;
    if (planeIsSolid(pane)) {
      pane.removeAttribute("data-plane");
      card.style.removeProperty("--card-right");
      tell(false);
      return;
    }
    pane.setAttribute("data-plane", "");
    tell(true);
    card.style.setProperty("--card-right", `${pane.offsetWidth + seam}px`);
  };

  const size = typeof ResizeObserver !== "undefined" ? new ResizeObserver(refresh) : null;
  size?.observe(pane);
  const watch = typeof MutationObserver !== "undefined" ? new MutationObserver(refresh) : null;
  watch?.observe(root, { attributes: true, attributeFilter: ["class", "data-frame", "data-material", "data-chrome-material", "data-transparency", "data-contrast"] });
  if (shell) watch?.observe(shell, { attributes: true, attributeFilter: ["class", "data-skin", "data-stage", "data-chrome"] });
  const queries = typeof matchMedia === "function"
    ? ["(forced-colors: active)", "(prefers-contrast: more)", "(prefers-reduced-transparency: reduce)"].map((q) => matchMedia(q))
    : [];
  for (const q of queries) q.addEventListener("change", refresh);
  window.addEventListener("message", onMessage);
  refresh();

  return () => {
    window.removeEventListener("message", onMessage);
    // A drag still held when the panel leaves the plane is put back: no later phase reaches this listener.
    if (drag && head) head.onDrag("cancel", drag.x, drag.y);
    drag = null;
    // The frame may live on (moved to the sidebar or a middle column): it gets its own header back.
    merged = false;
    if (told === false) post(false);
    tell(false);
    size?.disconnect();
    watch?.disconnect();
    for (const q of queries) q.removeEventListener("change", refresh);
    pane.removeAttribute("data-plane");
    card.style.removeProperty("--card-right");
  };
}
