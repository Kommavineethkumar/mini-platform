// See and steer (H8): the agent's cursor, the highlight with its label and the frame around the page, drawn by the engine in the
// page's isolated world through the `overlay` op (CONTRACT § 3.1.1). Everything here is best effort: a page or an engine that
// cannot draw it still gets the action done, and the layer vanishes on its own with the next navigation.
import { reducedMotion } from "@mini/kit";
import type { OverlayArgs } from "./webview";
import { wv } from "./webview";
import { HINT_MS, HINT_TEXT, targetOf, trailShown } from "./core/hands";
import type { Tab } from "./core/types";
import { isUnsupported } from "./engines/model";
import { clearHands, handsOn, handsTracks, noteTarget, runGrab, setHandsOffHandler } from "./hands";

/** Pages whose engine said it cannot draw the overlay: not asked again. */
const unsupported = new Set<string>();
const idle = new Map<string, ReturnType<typeof setTimeout>>();
/** The frame each page should carry ("agent" while the agent drives, "person" while the person has it). */
const frames = new Map<string, "agent" | "person">();
export const overlayTuning = { idleClearMs: 12_000, labelMax: 64 };

// Visible hands (Labs) on pages the engine draws in place (native pages, which sit above the Browser's own document): the
// engine draws the trail, the press target on the cursor and the hint by it (CONTRACT § 3.1.1 `trail`, `grab`, `hint`, and
// the `overlayGrab` event). Pages the Browser paints itself (off-screen engines) get ui/HandsLayer.tsx instead, and the engine
// is sent exactly what it was sent before. With the switch off nothing here is sent.
let drawsInPage: (wvId: string) => boolean = () => false;
/** pages.ts says which pages the engine draws in place (a native page) rather than the Browser painting them. */
export function setEngineHandsCheck(fn: (wvId: string) => boolean): void { drawsInPage = fn; }
/** Whether this page gets Visible hands drawn by the engine: the switch is on and the engine draws the page in place. */
export const engineHands = (wvId: string): boolean => handsOn.value && drawsInPage(wvId);
/** Pages whose engine was asked to let the person press the cursor (between the agent's actions only). */
const grabArmed = new Set<string>();
const hintTimers = new Map<string, ReturnType<typeof setTimeout>>();
function dropHint(wvId: string): boolean {
  const t = hintTimers.get(wvId);
  if (t === undefined) return false;
  clearTimeout(t);
  hintTimers.delete(wvId);
  return true;
}

/**
 * The Visible hands switch went off while the Browser is open (hands.ts forgets the cursors): take down what the engine still
 * draws of them (trail, press target, hint), so nothing of the feature is left on a page. `tracked` are the pages that had a cursor.
 */
setHandsOffHandler((tracked) => {
  const pages = new Set<string>([...grabArmed, ...hintTimers.keys(), ...tracked.filter((id) => drawsInPage(id))]);
  for (const id of pages) { dropHint(id); void send(id, { trail: [], grab: false, hint: null }); }
  grabArmed.clear();
});

async function send(wvId: string, a: OverlayArgs): Promise<boolean> {
  if (unsupported.has(wvId)) return false;
  try { await wv.overlay(wvId, a); return true; }
  catch (e) {
    if (isUnsupported(e)) unsupported.add(wvId);
    return false;
  }
}

