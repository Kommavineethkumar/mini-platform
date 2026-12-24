// "Get ready for what is next" (Labs, `labsGetReady`, off by default): one card shortly before a meeting, with who is coming, what to talk
// about, what last time left, and what the person wanted to have ready. Pure: it only gathers what Schedule already shows in the
// event itself, so nobody sees more here than there. GetReadyCard.tsx draws it.
import type { Brought } from "./bring";
import { dueSaid, type Left, type NextStep } from "./cameOfIt";
import { MINUTE, addDays, expandEvents, startOfDay, type Occurrence, type Person, type Stored } from "./model";
import { samePerson } from "./freeTime";
import { hasOthers, type Attending, type Turnout } from "./replies";
import type { LastTime, TalkPoint } from "./talk";

/** The card is there from this long before the start until this long after it. */
export const READY_BEFORE_MIN = 30, READY_AFTER_MIN = 10;
/** The most lines each part shows; the event itself has the rest. */
export const PART_MAX = 3;
/** How far back last time is looked for: as long as what a meeting left behind is kept. */
const BACK_DAYS = 90;

/** The meeting to get ready for: the next of the person's own that is near enough. `mine`: they are on it, and did not say no. */
export function readyFor(occurrences: readonly Occurrence[], now: number, mine: (o: Occurrence) => boolean): Occurrence | null {
  const near = occurrences.filter((o) => o.value.about === undefined && o.value.end > now && o.value.start - now <= READY_BEFORE_MIN * MINUTE && now - o.value.start < READY_AFTER_MIN * MINUTE && mine(o));
  // One that is about to start comes before one that has begun: that is the one there is still time for.
  return near.sort((a, b) => Number(a.value.start <= now) - Number(b.value.start <= now) || a.value.start - b.value.start || (a.id < b.id ? -1 : 1))[0] ?? null;
}

const names = (people: readonly Attending[], most = 3): string => {
  const all = people.map((p) => p.person.name.trim()).filter(Boolean), some = all.slice(0, most), more = all.length - some.length;
  if (more > 0) return `${some.join(", ")} and ${more} more`;
  return some.length < 2 ? some.join("") : `${some.slice(0, -1).join(", ")} and ${some[some.length - 1]}`;
};

/** "With Asha and Ben." before anyone answered, then "Asha is coming. Ben can’t. Kim has not answered." Empty when nobody else is on it. */
export function whoSaid(t: Turnout | undefined, o: Occurrence, me: Person): string {
  if (!t || !hasOthers(t)) {
    const others = o.private || !t ? o.value.attendees.filter((p) => !samePerson(p, me)) : [];
    return others.length > 0 ? `With ${names(others.map((person) => ({ person }) as Attending))}.` : "";
  }
  const others = t.people.filter((p) => !p.me);
  if (t.coming === null) return others.length > 0 ? `With ${names(others)}.` : "";
  const of = (a: Attending["answer"]) => others.filter((p) => p.answer === a);
  const [yes, maybe, no, none] = [of("yes"), of("maybe"), of("no"), of(null)];
  return [
    yes.length > 0 && `${names(yes)} ${yes.length === 1 ? "is" : "are"} coming.`, maybe.length > 0 && `Maybe ${names(maybe)}.`,
    no.length > 0 && `${names(no)} can’t.`, none.length > 0 && `${names(none)} ${none.length === 1 ? "has" : "have"} not answered.`,
  ].filter(Boolean).join(" ");
}

export interface EarlierLeft { start: number; day: string; left: Left }
/** The latest earlier time of a repeating event that left something behind: a decision or a next step. */
export function leftLastTime(event: Stored, before: number, leftOf: (day: string) => Left): EarlierLeft | null {
  if ((event.value.repeat ?? "none") === "none") return null;
  const earlier = expandEvents([event], { start: addDays(startOfDay(before), -BACK_DAYS), end: before }).filter((o) => o.value.start < before).sort((a, b) => b.value.start - a.value.start);
  for (const o of earlier) {
    const left = leftOf(o.day);
    if (left.outcomes.length + left.steps.length > 0) return { start: o.value.start, day: o.day, left };
  }
  return null;
}

export interface Line { id: string; text: string; /** Whose it is and when it is due. */ sub?: string }
export interface Part { lines: Line[]; /** How many more the event has. */ more: number }
const part = (lines: Line[]): Part => ({ lines: lines.slice(0, PART_MAX), more: Math.max(0, lines.length - PART_MAX) });

const stepSub = (s: NextStep, me: Person): string => `${samePerson(s.who, me) ? "You" : s.who.name}${s.due ? `, by ${dueSaid(s.due)}` : ""}${s.task?.state === "made" ? ", on the Board" : ""}`;

export interface GetReady {
  who: string;
  talk: Part;
  /** What last time left: the points nobody got to, then the next steps, the person's own first. `start` is when that was, null without any. */
  last: Part & { start: number | null };
  things: { items: Brought[]; more: number };
}

export function gather(o: { who: string; points: readonly TalkPoint[]; open: LastTime | null; left: EarlierLeft | null; things: readonly Brought[]; me: Person }): GetReady {
  const points = o.points.filter((p) => !p.done).map((p) => ({ id: p.id, text: p.text }));
  const steps = o.left ? [...o.left.left.steps].sort((a, b) => Number(samePerson(b.who, o.me)) - Number(samePerson(a.who, o.me))).map((s) => ({ id: s.id, text: s.text, sub: stepSub(s, o.me) })) : [];
  const open = (o.open?.points ?? []).map((p) => ({ id: p.id, text: p.text, sub: "Not talked about yet" }));
  const start = Math.max(o.open?.start ?? 0, steps.length > 0 ? o.left?.start ?? 0 : 0);
  return {
    who: o.who, talk: part(points), last: { ...part([...open, ...steps]), start: start || null },
    things: { items: o.things.slice(0, PART_MAX + 1), more: Math.max(0, o.things.length - PART_MAX - 1) },
  };
}

/** Whether there is anything to get ready with. Who is coming alone is on the card already. */
export const hasReady = (r: GetReady): boolean => r.talk.lines.length + r.last.lines.length + r.things.items.length > 0;
