// The first answer of an app's widget. Mini starts reading a widget the moment the Dashboard says it is on screen, so the
// Dashboard's own first read often finds that one still under way and gets "loading" with nothing in it. That is no failure:
// it is asked again, a little later each time, and only an error the app or Mini really gave is shown as one. Pure.
import { DashError, type HostWidget } from "../client";

/** The waits between looks, in ms. Together a little longer than the longest one read may take in Mini (10 s). */
export const FIRST_WAITS: readonly number[] = [150, 300, 600, 1200, 2000, 3000, 4000];
/** After all of those: how soon the tile reads again by itself (a little later each time it is still not there). */
export const LATE_RETRY_MS = 5000;

export const stillComing = (w: HostWidget): boolean => w.status === "loading" && w.data == null;

/** A first answer that is not there yet. Not an error: the tile says so calmly and reads again after `retryMs`. */
export class NotYet extends DashError {
  readonly retryMs = LATE_RETRY_MS;
  constructor(appName: string) { super("not_yet", `Waiting for ${appName}. This fills in by itself.`); }
}

/** Look again until there is an answer of any kind, or the waits run out. `on` is asked before each look: false stops at once. */
export async function firstAnswer(first: HostWidget, again: () => Promise<HostWidget>, wait: (ms: number) => Promise<void>, on: () => boolean): Promise<HostWidget> {
  let w = first;
  for (const ms of FIRST_WAITS) {
    if (!stillComing(w)) return w;
    await wait(ms);
    if (!on()) return w;
    w = await again();
  }
  return w;
}