/** A short, single-line label: whitespace collapsed, cut on a word with an ellipsis. */
export function tidyLabel(label: string, max = overlayTuning.labelMax): string {
  const s = label.replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.:;–-]+$/, "")}…`;
}

/**
 * Show where the agent is about to act: cursor on the target, its outline and a short label, inside the agent's frame. `box` is
 * the target's bounds, used only by Visible hands (Labs) for its trail; the engine is sent exactly what it was sent before.
 */
export async function pointAt(wvId: string, a: { ref?: string; label?: string; cursor?: { x: number; y: number }; box?: { x: number; y: number; w: number; h: number }; /** One of the person's own tabs: the agent never holds it, it only works in it now and then. */ own?: boolean }): Promise<void> {
  frames.set(wvId, "agent");
  noteTarget(wvId, targetOf(a.cursor, a.box));
  const label = a.label ? tidyLabel(a.label) : "";
  // Visible hands drawn by the engine: the trail of earlier targets, and no press target while the agent is about to act.
  const hands: OverlayArgs = {};
  if (engineHands(wvId)) {
    hands.trail = trailShown(true, reducedMotion()) ? handsTracks.value[wvId]?.trail ?? [] : [];
    hands.grab = false;
    grabArmed.delete(wvId);
    if (dropHint(wvId)) hands.hint = null;
  }
  await send(wvId, { frame: "agent", ...(a.cursor ? { cursor: a.cursor } : {}), ...(a.ref ? { highlight: a.ref } : {}), ...(label ? { label } : {}), ...hands });
  clearTimeout(idle.get(wvId));
  // When the agent goes quiet (thinking, waiting) the cursor and highlight go, but the frame stays while it still drives:
  // a frame that blinks off and on between steps reads as the agent letting go.
  idle.set(wvId, setTimeout(() => {
    idle.delete(wvId);
    clearHands(wvId);
    grabArmed.delete(wvId);
    dropHint(wvId);
    // Nothing would ever take the frame off the person's own page: no Take over, no Stop, and each new page would draw it again.
    if (a.own) frames.delete(wvId);
    void send(wvId, { clear: true }).then(() => { const f = frames.get(wvId); if (f) void send(wvId, { frame: f }); });
  }, overlayTuning.idleClearMs));
}

/**
 * Visible hands, before the agent acts on a page: the press target leaves the cursor, so the agent's own input never lands on
 * it (the engine also steps it aside whenever the agent measures or acts). Nothing is sent unless it was up.
 */
export async function holdGrab(wvId: string | undefined): Promise<void> {
  if (!wvId || !grabArmed.delete(wvId)) return;
  await send(wvId, { grab: false });
}

/**
 * Visible hands, after the agent acted (or a step ended): while the agent still drives and its cursor is on the page, the
 * engine lets the person press the cursor to pause the run. The press comes back as the `overlayGrab` event.
 */
export async function actionDone(wvId: string | undefined): Promise<void> {
  if (!wvId || !engineHands(wvId) || grabArmed.has(wvId) || frames.get(wvId) !== "agent" || !handsTracks.value[wvId]?.cursor) return;
  grabArmed.add(wvId);
  if (!(await send(wvId, { grab: true }))) grabArmed.delete(wvId);
}

/**
 * The engine says the person pressed the agent's cursor on this page (`overlayGrab`). The grab's own rules decide (the switch is
 * on, the tab is the agent's and it is driving); when it pauses, the hint sits by the cursor for a moment. A press the page
 * forged could at most pause the agent, never let it do more.
 */
export async function onEngineGrab(wvId: string, tab: Tab | undefined): Promise<boolean> {
  grabArmed.delete(wvId);
  if (!tab || !engineHands(wvId)) return false;
  if (!(await runGrab(tab))) return false;
  dropHint(wvId);
  await send(wvId, { hint: HINT_TEXT });
  hintTimers.set(wvId, setTimeout(() => { hintTimers.delete(wvId); void send(wvId, { hint: null }); }, HINT_MS));
  return true;
}

/** The frame alone: "agent" while the agent drives, "person" while the person has the page, null for none. */
export async function setFrame(wvId: string | undefined, frame: "agent" | "person" | null): Promise<void> {
  if (!wvId) return;
  if (frame === null) { frames.delete(wvId); clearTimeout(idle.get(wvId)); idle.delete(wvId); clearHands(wvId); grabArmed.delete(wvId); dropHint(wvId); await send(wvId, { clear: true }); return; }
  frames.set(wvId, frame);
  // Visible hands drawn by the engine: a page in the person's hands has nothing to grab and no trail; back with the agent,
  // the hint of an earlier grab goes.
  const hands: OverlayArgs = {};
  if (engineHands(wvId)) {
    if (frame === "person") { hands.trail = []; hands.grab = false; grabArmed.delete(wvId); }
    else if (dropHint(wvId)) hands.hint = null;
  }
  await send(wvId, { frame, ...hands });
  if (frame === "person") { clearTimeout(idle.get(wvId)); idle.delete(wvId); }
}

/** A navigation removed the layer: draw the page's frame again (nothing when it has none). */
export function refreshFrame(wvId: string): void {
  clearHands(wvId);
  grabArmed.delete(wvId);
  dropHint(wvId);
  const f = frames.get(wvId);
  if (f) void send(wvId, { frame: f });
}

export const forgetOverlay = (wvId: string) => { clearHands(wvId); unsupported.delete(wvId); frames.delete(wvId); clearTimeout(idle.get(wvId)); idle.delete(wvId); grabArmed.delete(wvId); dropHint(wvId); };
