// Exit motion for surfaces that unmount at once (dialogs, sheets, menus, the palette): the component is gone the
// moment it closes, so focus, keys and presses are never held up, and a copy of what it drew stays behind for the
// length of the exit, fading (and shrinking or sliding) away. The copy takes no pointer events, is inert and hidden
// from assistive technology, and removes itself when the animation ends, is cancelled, or a timer says it must have.
//
// A surface opts in from CSS (motion.css), so a frame can retune or turn off its exit without code:
//   --exit: on            leave a copy (anything else: none)
//   --exit-dur            how long (default --dur-exit)
//   --exit-ease           its easing (default --ease-exit)
//   --exit-x, --exit-y    how far it travels while it fades (default 0)
//   --exit-scale          the scale it shrinks to (default 1)
// Reduced motion keeps the fade and drops travel and scale; motion off leaves no copy. Only out-of-flow elements
// (fixed or absolute) leave one: a copy of an in-flow element would push its neighbours about.
import type { RefCallback, RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { copyLeaves } from "./flight";
import { motionLevel } from "./motion";

const FALLBACK_MS = 100;
const FALLBACK_EASE = "cubic-bezier(.4,0,1,1)";
/** The longest an exit may be asked to take; a copy never outlives this by more than the tidy-up margin. */
const MAX_MS = 400;
const TIDY_MS = 120;

/** Copies on screen now, each with the function that removes it. */
const ghosts = new Map<HTMLElement, () => void>();

function toMs(raw: string, fallback: number): number {
  const m = /^(-?[\d.]+)(ms|s)$/.exec(raw.trim());
  if (!m) return fallback;
  const n = Number(m[1]) * (m[2] === "s" ? 1000 : 1);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, MAX_MS) : fallback;
}

/** What must not exist twice in a document, or would act on its own (a frame loading, a field asking for focus). */
function neuter(ghost: HTMLElement): void {
  const all = [ghost, ...ghost.querySelectorAll<HTMLElement>("*")];
  for (const n of all) {
    for (const a of ["id", "name", "for", "autofocus", "data-testid", "aria-live", "aria-labelledby", "aria-describedby", "aria-modal", "aria-controls", "aria-activedescendant"]) n.removeAttribute(a);
    const tag = n.tagName;
    if (tag === "IFRAME" || tag === "EMBED" || tag === "OBJECT" || tag === "VIDEO" || tag === "AUDIO") { n.removeAttribute("src"); n.removeAttribute("srcdoc"); n.removeAttribute("data"); n.removeAttribute("autoplay"); }
  }
}

/** Where each scrolled element inside `el` is scrolled to, by its index among the descendants (0 is `el`). */
function scrolls(el: HTMLElement): [number, number, number][] {
  const out: [number, number, number][] = [];
  const all = [el, ...el.querySelectorAll<HTMLElement>("*")];
  all.forEach((n, i) => { if (n.scrollTop || n.scrollLeft) out.push([i, n.scrollLeft, n.scrollTop]); });
  return out;
}

/** A copy of `el` as it looks now. The browser copies what was typed and ticked, but a select in the copy goes back to its first choice. Internal to the kit. */
export function sameLook(el: HTMLElement): HTMLElement {
  const copy = el.cloneNode(true) as HTMLElement;
  const picked = el.querySelectorAll("select");
  if (picked.length) copy.querySelectorAll("select").forEach((s, i) => { s.selectedIndex = picked[i]?.selectedIndex ?? -1; });
  return copy;
}

/**
 * Leave a fading copy of `el` where it is. Call while `el` is still in the document (a layout-effect cleanup is).
 * Returns the copy, or null when none was left: motion is off, the surface did not opt in, it is not out of flow, the
 * window is hidden, or this is not a browser that animates (tests).
 */
