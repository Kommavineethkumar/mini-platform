// See and steer (H8): the agent's cursor, the highlight with its label and the frame around the page, drawn by the engine in the
// page's isolated world through the `overlay` op (CONTRACT § 3.1.1). Everything here is best effort: a page or an engine that
// cannot draw it still gets the action done, and the layer vanishes on its own with the next navigation.
import type { OverlayArgs } from "./webview";
import { wv } from "./webview";
import { targetOf } from "./core/hands";
import { clearHands, noteTarget } from "./hands";

/** Pages whose engine said it cannot draw the overlay: not asked again. */
const unsupported = new Set<string>();
const idle = new Map<string, ReturnType<typeof setTimeout>>();
/** The frame each page should carry ("agent" while the agent drives, "person" while the person has it). */
const frames = new Map<string, "agent" | "person">();
export const overlayTuning = { idleClearMs: 12_000, labelMax: 64 };

async function send(wvId: string, a: OverlayArgs): Promise<boolean> {
  if (unsupported.has(wvId)) return false;
  try { await wv.overlay(wvId, a); return true; }
  catch (e) {
    if (String((e as { code?: unknown }).code) === "unsupported") unsupported.add(wvId);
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
export async function pointAt(wvId: string, a: { ref?: string; label?: string; cursor?: { x: number; y: number }; box?: { x: number; y: number; w: number; h: number } }): Promise<void> {
  frames.set(wvId, "agent");
  noteTarget(wvId, targetOf(a.cursor, a.box));
  const label = a.label ? tidyLabel(a.label) : "";
  await send(wvId, { frame: "agent", ...(a.cursor ? { cursor: a.cursor } : {}), ...(a.ref ? { highlight: a.ref } : {}), ...(label ? { label } : {}) });
  clearTimeout(idle.get(wvId));
  // When the agent goes quiet (thinking, waiting) the cursor and highlight go, but the frame stays while it still drives:
  // a frame that blinks off and on between steps reads as the agent letting go.
  idle.set(wvId, setTimeout(() => {
    idle.delete(wvId);
    clearHands(wvId);
    void send(wvId, { clear: true }).then(() => { const f = frames.get(wvId); if (f) void send(wvId, { frame: f }); });
  }, overlayTuning.idleClearMs));
}

/** The frame alone: "agent" while the agent drives, "person" while the person has the page, null for none. */
export async function setFrame(wvId: string | undefined, frame: "agent" | "person" | null): Promise<void> {
  if (!wvId) return;
  if (frame === null) { frames.delete(wvId); clearTimeout(idle.get(wvId)); idle.delete(wvId); clearHands(wvId); await send(wvId, { clear: true }); return; }
  frames.set(wvId, frame);
  await send(wvId, { frame });
  if (frame === "person") { clearTimeout(idle.get(wvId)); idle.delete(wvId); }
}

/** A navigation removed the layer: draw the page's frame again (nothing when it has none). */
export function refreshFrame(wvId: string): void {
  clearHands(wvId);
  const f = frames.get(wvId);
  if (f) void send(wvId, { frame: f });
}

export const forgetOverlay = (wvId: string) => { clearHands(wvId); unsupported.delete(wvId); frames.delete(wvId); clearTimeout(idle.get(wvId)); idle.delete(wvId); };
