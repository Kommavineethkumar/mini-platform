// "Catch up on meetings" (Labs, `labsCatchUp`, off by default): what came of the person's meetings in the last two weeks, one after the
// other, with what is new since they last looked and the ones they could not come to marked. Pure. It reads what each event shows
// already (cameOfIt.ts), so nobody sees more here. CatchUpDialog.tsx draws it.
import { isEmpty, type Decided, type Left, type NextStep } from "./cameOfIt";
import { addDays, startOfDay, type Occurrence } from "./model";

export const CATCH_DAYS = 14;
/** The most meetings one list shows. */
export const CATCH_MOST = 20;

export interface Caught {
  occ: Occurrence;
  decided: readonly Decided[];
  /** The next steps, the person's own first. */
  steps: readonly NextStep[];
  /** The person said that they can't come. */
  missed: boolean;
  /** Somebody else wrote something there since the person last looked. */
  fresh: boolean;
}

/** From when on a meeting is in the list. */
export const caughtFrom = (now: number): number => addDays(startOfDay(now), -CATCH_DAYS);

/** `seen`: when the person last closed this list; null the first time, when nothing is called new. */
export function caughtUp(o: { occurrences: readonly Occurrence[]; left: (x: Occurrence) => Left; mine: (x: Occurrence) => boolean; missed: (x: Occurrence) => boolean; me: string; seen: number | null; now: number }): Caught[] {
  return o.occurrences.filter((x) => !x.private && x.value.end <= o.now && o.mine(x)).flatMap((occ): Caught[] => {
    const left = o.left(occ);
    if (isEmpty(left)) return [];
    const { seen } = o, news = (x: { by: string; at: number }) => seen !== null && x.by !== o.me && x.at > seen;
    return [{
      occ, decided: left.outcomes, missed: o.missed(occ), fresh: left.outcomes.some(news) || left.steps.some(news),
      steps: [...left.steps].sort((a, b) => Number(b.who.id === o.me) - Number(a.who.id === o.me)),
    }];
  }).sort((a, b) => b.occ.value.start - a.occ.value.start || (a.occ.id < b.occ.id ? -1 : 1)).slice(0, CATCH_MOST);
}

export type CatchView = "all" | "fresh" | "missed";
export const showCaught = (list: readonly Caught[], view: CatchView): Caught[] => list.filter((c) => view === "all" || (view === "fresh" ? c.fresh : c.missed));

/** The words under the row of the menu. */
export function caughtSaid(list: readonly Caught[]): string {
  const fresh = list.filter((c) => c.fresh).length, missed = list.filter((c) => c.missed).length;
  if (list.length === 0) return "Nothing was written down lately";
  if (fresh > 0) return `${fresh} with something new`;
  return missed > 0 ? `${missed} you could not come to` : `${list.length} ${list.length === 1 ? "meeting" : "meetings"}`;
}

const CAUGHT_PREFIX = "schedule.caught.v1/";
/** Where it is kept when the person last looked, for one schedule, on this device. */
export const caughtKey = (scope: string): string => `${CAUGHT_PREFIX}${encodeURIComponent(scope)}`;
export function readSeen(v: unknown, now: number): number | null {
  const at = typeof v === "object" && v !== null ? (v as { at?: unknown }).at : null;
  // A clock that was ahead would hide everything until then.
  return typeof at === "number" && Number.isFinite(at) && at > 0 ? Math.min(at, now) : null;
}