export function leaveGhost(el: HTMLElement): HTMLElement | null {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return null;
  if (!el.isConnected || typeof el.animate !== "function" || typeof el.cloneNode !== "function") return null;
  const level = motionLevel();
  if (level === "off" || document.visibilityState === "hidden") return null;
  let cs: CSSStyleDeclaration;
  try { cs = getComputedStyle(el); } catch { return null; }
  if (cs.getPropertyValue("--exit").trim() !== "on") return null;
  if (cs.display === "none" || cs.visibility === "hidden" || (cs.position !== "fixed" && cs.position !== "absolute")) return null;
  // A menu sits in its own portal host, which goes with it: the copy goes beside the host instead (same stacking context).
  // Any other plain box that goes with what it holds says so with `data-exit-host`.
  const host = el.parentElement;
  const at = host && (host.classList.contains("mini-portal") || host.hasAttribute("data-exit-host")) ? host : el;
  const parent = at.parentElement;
  if (!parent) return null;

  const prop = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const moves = level === "full";
  // A surface's own length belongs to its travel (a sheet slides for as long as a layout move); a plain fade takes --dur-exit.
  const fade = toMs(prop("--dur-exit", ""), FALLBACK_MS);
  const duration = moves ? toMs(prop("--exit-dur", ""), fade) : fade;
  const easing = prop("--exit-ease", prop("--ease-exit", FALLBACK_EASE));
  // Where it is now, which is not its resting state when it is closed part-way through its entrance.
  const opacity = cs.opacity || "1";
  const transform = cs.transform && cs.transform !== "none" ? cs.transform : "";
  const travel = moves ? ` translate(${prop("--exit-x", "0px")}, ${prop("--exit-y", "0px")}) scale(${prop("--exit-scale", "1")})` : "";
  const at0 = scrolls(el);

  const ghost = sameLook(el);
  neuter(ghost);
  ghost.setAttribute("data-exit", "");
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("inert", "");
  ghost.style.setProperty("pointer-events", "none", "important");
  // Its own entrance must not start again on the copy (the copy carries the same classes); motion.css stops its children's.
  ghost.style.setProperty("animation", "none", "important");
  ghost.style.setProperty("transition", "none", "important");
  ghost.style.opacity = opacity;
  if (transform) ghost.style.transform = transform;
  parent.insertBefore(ghost, at.nextSibling);
  if (at0.length) {
    const all = [ghost, ...ghost.querySelectorAll<HTMLElement>("*")];
    for (const [i, x, y] of at0) { const n = all[i]; if (n) { n.scrollLeft = x; n.scrollTop = y; } }
  }

  let timer = 0;
  let anim: Animation | null = null;
  const done = () => {
    if (!ghosts.delete(ghost)) return;
    clearTimeout(timer);
    if (anim) { anim.onfinish = null; anim.oncancel = null; }
    ghost.remove();
  };
  ghosts.set(ghost, done);
  const frames = [{ opacity, transform: transform || "none" }, { opacity: "0", transform: `${transform}${travel}`.trim() || "none" }];
  try { anim = ghost.animate(frames, { duration, easing, fill: "forwards" }); }
  catch {
    // An easing or distance the browser will not take: a plain fade rather than no exit, or a copy that never goes.
    try { anim = ghost.animate([{ opacity }, { opacity: "0" }], { duration, easing: FALLBACK_EASE, fill: "forwards" }); } catch { anim = null; }
  }
  if (!anim) { done(); return null; }
  anim.onfinish = done;
  anim.oncancel = done;
  // A hidden window does not run animations or send their events; timers still fire.
  timer = setTimeout(done, duration + TIDY_MS) as unknown as number;
  return ghost;
}

/** Where a row stood, in window coordinates; `cells` are the widths of its cells when it is a table's row. */
export interface RowPlace { x: number; y: number; w: number; h: number; cells?: number[] }

/**
 * A table's row on its own: a small table with the classes of the one it came from (`body` is its old tbody, thead or tfoot, which
 * may be gone too), so it looks the same, and with every cell held to the width the columns gave it.
 */
function rowAlone(row: HTMLElement, body: HTMLElement | null, at: RowPlace): HTMLElement {
  const table = (body?.closest("table")?.cloneNode(false) ?? document.createElement("table")) as HTMLElement;
  const group = table.appendChild((body && body.tagName !== "TABLE" ? body.cloneNode(false) : document.createElement("tbody")) as HTMLElement);
  const copy = group.appendChild(sameLook(row));
  copy.style.height = `${at.h}px`;
  // The row's own fill, line and cells stay; what frames the whole table does not belong around one row.
  Object.assign(table.style, { tableLayout: "fixed", borderSpacing: "0", minWidth: "0", maxWidth: "none", border: "0", padding: "0", background: "none", boxShadow: "none" });
  [...copy.children].forEach((n, i) => {
    const w = at.cells?.[i];
    if (w === undefined) return;
    Object.assign((n as HTMLElement).style, { boxSizing: "border-box", width: `${w}px`, minWidth: "0", maxWidth: `${w}px`, height: `${at.h}px` });
  });
  return table;
}

