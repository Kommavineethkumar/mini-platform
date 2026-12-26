// What stood on the stage and goes: a pane that is closed, the areas a dragged pane can be let go on, the marks along a divider
// (docs/design/design-system/motion.md § 5). Each is gone at once, and a picture of it fades where it stood (kit exit.ts), so the
// eye sees what left while the panes that stay ease into the room (paneSettle.ts).
//
// An app is not in its pane but in the frame layer over it, and a copy of a frame would load the app again. So the frame itself
// stays drawn for the length of the fade (layer.css, `data-leaving`): it is already inert and told that it is hidden, and it
// takes nothing from what is shown now. A native page is drawn by the system and cannot fade, so a pane that holds one is gone.
import { leaveRow, motionLevel } from "@mini/kit";
import { holdsNativePage, paneMotionTouched } from "./paneSettle";

/** How long a closed pane takes when the stylesheet does not say. */
const FALLBACK_MS = 140;

export interface PaneGoing { el: HTMLElement; id: string | null; box: { x: number; y: number; w: number; h: number } }

/** A picture may be left now: a window somebody has used, that is showing, with motion not off. */
export const mayLeave = () => paneMotionTouched() && typeof document !== "undefined" && document.visibilityState !== "hidden" && motionLevel() !== "off";

/** Every pane and empty column on the stage now, to be asked after the change which of them went. */
export function readStage(stage: HTMLElement | null): PaneGoing[] {
  if (!stage || !mayLeave()) return [];
  const out: PaneGoing[] = [];
  for (const el of stage.querySelectorAll<HTMLElement>(":scope > section.pane[data-pane], :scope > .slot-empty")) {
    // The Agent side column glides out by itself (sideGlide.ts), and the slide-over over the edge.
    if (el.hasAttribute("data-side-col") || el.hasAttribute("data-slide-over") || holdsNativePage(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 1 && r.height > 1) out.push({ el, id: el.dataset.pane ?? null, box: { x: r.left, y: r.top, w: r.width, h: r.height } });
  }
  return out;
}

/** The panes that went, each fading where it stood, under nothing and over what took its room. */
export function leavePanes(stage: HTMLElement, before: readonly PaneGoing[]): void {
  if (!mayLeave()) return;
  for (const { el, id, box } of before) {
    if (el.isConnected) continue;
    const copy = leaveRow(el, stage, box);
    if (!copy) continue;
    // A picture is no pane: nothing that looks for one may find it.
    for (const a of ["data-pane", "data-focus", "data-slot", "data-mini-region", "tabindex"]) copy.removeAttribute(a);
    if (id) leaveFrame(id);
  }
}

const fading = new WeakMap<HTMLElement, () => void>();
const after = new WeakMap<HTMLElement, () => void>();

/** The frame of the view `id` fades where it is while the layer parks it. */
export function leaveFrame(id: string): void {
  const host = [...document.querySelectorAll<HTMLElement>(".frame-layer > .fl-host")].find((h) => h.dataset.frame === id);
  if (!host || host.dataset.hidden !== undefined || typeof host.animate !== "function") return;
  const cs = getComputedStyle(host);
  const raw = /^([\d.]+)(ms|s)$/.exec(cs.getPropertyValue("--dur-layout").trim());
  const duration = raw ? Number(raw[1]) * (raw[2] === "s" ? 1000 : 1) : FALLBACK_MS;
  host.dataset.leaving = "";
  let anim: Animation | null = null, timer = 0;
  const done = () => {
    if (!fading.delete(host)) return;
    clearTimeout(timer);
    delete host.dataset.leaving;
    anim?.cancel();
    after.get(host)?.();
    after.delete(host);
  };
  fading.set(host, done);
  try { anim = host.animate([{ opacity: cs.opacity || "1" }, { opacity: "0" }], { duration, easing: cs.getPropertyValue("--ease-in-out").trim() || "ease-in-out", fill: "forwards" }); } catch { anim = null; }
  if (!anim) { done(); return; }
  anim.onfinish = done;
  timer = window.setTimeout(done, duration + 120);
}
/** Whether `host` is fading now, and `then` once it has: the layer keeps the frame of a closed view until then. */
export function frameLeaves(host: HTMLElement, then: () => void): boolean {
  if (!fading.has(host)) return false;
  after.set(host, then);
  return true;
}
/** The view is on screen again (its close was undone), or its frame goes: no fade is left on it. */
export function landFrame(host: HTMLElement): void { fading.get(host)?.(); }

/** What a drag draws over the stage: the areas something can be let go on, the marks along the window's edge, the words beside the pointer. */
export const STAGE_MARKS = ":scope > .zone, :scope > .zone-hit > .zone.hot, :scope > .tear-rim.hot, :scope > .sb-drag-ghost, :scope > .tear-chip";

/** What a drag drew over the stage goes with it: each area, mark and word fades where it was let go. Call while it is still drawn. */
export function leaveMarks(root: ParentNode | null | undefined, what: string): void {
  if (!root || !mayLeave()) return;
  for (const el of root.querySelectorAll<HTMLElement>(what)) {
    if (el.closest("[data-exit]") || !el.parentElement) continue;
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    if (r.width < 1 || r.height < 1 || cs.visibility === "hidden" || cs.opacity === "0") continue;
    const copy = leaveRow(el, el.parentElement, { x: r.left, y: r.top, w: r.width, h: r.height });
    copy?.removeAttribute("data-drop");
  }
}
