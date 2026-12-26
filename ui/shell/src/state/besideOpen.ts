// "Beside this" for another app's view (`openView` with `context` and `beside`, CONTRACT § 5). An app's own view opens at once, but
// another app's goes through the host (the `shell.views` grant), which sends it back as an open of its own with no word of where it
// should go. So the frame leaves an ask here first (AppFrame.tsx), and the open that comes back for that same view in that same place
// takes it (store.ts, `view.open`). An ask is used once and only good for a moment: what the person opens later opens as usual.
// The ask lets nothing through: a view the host refuses never comes back.
import type { Context } from "@mini/types";

/** How long an ask waits for the host's open (ms): the same as the light's (glowOpen.ts). */
export const BESIDE_ASK_MS = 10_000;

interface Ask { appId: string; viewId: string; context: Context; until: number }
let asks: Ask[] = [];

/** A frame is about to ask the host for this view, to be shown beside. Call the answer when the host refuses. */
export function expectBesideOpen(appId: string, viewId: string, context: Context, now = Date.now()): () => void {
  const ask: Ask = { appId, viewId, context, until: now + BESIDE_ASK_MS };
  asks = [...asks.filter((a) => a.until > now).slice(-15), ask];
  return () => { asks = asks.filter((a) => a !== ask); };
}

/** Whether this open was asked to go beside. `same` says whether two addresses are one place (the host completes the one it is sent). The ask is spent. */
export function takeBesideAsk(appId: string, viewId: string | undefined, context: Context, same: (a: Context, b: Context) => boolean, now = Date.now()): boolean {
  if (!asks.length) return false;
  asks = asks.filter((a) => a.until > now);
  const ask = asks.find((a) => a.appId === appId && a.viewId === viewId && same(a.context, context));
  if (ask) asks = asks.filter((a) => a !== ask);
  return !!ask;
}

/** For tests: nothing was asked. */
export function resetBesideOpen(): void { asks = []; }
