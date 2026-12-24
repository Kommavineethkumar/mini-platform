// Builder takes minutes over an app, and the person goes elsewhere meanwhile. What it tells Mini then (`mini.activities.trigger`,
// the alerts are in the manifest's `topbar.activities`): the app is ready, it waits for an answer, or it could not go on. Mini
// decides whether to show it (Do Not Disturb, muted, how often), and no name of an app or word of the ask goes with it. Pure.

/** A change that took less was watched, or is not worth a word. */
export const AWAY_MIN_MS = 15_000;

export type AwayWhat = "ready" | "changed" | "asks" | "stopped";
export interface AwayNote { name: string; fallback?: { title: string; priority: "normal" | "high" } }

const SAY: Record<AwayWhat, string> = {
  ready: "Your app is ready", changed: "Your app was changed", asks: "Builder needs an answer", stopped: "Your app is not finished",
};

/** How a turn came out, as something worth saying; null for what the person did themselves (Not now, Stop). */
export function awayWhat(o: { outcome: string | null; asked: boolean; first: boolean }): AwayWhat | null {
  if (o.asked) return "asks";
  if (o.outcome === "ok") return o.first ? "ready" : "changed";
  return o.outcome === "failed" || o.outcome === "unsent" ? "stopped" : null;
}

/** What to tell Mini, or null: only while Builder is not on screen, and an answer it waits for is told however soon it came. */
export function awayNote(what: AwayWhat | null, away: boolean, tookMs: number): AwayNote | null {
  if (!what || !away || (what !== "asks" && tookMs < AWAY_MIN_MS)) return null;
  return { name: `build.${what}`, fallback: { title: SAY[what], priority: what === "ready" || what === "changed" ? "normal" : "high" } };
}
