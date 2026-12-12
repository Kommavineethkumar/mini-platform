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
export function trackPlane(pane: HTMLElement, seam: number, frameId: string): () => void {
  const root = document.documentElement;
  const host = (): HTMLElement | null => document.querySelector<HTMLElement>(`.fl-host[data-frame="${CSS.escape(frameId)}"]`);
  let told: boolean | null = null;
  // The agent document lives in the frame layer, not in the pane: it is told (agent Panel.tsx listens) so it can drop its own ground.
  const post = (on: boolean) => {
    const frame = host()?.querySelector("iframe");
    let origin = "*";
    try { const o = new URL(frame?.src ?? "").origin; if (o !== "null") origin = o; } catch { /* a custom scheme has no origin: any */ }
    frame?.contentWindow?.postMessage({ type: PLANE_MESSAGE, on }, origin);
  };
  const tell = (on: boolean) => {
    const h = host();
    if (on) h?.setAttribute("data-plane", ""); else h?.removeAttribute("data-plane");
    if (told === on) return;
    told = on;
    post(on);
  };
  // The frame can load (or its Panel mount) after the first message: it says when it listens, and gets the current answer.
  const onMessage = (e: MessageEvent) => {
    const d = e.data as { type?: unknown } | null;
    if (d?.type !== PLANE_READY || told === null) return;
    if (e.source && e.source === host()?.querySelector("iframe")?.contentWindow) post(told);
  };

  const refresh = () => {
    if (!pane.isConnected) return;
    if (planeIsSolid(pane)) {
      pane.removeAttribute("data-plane");
      root.style.removeProperty("--card-right");
      tell(false);
      return;
    }
    pane.setAttribute("data-plane", "");
    tell(true);
    root.style.setProperty("--card-right", `${pane.offsetWidth + seam}px`);
  };

  const size = typeof ResizeObserver !== "undefined" ? new ResizeObserver(refresh) : null;
  size?.observe(pane);
  const shell = pane.closest(".shell");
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
    tell(false);
    size?.disconnect();
    watch?.disconnect();
    for (const q of queries) q.removeEventListener("change", refresh);
    pane.removeAttribute("data-plane");
    root.style.removeProperty("--card-right");
  };
}
