// What waits for one person in a shared project, what matters most first, in one line each: the same things that stand above the form
// in the app, for the widget. Pure: worker.ts reads this device's copy of the shared rooms, and widget.ts draws the first few.
//
// The widget cannot answer: a worker cannot open the rooms, so an answer pressed there would not reach the teammate. Pressing a
// line opens the app at that very line instead (`waitId`, useWaitLink.ts), where the answer is one press.
//
// The copy is as old as the last look at Check-ins here (`Looked`). The app leaves that behind, with what a worker cannot know by
// itself: whether the person may write, whether they are counted on a check-in day, and the round they have dealt with already.
import type { Need } from "./askHelp";
import { byWords, type CheckinDay } from "./checkinDays";
import { dayWords, localDay } from "./days";
import { backWords, callsForMe, myRows, things, titleOf, waitsForMe, type Handover } from "./handover";
import type { Brought } from "./meet";
import type { OpenBlocker } from "./openBlockers";
import { isGoing, type RoundEntry } from "./round";

/** Kept under the project's own key on this device when its rooms were last up to date here. */
export interface Looked { who: string; at: number; canWrite: boolean; /** The zone of the page's clock. */ zone?: string; /** Not counted on check-in days, as far as was known. */ uncounted?: true; /** The round they joined or left. */ round?: string }
export const LOOKED = "looked";
/** The stored value, or null when it is not one, or somebody else's. */
export function readLooked(v: unknown, me: string): Looked | null {
  const l = v as Partial<Record<keyof Looked, unknown>> | null | undefined;
  if (!l || typeof l !== "object" || l.who !== me || typeof l.at !== "number" || !Number.isFinite(l.at) || typeof l.canWrite !== "boolean") return null;
  return { who: me, at: l.at, canWrite: l.canWrite, ...(typeof l.zone === "string" ? { zone: l.zone } : {}), ...(l.uncounted === true ? { uncounted: true as const } : {}), ...(typeof l.round === "string" ? { round: l.round } : {}) };
}

export type WaitKind = "round" | "need" | "hand" | "sorted" | "day";
export const waitId = (kind: WaitKind, of = ""): string => of ? `${kind}:${of}` : kind;
/** `{ waits }` in the view params, taken apart. Null for anything else. */
export function waitAsked(params: unknown): { kind: WaitKind; of: string } | null {
  const id = (params as { waits?: unknown } | null | undefined)?.waits;
  const m = typeof id === "string" && id.length <= 260 ? /^(?:(round|day)|(need|hand|sorted):(.+))$/.exec(id) : null;
  return m ? { kind: (m[1] ?? m[2]) as WaitKind, of: m[3] ?? "" } : null;
}

/** `glance`: for the smallest view, which others may see. It is left out where it would say what is nobody else's business. `asOf`: when the copy is from, once that is another day. */
export interface Wait { id: string; kind: WaitKind; title: string; more: string; at?: number; glance?: string; asOf?: string }
/** A blocker of my own whose meeting is over. */
export interface Ended { b: Pick<OpenBlocker, "key" | "text">; over: Pick<Brought, "title" | "end"> }

const listed = (texts: readonly string[]): string => texts.length > 1 ? `${texts[0]}, and ${texts.length - 1} more` : texts[0] ?? "";

export function waitsOf({ me, now, today, zone, looked = null, needs = [], ended = [], hands = [], round, day }: {
  me: string; now: number; /** "YYYY-MM-DD" where the person is. */ today: string; zone: string; looked?: Looked | null;
  needs?: readonly Need[]; ended?: readonly Ended[]; hands?: readonly Handover[]; round?: RoundEntry;
  /** A check-in day that is on, when this person has written nothing for it. */
  day?: CheckinDay;
}): Wait[] {
  const asOf = looked && localDay(looked.at) < localDay(now) ? { asOf: dayWords(looked.at, now) } : {}, out: Wait[] = [];
  // Only what has just moved: who is still in it nobody can tell from here.
  if (round && round.by !== me && round.value.id !== looked?.round && isGoing(round, false, now)) out.push({ id: waitId("round"), kind: "round", title: `${round.value.name || "A teammate"} started going round the check-ins`, more: "Open to join", at: round.value.began ?? round.at, glance: "A round has started" });
  // Whoever can only read cannot answer any of the rest.
  if (looked?.canWrite === false) return out;
  for (const { b, at } of needs) out.push({ id: waitId("need", b.key), kind: "need", title: `${b.name} needs you`, more: b.text, at, glance: `${b.name} needs you`, ...asOf });
  for (const h of hands) {
    if (h.mine || !callsForMe(h)) continue;
    const rows = h.over ? myRows(h).filter(r => r.state === "have" || r.state === "waits") : waitsForMe(h);
    out.push({ id: waitId("hand", h.who), kind: "hand", title: h.over ? titleOf(h, today) : `${h.name} hands you ${things(rows.length)} until ${backWords(h.back, today)}`, more: listed(rows.map(r => r.text)), at: h.at, ...asOf });
  }
  for (const { b, over } of ended) out.push({ id: waitId("sorted", b.key), kind: "sorted", title: `Was it sorted out in ${over.title}?`, more: b.text, at: over.end, ...asOf });
  if (day && looked?.canWrite && !looked.uncounted) {
    const by = `Check in by ${byWords(day.by, zone, now)}`;
    out.push({ id: waitId("day"), kind: "day", title: now < day.by ? by : "You can still check in", more: "It is a check-in day, and you have not checked in yet", glance: now < day.by ? by : "No check-in yet today" });
  }
  return out;
}
