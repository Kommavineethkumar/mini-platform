// A teammate changed something at the Portal: a task given or ticked, a check-in, a request. The host tells the apps that follow the
// organisation (`portal.invalidate`, one for each of them with its `appId`), and what their widgets say may be old by then. Without this
// they would say so only at their next period, which for a list of tasks is minutes away.
import type { MiniEvent } from "@mini/types";

/** Several changes at once (a plan moved, tasks brought in) are one read. */
const SETTLE_MS = 500;
/** And while a team goes on changing things, an app's widgets are read no more often than this. */
export const NEWS_GAP_MS = 5_000;

/** `read` reads the widgets of one app that are on screen. Answers the listener for the host's events. */
export function widgetNews(read: (app: string) => void): (ev: MiniEvent) => void {
  const waiting = new Set<string>(), last = new Map<string, number>();
  return (ev) => {
    const app = ev.type === "portal.invalidate" && typeof ev.appId === "string" ? ev.appId : "";
    if (!app || waiting.has(app)) return;
    waiting.add(app);
    // Never longer than the gap, whatever was done to the computer's clock.
    const wait = Math.min(NEWS_GAP_MS, Math.max(SETTLE_MS, (last.get(app) ?? -Infinity) + NEWS_GAP_MS - Date.now()));
    setTimeout(() => { waiting.delete(app); last.set(app, Date.now()); read(app); }, wait);
  };
}
