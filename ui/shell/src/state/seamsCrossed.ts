// Living seams, crossings that apps report (`seam.crossed`, `mini.seam.crossed`, CONTRACT § 5 "Seam crossings"). Pastes
// and drops inside an app frame never reach the shell, so an app may say that something arrived from outside it: the kind
// and how, never the thing.
//
// Where it came from: every app frame also says, by itself, when it lifts something (`seam.lifted`): a copy, a Clipboard
// API write, a drag that starts and that drag's end, nothing about what. The shell keeps only the latest copy and the
// latest drag, with the pane. A paste is from another pane when that pane made the last copy and Mini has kept the focus
// since: a copy in another program, in a native page, in the shell itself or in a hidden frame makes the last copy unknown,
// and then nothing is recorded. A drop is from the pane whose drag is still under way. A paste or drop into the pane that
// lifted it is inside one app, not a seam. When it cannot tell, it records nothing: a seam on the wrong pair would say
// something that did not happen.
//
// Clipboard markers would not do: app frames have opaque origins, and WebKit hides a custom clipboard or drag type from
// any origin but the one that wrote it, so another frame never sees it.
//
// Nothing here is kept with the lab (`labs.seams`) off, and turning it off forgets it all. In memory only.
//
// The drag glow (the hub's "drag glow needs a pointer"): while a pane's frame has a drag under way, `seamDragFrom` names
// that pane, so the seams beside it can glow softly to show where a drop would cross (frame/SeamReach.tsx). It names a pane
// and nothing else; the drag's end, a drop, the lab going off or DRAG_GLOW_MS without an end put it out.
import { signal } from "@preact/signals";
import { watchClipboardWrites } from "@mini/sdk/seam";
import type { SeamPlace } from "@mini/types/seam";
import { labSeams } from "./labs";
import { onNativeFocus } from "./menusCore";
import { recordSeam } from "./seamsSession";
import type { SeamContent, SeamEnd } from "./seams";

/** How long a copy may still be what a paste brings, while Mini keeps the focus. */
export const COPY_LIFE_MS = 30 * 60_000;
/** How long a drag may still be what a drop brings. */
export const DRAG_LIFE_MS = 60_000;
/** How long after its source frame says a drag ended a drop may still be from it (the two messages come from two frames). */
export const DRAG_END_GRACE_MS = 1500;
/** The fewest milliseconds between two reports from one pane that are looked at (the SDK sends no faster). */
export const CROSSING_INTERVAL_MS = 1000;

type Pane = SeamEnd & { item: string };
/** What a pane lifted, and when (ms since the epoch); a drag also when its frame said it ended; where in the app, if it said. */
export interface Lift { end: Pane; at: number; endedAt?: number; place?: SeamPlace; source?: string }
/** The latest copy and the latest drag. */
export interface Lifts { copy: Lift | null; drag: Lift | null }

export const NO_LIFTS: Lifts = { copy: null, drag: null };

/** `lifts` after `from` said `seam.lifted`. Never changes `lifts`. */
export function liftAfter(lifts: Lifts, from: Pane, m: { via: "copy" | "drag"; ended: boolean; place?: SeamPlace; source?: string }, at: number): Lifts {
  const lift: Lift = { end: from, at, ...(m.place ? { place: m.place } : {}), ...(m.source ? { source: m.source } : {}) };
  if (m.via === "copy") return { ...lifts, copy: lift };
  if (!m.ended) return { ...lifts, drag: lift };
  const d = lifts.drag;
  return d && d.end.item === from.item && d.endedAt === undefined ? { ...lifts, drag: { ...d, endedAt: at } } : lifts;
}

/** Where a crossing into `to` came from, or null when that cannot be told (see the top of this file). With the place the source app gave, if any. */
export function crossingSource(lifts: Lifts, to: SeamEnd, via: "paste" | "drop", now: number): (SeamEnd & { place?: SeamPlace; source?: string }) | null {
  if (!to.item) return null;
  const l = via === "paste" ? lifts.copy : lifts.drag;
  if (!l || l.end.item === to.item || now < l.at) return null;
  if (now - l.at > (via === "paste" ? COPY_LIFE_MS : DRAG_LIFE_MS)) return null;
  if (via === "drop" && l.endedAt !== undefined && now - l.endedAt > DRAG_END_GRACE_MS) return null;
  return { app: l.end.app, item: l.end.item, ...(l.place ? { place: l.place } : {}), ...(l.source ? { source: l.source } : {}) };
}

