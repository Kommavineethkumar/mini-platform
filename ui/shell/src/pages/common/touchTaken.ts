// "What it can touch", round one hundred: a record of what was taken back (portal.html#touch, Installed: "Click a lit area to
// revoke it. It takes effect now; the app is told it lost access."). Since round sixty-nine the toast says "Notes was told at
// once" when an open view of the app heard the change, but the toast is gone after 10 seconds. After that the map only
// showed a revoked tile, with no word of when it was taken back or whether the app heard it, so a person coming back to the
// page could not tell whether the app knew or would only find out when its next try failed.
//
// Now every revoke the person makes from a map (an app's Library page, its pane's sheet, Settings' across-apps map, or Don't
// allow any of it) leaves a record in this window's memory: the app, the area, when, and what the app did, as far as Mini can
// tell: a view of it heard the change at once, or nothing open heard it, so the app finds out the next time it tries. The
// app's installed map shows it on the area's tile while the area stays out of reach ("Taken back today at 15:32. Notes was
// told at once."), whether or not the revoke can be put back.
//
// It only remembers and shows. It never grants, revokes or puts anything back, and it is never stored or sent: closing the
// window forgets it. A record goes once the area is held again (put back, or a newer yes), after a day, in another context,
// or when a newer revoke of the same area replaces it.
//
// Round one hundred and three: Settings' across-apps map reads the same records (`takenAcross`), so a tile there says which
// apps it was taken back from and when, and the picked tile lists each such app with whether it heard. Still only shows.
import { signal } from "@preact/signals";
import type { Grant } from "@mini/types";
import { labTouch } from "../../state/labSignals";
import { contexts } from "../../state/store";
import { clock, dayHeading } from "./format";
import { heldAnew, holdersText, type MapRevoke } from "./touchMap";

/** How long a record is kept in the window's memory. */
export const TAKEN_KEEP_MS = 24 * 60 * 60_000;

/** The most records the window keeps; the oldest go first. */
export const TAKEN_MAX = 50;

/**
 * One revoke made from a map: whose (`appId` as the map keys it), which area, the press itself, when, the context it was made
 * in, and whether a view of the app heard it (`told`: undefined while the shell is still asking).
 */
export interface Taken { appId: string; appName: string; cap: string; r: MapRevoke; at: number; where: string; told?: boolean }

type HeldGrant = Pick<Grant, "id" | "capability" | "decision">;

/** Every record in this window, newest last. Read `.value` in a component so it redraws when one comes, changes or goes. */
export const taken = signal<readonly Taken[]>([]);

// Records seen with every grant their press took gone, and records that no longer stand (held again): never shown again.
let seenGone = new WeakSet<MapRevoke>();
let dead = new WeakSet<MapRevoke>();

/** The context a revoke was made in (the shell's active account, org, workspace and project). */
const whereNow = (): string => JSON.stringify(contexts.peek()?.active ?? null);

/** Forget one record (its area was put back, or it was replaced). */
export function dropTaken(r: MapRevoke): void {
  dead.add(r);
  if (taken.peek().some((t) => t.r === r)) taken.value = taken.peek().filter((t) => t.r !== r);
}

/**
 * Keep a record of one revoke the person made from a map. `tell` is the shell's ask of the app's open views (touchTold.ts
 * `tellAccess`): undefined when there was no one to tell, so the record says at once that nothing heard it; otherwise the
 * record says so once the views answered. A newer revoke of the same app's area in the same context replaces an older one.
 * Nothing is kept with the switch off. Returns the record.
 */
export function noteTaken(o: { appId: string; appName: string; r: MapRevoke }, tell: Promise<boolean> | undefined, now = Date.now()): Taken | undefined {
  if (!labTouch.peek()) return undefined;
  const t: Taken = { appId: o.appId, appName: o.appName, cap: o.r.capability, r: o.r, at: now, where: whereNow(), told: tell ? undefined : false };
  for (const old of taken.peek()) if (old.appId === t.appId && old.cap === t.cap && old.where === t.where) dropTaken(old.r);
  taken.value = [...taken.peek().filter((x) => now - x.at < TAKEN_KEEP_MS), t].slice(-TAKEN_MAX);
  if (tell) {
    const answer = (told: boolean) => {
      if (taken.peek().some((x) => x.r === o.r)) taken.value = taken.peek().map((x) => (x.r === o.r ? { ...x, told } : x));
    };
    tell.then(answer, () => { answer(false); });
  }
  return t;
}

