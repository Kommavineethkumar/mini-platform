// See and steer (H8): the agent's cursor, the highlight with its label and the frame around the page, drawn by the engine in the
// page's isolated world through the `overlay` op (CONTRACT § 3.1.1). Everything here is best effort: a page or an engine that
// cannot draw it still gets the action done, and the layer vanishes on its own with the next navigation.
import type { OverlayArgs } from "./webview";
import { wv } from "./webview";

/** Pages whose engine said it cannot draw the overlay: not asked again. */
const unsupported = new Set<string>();
const idle = new Map<string, ReturnType<typeof setTimeout>>();
export const overlayTuning = { idleClearMs: 12_000 };

async function send(wvId: string, a: OverlayArgs): Promise<boolean> {
  if (unsupported.has(wvId)) return false;
  try { await wv.overlay(wvId, a); return true; }
  catch (e) {
    if (String((e as { code?: unknown }).code) === "unsupported") unsupported.add(wvId);
    return false;
  }
}

/** Show where the agent is about to act: cursor on the target, its outline and a short label, inside the agent's frame. */
export async function pointAt(wvId: string, a: { ref?: string; label?: string; cursor?: { x: number; y: number } }): Promise<void> {
  await send(wvId, { frame: "agent", ...(a.cursor ? { cursor: a.cursor } : {}), ...(a.ref ? { highlight: a.ref } : {}), ...(a.label ? { label: a.label.slice(0, 80) } : {}) });
  clearTimeout(idle.get(wvId));
  idle.set(wvId, setTimeout(() => { idle.delete(wvId); void send(wvId, { clear: true }); }, overlayTuning.idleClearMs));
}

/** The frame alone: "agent" while the agent drives, "person" while the person has the page, null for none. */
export async function setFrame(wvId: string | undefined, frame: "agent" | "person" | null): Promise<void> {
  if (!wvId) return;
  if (frame === null) { clearTimeout(idle.get(wvId)); idle.delete(wvId); await send(wvId, { clear: true }); return; }
  await send(wvId, { frame });
  if (frame === "person") { clearTimeout(idle.get(wvId)); idle.delete(wvId); }
}

export const forgetOverlay = (wvId: string) => { unsupported.delete(wvId); clearTimeout(idle.get(wvId)); idle.delete(wvId); };