/**
 * Leave a fading copy of a row that has just gone from a list, where it stood (`at`). The row is no longer in the document, so its
 * place was measured before; the copy is out of flow, so the rows close the gap under it. `parent` is what held the row and `root`
 * the list, for when the parent went with it. A table's row leaves a table of one row beside its table.
 */
export function leaveRow(row: HTMLElement, parent: HTMLElement | null, at: RowPlace, root: HTMLElement | null = parent): HTMLElement | null {
  const level = motionLevel();
  if (level === "off" || document.visibilityState === "hidden" || typeof row.animate !== "function") return null;
  const cell = row.tagName === "TR";
  const near = parent?.isConnected ? parent : root;
  const host = cell ? near?.closest("table")?.parentElement ?? near : near;
  if (!host) return null;
  const copy = cell ? rowAlone(row, parent, at) : sameLook(row);
  neuter(copy);
  for (const n of [copy, ...copy.querySelectorAll("[data-flip-key]")]) n.removeAttribute("data-flip-key");
  copy.setAttribute("data-exit", "");
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("inert", "");
  copy.style.setProperty("pointer-events", "none", "important");
  copy.style.setProperty("animation", "none", "important");
  copy.style.setProperty("transition", "none", "important");
  Object.assign(copy.style, { position: "absolute", left: "0", top: "0", right: "auto", bottom: "auto", margin: "0", boxSizing: "border-box", width: `${at.w}px`, height: `${at.h}px` });
  host.appendChild(copy);
  // Whatever it is positioned against, measuring where it landed says how far it still has to go.
  const r = copy.getBoundingClientRect();
  copy.style.left = `${at.x - r.left}px`;
  copy.style.top = `${at.y - r.top}px`;
  const cs = getComputedStyle(copy);
  const token = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const duration = toMs(token("--dur-exit", ""), FALLBACK_MS);
  // Most of the fade comes first: the next row is already on its way into this place.
  let timer = 0;
  let anim: Animation | null = null;
  const done = () => {
    if (!ghosts.delete(copy)) return;
    clearTimeout(timer);
    if (anim) { anim.onfinish = null; anim.oncancel = null; }
    copy.remove();
    gone();
  };
  const gone = copyLeaves(copy);
  ghosts.set(copy, done);
  try { anim = copy.animate([{ opacity: "1", transform: "none" }, { opacity: "0", transform: level === "full" ? `scale(${token("--motion-pop", ".97")})` : "none" }], { duration, easing: token("--ease", "cubic-bezier(.2,.8,.2,1)"), fill: "forwards" }); } catch { anim = null; }
  if (!anim) { done(); return null; }
  anim.onfinish = done;
  anim.oncancel = done;
  timer = setTimeout(done, duration + TIDY_MS) as unknown as number;
  return copy;
}

/** Remove every copy now (the window was hidden; a test is tidying up). */
export function clearGhosts(): void {
  for (const done of [...ghosts.values()]) done();
}

/** Remove the copies `which` picks: what they leave has not gone after all (a dialog whose place the next one takes at once). */
export function dropGhosts(which: (copy: HTMLElement) => boolean): void {
  for (const [copy, done] of [...ghosts]) if (which(copy)) done();
}

/** How many copies are on screen (tests, diagnostics). */
export function ghostCount(): number { return ghosts.size; }

if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  try { document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") clearGhosts(); }); } catch { /* a stubbed document */ }
}

/** The element in `ref` leaves a fading copy behind when this component unmounts (see the file comment). */
export function useExit(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const first = ref.current;
    return () => { const el = ref.current ?? first; if (el) leaveGhost(el); };
  }, []);
}

/**
 * The same for a surface its component only sometimes draws (`{open && <div ref={leaving} … />}`): the element this ref is on leaves
 * its copy when it goes, whether the component stays or goes with it. One per element. `ref` is filled too, for a component that
 * also needs the element.
 */
export function useLeaving<T extends HTMLElement>(ref?: { current: T | null }): RefCallback<T> {
  const cb = useRef<RefCallback<T> | null>(null);
  cb.current ??= (el) => {
    if (ref) ref.current = el;
    if (!el) return;
    return () => { leaveGhost(el); if (ref) ref.current = null; };
  };
  return cb.current;
}