/** Per pane: whether a report at `now` is looked at (at most one per `intervalMs`). Pure apart from its own map. */
export function createCrossingGate(intervalMs = CROSSING_INTERVAL_MS) {
  const last = new Map<string, number>();
  return (pane: string, now: number): boolean => {
    const was = last.get(pane);
    if (was !== undefined && now - was < intervalMs && now >= was) return false;
    last.set(pane, now);
    if (last.size > 64) for (const k of [...last.keys()].slice(0, last.size - 64)) last.delete(k);
    return true;
  };
}

// ---------------------------------------------------------------- the drag glow

/** The longest a drag glow stays without its drag's end (a frame that went away mid-drag never says it ended). */
export const DRAG_GLOW_MS = 20_000;

/** The pane (layout item) whose frame has a drag under way, while the lab is on; null otherwise. */
export const seamDragFrom = signal<string | null>(null);

let glowTimer: ReturnType<typeof setTimeout> | null = null;
function setDragGlow(item: string | null): void {
  if (glowTimer) { clearTimeout(glowTimer); glowTimer = null; }
  if (item) glowTimer = setTimeout(() => { glowTimer = null; seamDragFrom.value = null; }, DRAG_GLOW_MS);
  if (seamDragFrom.peek() !== item) seamDragFrom.value = item;
}

// ---------------------------------------------------------------- the session's lifts

let lifts: Lifts = NO_LIFTS;
let gate = createCrossingGate();

/** What the clipboard holds is no longer known to have come from a pane. */
export function forgetCopy(): void { if (lifts.copy) lifts = { ...lifts, copy: null }; }

/** The latest lifts (for tests). */
export const liftsNow = (): Lifts => lifts;

let unwatchShell: (() => void) | null = null;
/** While the lab is on: the shell's own copies and clipboard writes, Mini losing the focus and clicks into native pages all forget the last copy. */
function watchShell(on: boolean): void {
  unwatchShell?.(); unwatchShell = null;
  if (!on || typeof window === "undefined") return;
  const onBlur = () => setTimeout(() => { if (typeof document === "undefined" || !document.hasFocus?.()) forgetCopy(); }, 0);
  const onCopy = () => forgetCopy();
  window.addEventListener("blur", onBlur);
  window.addEventListener("copy", onCopy, true);
  window.addEventListener("cut", onCopy, true);
  const stopWrites = watchClipboardWrites(window, forgetCopy);
  const stopNative = onNativeFocus(forgetCopy);
  unwatchShell = () => {
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("copy", onCopy, true);
    window.removeEventListener("cut", onCopy, true);
    stopWrites(); stopNative();
  };
}

labSeams.subscribe((on) => {
  if (!on) { lifts = NO_LIFTS; gate = createCrossingGate(); setDragGlow(null); }
  watchShell(on);
});

/**
 * An app frame said it lifted something (`seam.lifted`). Kept only with the lab on. A hidden frame is not where the person
 * is, so its copy is not kept as a source; it only makes the last copy unknown (the clipboard changed). True when kept.
 */
export function recordAppLift(from: SeamEnd, m: { via: "copy" | "drag"; ended: boolean; place?: SeamPlace; source?: string }, opts: { hidden?: boolean } = {}, at: number = Date.now()): boolean {
  if (!labSeams.peek() || !from.item) return false;
  if (opts.hidden) { if (m.via === "copy") forgetCopy(); return false; }
  lifts = liftAfter(lifts, { app: from.app, item: from.item }, m, at);
  if (m.via === "drag") { if (!m.ended) setDragGlow(from.item); else if (seamDragFrom.peek() === from.item) setDragGlow(null); }
  return true;
}

/**
 * An app frame reported a crossing into its pane `to`. Recorded only with the lab on, at most once a second per pane, and
 * only when another pane lifted it. A drop uses up its drag. True when a seam was recorded.
 */
export function recordAppCrossing(to: SeamEnd, c: { kind: SeamContent; via: "paste" | "drop"; landing?: string }, at: number = Date.now()): boolean {
  if (!labSeams.peek() || !to.item) return false;
  // A drop ends the drag it brought, whether or not it crossed: the glow goes out.
  if (c.via === "drop") setDragGlow(null);
  const from = crossingSource(lifts, to, c.via, at);
  if (!from) return false;
  if (!gate(to.item, at)) return false;
  if (c.via === "drop") lifts = { ...lifts, drag: null };
  const { place, source, ...end } = from;
  return recordSeam({ from: end, to, kind: c.via, content: c.kind, ...(place ? { place } : {}), ...(c.landing ? { landing: c.landing } : {}), ...(source ? { source } : {}) }, at);
}