/**
 * Whether a record still stands for the grants a place reads now (the app's own grants): within its day, made in this
 * context, and the area not held again, either by a newer yes or by the very grants the press took coming back some other
 * way (the Trust ledger). Right after the press a place may still show the grants it read before it: that is not a return.
 */
export function takenStands(t: Taken, own: readonly HeldGrant[], now = Date.now()): boolean {
  if (dead.has(t.r) || now - t.at >= TAKEN_KEEP_MS || t.where !== whereNow()) return false;
  if (heldAnew(t.r, own)) { dead.add(t.r); return false; }
  const back = own.some((g) => g.capability === t.cap && g.decision !== "deny" && (t.r.struck.includes(`grant:${g.id}`) || t.r.deleted.includes(g.id)));
  if (!back) { seenGone.add(t.r); return true; }
  if (seenGone.has(t.r)) { dead.add(t.r); return false; }
  return true;
}

/** The records standing for one app, by area: the newest per area. */
export function takenFor(appId: string, own: readonly HeldGrant[], now = Date.now()): Record<string, Taken> {
  const out: Record<string, Taken> = {};
  for (const t of taken.value) if (t.appId === appId && takenStands(t, own, now)) out[t.cap] = t;
  return out;
}

/** "today at 15:32", "yesterday at 09:05", "on Mon 3 Nov at 14:00". */
function whenText(at: number, now: number): string {
  const day = dayHeading(at, now);
  const on = day === "Today" ? "today" : day === "Yesterday" ? "yesterday" : `on ${day}`;
  return `${on} at ${clock(at)}`;
}

/** What the app did: "Notes was told at once." / "Nothing open in Notes heard it, so ..." / "Telling Notes…" while asking. */
export function takenToldText(t: Pick<Taken, "appName" | "told">): string {
  if (t.told === undefined) return `Telling ${t.appName}…`;
  return t.told ? `${t.appName} was told at once.` : `Nothing open in ${t.appName} heard it, so ${t.appName} finds out the next time it tries.`;
}

/**
 * What the tile says: when the area was taken back and what the app did. "Taken back today at 15:32. Notes was told at once."
 * / "... Nothing open in Notes heard it, so Notes finds out the next time it tries." / "... Telling Notes…" while asking.
 */
export function takenText(t: Pick<Taken, "appName" | "at" | "told">, now = Date.now()): string {
  return `Taken back ${whenText(t.at, now)}. ${takenToldText(t)}`;
}

/**
 * Settings' across-apps map: the records standing for each area, over every app on the map, by capability, sorted by app
 * name. `grants` are every grant the page read (each app's own are picked out by `appId`), and `holding` says whether an
 * app reaches an area now: a record for an app the page still reads as holding it (a read from before the press) is left
 * out, so a tile never says an app both can reach it and had it taken back.
 */
export function takenAcross(
  appIds: readonly string[], grants: readonly (HeldGrant & Pick<Grant, "appId">)[],
  holding: (appId: string, cap: string) => boolean, now = Date.now(),
): Record<string, Taken[]> {
  if (!taken.value.length) return {};
  const out: Record<string, Taken[]> = {};
  for (const id of appIds) {
    const own = grants.filter((g) => g.appId === id);
    for (const t of Object.values(takenFor(id, own, now))) {
      if (holding(id, t.cap)) continue;
      const list = out[t.cap] ?? [];
      list.push(t);
      out[t.cap] = list;
    }
  }
  for (const l of Object.values(out)) l.sort((a, b) => a.appName.localeCompare(b.appName));
  return out;
}

/**
 * What a tile on the across-apps map says of the apps it was taken back from: "Taken back from Notes today at 15:32. Notes
 * was told at once." for one, "Taken back from Notes and Voice, most recently today at 15:32." for more (the picked tile's
 * list says what each app heard). Undefined for none.
 */
export function takenAcrossText(ts: readonly Pick<Taken, "appName" | "at" | "told">[], now = Date.now()): string | undefined {
  const [one] = ts;
  if (!one) return undefined;
  if (ts.length === 1) return `Taken back from ${one.appName} ${whenText(one.at, now)}. ${takenToldText(one)}`;
  const last = Math.max(...ts.map((t) => t.at));
  return `Taken back from ${holdersText(ts.map((t) => t.appName))}, most recently ${whenText(last, now)}.`;
}

/** Tests: forget every record. */
export function resetTakenForTest(): void {
  seenGone = new WeakSet();
  dead = new WeakSet();
  taken.value = [];
}
