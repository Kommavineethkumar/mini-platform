// Pocket Mini's ranking by use (Labs: Remote's setting `labsPocket`): how often this person pressed each of an app's bar
// commands, from the fan, its search sheet or the bar itself, kept on this device only (`localStorage`, like the hand and
// dock choice). Counts only: the app's id, the bar's own key for the command, a number. No inputs, no times, nothing sent.
// "Forget what I use" in the search sheet clears it all.
import { normalizePocketUse, POCKET_USE_KEY, recordPocketUse, type PocketUse } from "../pocket";

/** What this device has counted, or nothing when storage is blocked or holds something else. */
export function readPocketUse(): PocketUse {
  try {
    const v = globalThis.localStorage?.getItem(POCKET_USE_KEY);
    return normalizePocketUse(v ? JSON.parse(v) : undefined);
  } catch { return {}; }
}

function writePocketUse(use: PocketUse) {
  try {
    if (Object.keys(use).length) globalThis.localStorage?.setItem(POCKET_USE_KEY, JSON.stringify(use));
    else globalThis.localStorage?.removeItem(POCKET_USE_KEY);
  } catch { /* blocked: nothing is kept, and the fan keeps its usual order */ }
}

/** Count one press of a bar command (its `tb:<id>` or `act:<id>` key) for an app. */
export function notePocketUse(appId: string, key: string) {
  writePocketUse(recordPocketUse(readPocketUse(), appId, key));
}

/** "Forget what I use": every count on this device goes. */
export function forgetPocketUse() {
  writePocketUse({});
}
