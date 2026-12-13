// What it can touch (Labs, core setting `labs.touch`): the shell tells an app's open views when the person's own press on the
// map takes an area away or puts it back (`command access.changed`, fired by the SDK as `mini.on("access")`; the shell sends
// it only with that switch on, to every window). Files (round seventy-five), the Editor (eighty-eight), the Terminal
// (ninety-one), a Voice debrief (ninety-four) and Builder (ninety-seven) react to it. System Monitor heard it and went on.
//
// System Monitor's one area is `host.metrics` (manifest: "Read how much memory, processor and disk space Mini uses, and open
// or clear the caches Mini can rebuild"). Its views
// ask for it every few seconds while they are shown, and the sidebar panel is shown most of the day. Taken back, the next ask
// was refused and the feed kept asking, backing off to once every 30 seconds for as long as the view stayed open, so every
// refusal went into Activity; the numbers stayed on screen beside a sentence with no way to the Library, and Measure again,
// Open folder and Clear cache stayed offered and failed with the host's raw refusal.
//
// This module is what System Monitor makes of the word, pure so it is tested without a host. It only follows what the person
// did on the map (or what the host's refusal says): it never asks for access, never grants it and never changes a grant. The
// one thing it offers is a way to System Monitor's page in the Library, where the person can allow it again with their own press.

/** System Monitor's one area (manifest `capabilities`: Mini's own resource use, and its caches). */
export const METRICS_CAP = "host.metrics";

export interface AccessWord { lost: readonly string[]; back: readonly string[] }

/**
 * Why the feed stopped asking. `word`: the person took it back on the map and the shell said so. `refusal`: the host refused a
 * look for want of a grant (taken back with no word, from the Trust ledger, or never allowed).
 */
export type TakenBy = "word" | "refusal";

/** True when `change` takes away Mini's resource use (and does not give it back in the same word). */
export const metricsLost = (change: AccessWord): boolean =>
  change.lost.includes(METRICS_CAP) && !change.back.includes(METRICS_CAP);

/** True when `change` gives Mini's resource use back (and does not take it away in the same word). */
export const metricsBack = (change: AccessWord): boolean =>
  change.back.includes(METRICS_CAP) && !change.lost.includes(METRICS_CAP);

/**
 * True when the host refused a call because the grant is gone. `capability_not_declared` is left out: that is an older copy of
 * the app, which only an update fixes, and its own words already say so.
 */
export const refusedAccess = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "capability_not_granted";

export interface TakenBanner {
  title: string;
  /** Plain sentences: what stopped, what the numbers on screen are, and where to allow it again. */
  body: string;
}

/**
 * The one banner System Monitor shows while it may not see Mini's resource use. `lastAt` is when the numbers still on screen
 * were read (`clock` words), or null when there are none. `lookedAt` is when a look the person caused (showing the view again,
 * Refresh) was refused again, or null. `compact`: the sidebar panel, about 200 px wide, gets the same facts in fewer words.
 */
export function takenBanner(by: TakenBy, lastAt: string | null, lookedAt: string | null, compact = false): TakenBanner {
  const title = by === "word" ? "System Monitor can no longer see Mini's resource use" : "System Monitor is not allowed to see Mini's resource use";
  if (compact) {
    const shown = lastAt ? ` Shown: ${lastAt}.` : "";
    return { title, body: `It stopped asking.${shown}` };
  }
  const stopped = by === "word" ? "You took it back, so it stopped asking." : "Mini did not allow it, so it stopped asking.";
  const numbers = lastAt ? ` The numbers below were read at ${lastAt} and are not updated.` : "";
  const still = lookedAt ? ` It looked again at ${lookedAt} and it is still not allowed.` : "";
  const again = by === "word"
    ? " You can allow it again on System Monitor's page in the Library."
    : " You can allow it on System Monitor's page in the Library.";
  return { title, body: `${stopped}${numbers}${still}${again}` };
}

/** Where "Open in Library" goes: System Monitor's own page in the Library, at what it can reach. It only opens the page. */
export function libraryTarget(now = Date.now()) {
  // `n` makes each press a new opening, so pressing again after closing the page opens it again.
  return { app: "core", view: "library", params: { appId: "dev.mini.sysmon", section: "granted", n: now } };
}
