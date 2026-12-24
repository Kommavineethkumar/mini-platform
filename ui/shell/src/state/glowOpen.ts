// "Arrive with the light" (`openView` with `arrive: "glow"`, CONTRACT § 5): who asked for it, until the pane is there. An
// app's own view opens at once, but another app's goes through the host (the `shell.views` grant), which sends it back as
// an open of its own with no word of how it should arrive. So the frame leaves an ask here first (AppFrame.tsx), the open
// that comes back for that same view takes it (store.ts `openView`), and the pane that mounts for it plays the light
// (frame/glowOpen.ts). Both notes are used once and are only good for a moment: an open the person makes later, or a
// window that is put back, never lights up. Nothing here changes what opens or where.

/** How long an ask waits for the host's open (ms): the same as an "only if open" request (store.ts). */
export const GLOW_ASK_MS = 10_000;
/** How long a pane that just opened may take to be drawn and still arrive with the light (ms). */
export const GLOW_PANE_MS = 1500;

interface Ask { appId: string; viewId: string; until: number }
let asks: Ask[] = [];
let pane: { id: string; until: number } | null = null;

/** A frame is about to ask the host for this view, to arrive with the light. Call the answer when the host refuses. */
export function expectGlowOpen(appId: string, viewId: string, now = Date.now()): () => void {
  const ask: Ask = { appId, viewId, until: now + GLOW_ASK_MS };
  asks = [...asks.filter((a) => a.until > now).slice(-15), ask];
  return () => { asks = asks.filter((a) => a !== ask); };
}

/** Whether the open of this view was asked to arrive with the light. The ask is spent. */
export function takeGlowAsk(appId: string, viewId: string | undefined, now = Date.now()): boolean {
  if (!asks.length) return false;
  asks = asks.filter((a) => a.until > now);
  const ask = asks.find((a) => a.appId === appId && a.viewId === viewId);
  if (ask) asks = asks.filter((a) => a !== ask);
  return !!ask;
}

/** The pane of `id` was just added to the stage by an open that asked for the light. */
export function noteGlowPane(id: string, now = Date.now()): void { pane = { id, until: now + GLOW_PANE_MS }; }

/** Whether the pane of `id`, drawn now, arrives with the light. The note is spent. */
export function takeGlowPane(id: string, now = Date.now()): boolean {
  if (pane?.id !== id) return false;
  const fresh = pane.until > now;
  pane = null;
  return fresh;
}

/** For tests: nothing was asked. */
export function resetGlowOpen(): void { asks = []; pane = null; }
