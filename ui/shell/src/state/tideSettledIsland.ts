// The settled line in the Island app (Tide, command.html#tide; LABS-BUILT round fifty, "Not built: the line in the Island
// app"). With Tide on, a request this window was showing as waiting that is answered on the paired phone, its lock screen or
// by an admin of the organization, or that lapses, keeps one quiet line in the shell's own island card for 15 minutes
// (state/tideSettled.ts). When the Island app is the island's presenter the shell's card is not drawn, so those lines were
// never seen there. Here the same lines become entries in the list the shell sends the Island app (`island.state`): last in
// the list, already ended, with no buttons, and in the words the shell's card uses (only where it was settled while someone
// else may be looking).
//
// It only shows. The request is already settled by the host: nothing here answers, hides, snoozes, asks again or undoes
// anything. The entry's open goes to the request on the Requests page (as the card's Show in Requests does) and its close
// only forgets the line; both are read again at the press and do nothing once Tide is off or the line is gone.
import { effect, signal } from "@preact/signals";
import type { PresentedActivity } from "@mini/sdk/island";
import type { ActivityTint } from "@mini/sdk/activities";
import { labTide } from "./labSignals";
import { glanceAudience } from "./glanceSafeStore";
import { shields } from "./glanceSafe";
import { getPages } from "./pages";
import { livePending, navigate } from "./store";
import { SETTLED_KEEP_MS, forgetSettled, settledLines, settledShown, type SettledLine } from "./tideSettled";

/** Mini's own requests: the Island app names the entry "Mini". */
export const SETTLED_APP = "core.requests";
const PREFIX = `${SETTLED_APP}/tide.settled:`;

/** The entry's key; never `…/@island`, so it can't be taken for an old-style entry, and no app's key starts with `core.`. */
export const settledKey = (id: string) => `${PREFIX}${id}`;
/** The request id a key names, or null when it is not a settled line's key. */
export const settledIdOf = (key: string): string | null => (key.startsWith(PREFIX) && key.length > PREFIX.length ? key.slice(PREFIX.length) : null);

const TINT: Record<SettledLine["icon"], ActivityTint> = { check: "ok", x: "danger", clock: "warn" };

/**
 * The lines as entries for the Island app, newest first: only those still kept at `now`, never one whose request is waiting
 * again (it shows as waiting), and only where it was settled when `short` (someone else may be looking).
 */
export function settledActivities(lines: readonly SettledLine[], pendingIds: ReadonlySet<string>, now: number, short: boolean): PresentedActivity[] {
  return settledShown(lines, now).filter((l) => !pendingIds.has(l.id)).map((l) => ({
    key: settledKey(l.id),
    id: `tide.settled:${l.id}`,
    appId: SETTLED_APP,
    appName: "Mini",
    kind: "generic",
    title: short ? l.short : l.text,
    priority: "low",
    icon: l.icon,
    tint: TINT[l.icon],
    startedAt: l.at,
    endedAt: l.at,
    stale: false,
  }));
}

/** Moves when a line runs out, so whatever reads `islandSettled` sends the list again without it. */
const settledClock = signal(0);

/** The Island app's settled entries now. Reads signals: an effect that calls it follows every change. */
export function islandSettled(): PresentedActivity[] {
  void settledClock.value;
  if (!labTide.value) return [];
  const lines = settledLines.value;
  if (!lines.length) return [];
  return settledActivities(lines, new Set(livePending.value.map((r) => r.id)), Date.now(), shields(glanceAudience.value));
}

/** Wake when each kept line runs out, oldest first. Returns the stop. */
export function watchSettledExpiry(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = effect(() => {
    clearTimeout(timer);
    timer = undefined;
    void settledClock.value; // after each wake, arm for the next line
    if (!labTide.value) return;
    const now = Date.now();
    const ends = settledShown(settledLines.value, now).map((l) => l.at + SETTLED_KEEP_MS);
    if (!ends.length) return;
    timer = setTimeout(() => { settledClock.value++; }, Math.max(0, Math.min(...ends) - now) + 50);
  });
  return () => { stop(); clearTimeout(timer); };
}

/**
 * What the Island app reported for a settled entry: `dismiss` forgets the line, `open` opens the request on the Requests page
 * when there is one. Null when the key is not a settled line's (the caller routes it as before). Read again at the press:
 * nothing happens once Tide is off, the line has gone or run out, or for any other op.
 */
export function routeSettled(op: string, key: string, now = Date.now()): "ok" | "ignored" | null {
  const id = settledIdOf(key);
  if (id === null) return null;
  if (!labTide.peek()) return "ignored";
  if (!settledShown(settledLines.peek(), now).some((l) => l.id === id)) return "ignored";
  if (op === "dismiss") { forgetSettled(id); return "ok"; }
  if (op === "open" && getPages().some((p) => p.id === "requests")) { navigate(`requests/${id}`); return "ok"; }
  return "ignored";
}
