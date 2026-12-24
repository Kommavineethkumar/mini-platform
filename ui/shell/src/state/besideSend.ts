// `mini.intents.send({…, beside: true})` (CONTRACT § 3.8): the view it opens comes next to what is on screen, as the shell's own "Add a
// note beside" does. The host opens the view, and its word to do so comes back with nothing of how it was asked for; so the
// chooser leaves an ask here first (frame/IntentChooser.tsx), and the open that follows takes it (store.ts `openView`). Used once and
// only good for a moment, as for a pane that arrives with the light (glowOpen.ts). An app that opens a view in another workspace
// beside itself has its own ask (besideOpen.ts).

/** How long an ask waits for the host's open (ms). */
export const BESIDE_ASK_MS = 10_000;

interface Ask { appId: string; viewId: string; until: number }
let asks: Ask[] = [];

/** The host is about to be asked for this view, to come beside. Call the answer when it was not opened. */
export function expectBeside(appId: string, viewId: string, now = Date.now()): () => void {
  const ask: Ask = { appId, viewId, until: now + BESIDE_ASK_MS };
  asks = [...asks.filter((a) => a.until > now).slice(-15), ask];
  return () => { asks = asks.filter((a) => a !== ask); };
}

/** Whether the open of this view was asked to come beside. The ask is spent. */
export function takeBesideSend(appId: string, viewId: string | undefined, now = Date.now()): boolean {
  if (!asks.length) return false;
  asks = asks.filter((a) => a.until > now);
  const ask = asks.find((a) => a.appId === appId && a.viewId === viewId);
  if (ask) asks = asks.filter((a) => a !== ask);
  return !!ask;
}

/** Room for one more pane: this window's width says how many it holds, three at most. Without it the view opens in front, as always. */
export const roomBeside = (panes: number, holds: number): boolean => panes < Math.min(3, holds);
