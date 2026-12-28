// "Ask for a look": how a look stands, as pure functions (docs/design/collaboration-framework.md, "Asking for a look"). A look is a
// question with the answers "Looks good" and "Needs changes" that names people (sdk/types/itemQuestion.ts), so who answered is the
// question's own count. What is added here is who has not, and whether the item was changed after somebody said it looks good.
import type { Message } from "@mini/types";
import { askedOf, isLook, lookSaid, parseQuestion, settledLook, tallyOf, type Question, type Slot, type Tally } from "@mini/types/itemQuestion";
import { DID_ITS_DISCUSSION, DID_SHELF, type ActivityEntry } from "@mini/types/teamActivity";
import { namesOf } from "./itemQuestionLogic";

export interface Look {
  open: boolean;
  /** By user id: who says it looks good, who asks for changes, and who was asked and has said neither. */
  good: string[];
  changes: string[];
  left: string[];
  /** Of `good`: somebody else changed the item after they said so. */
  before: string[];
  via: Tally["via"];
  /** One yes is enough. */
  any: boolean;
}

/** The look asked for last. */
export function lastLook(messages: Iterable<Message>): { m: Message; q: Question } | null {
  let last = null as { m: Message; q: Question } | null;
  for (const m of messages) {
    const q: Question | null = m.seq > (last?.m.seq ?? 0) ? parseQuestion(m) : null;
    if (q && isLook(m, q)) last = { m, q };
  }
  return last;
}

/** What Mini says was done, which leaves the item itself as it was. */
const leftAlone = (did: string | undefined): boolean => !!did && (did === DID_SHELF || did === DID_ITS_DISCUSSION || did.startsWith("handed it "));

/** How it stands, or null when the answers of a closed one are no longer kept. Times are the Portal's, so no computer's clock matters. */
export function lookOf(m: Message, q: Question, slots: Iterable<Slot>, changes: readonly ActivityEntry[], now: number): Look | null {
  const all = [...slots], t = tallyOf(m, q, all, now);
  if (t.lost) return null;
  const [good, needs] = t.picked, said = new Map(all.flatMap((s) => (s.kind === "pick" && s.message === m.id ? [[s.by, s.at] as const] : [])));
  // An entry keeps only the time of the last thing done. When that was nothing to the item itself, what came before it is not known, and nothing is said.
  const real = changes.filter((c) => !leftAlone(c.did.at(-1)));
  return {
    open: t.open, good, changes: needs, via: t.via, any: lookSaid(q.text).any,
    left: settledLook(m, q, good) ? [] : askedOf(m).filter((id) => !good.includes(id) && !needs.includes(id)),
    before: good.filter((id) => real.some((c) => c.by.id !== id && c.at > (said.get(id) ?? Number.POSITIVE_INFINITY))),
  };
}

const upper = (s: string): string => s.charAt(0).toLocaleUpperCase() + s.slice(1);
/** "Dana asks for changes. Looks good to you and Priya. Waiting for Leo." */
export function lookWords(l: Look, me: string | undefined, nameOf: (address: string) => string): string {
  const names = (who: readonly string[], via?: Tally["via"]) => namesOf(who, me, nameOf, via), one = (who: readonly string[]) => who.length === 1 && who[0] !== me;
  return [
    l.changes.length && `${upper(names(l.changes, l.via))} ${one(l.changes) ? "asks" : "ask"} for changes.`,
    l.good.length && `Looks good to ${names(l.good, l.via)}.`,
    l.before.length && `Changed since ${names(l.before)} looked.`,
    l.left.length && (l.open ? `Waiting for ${names(l.left)}.${l.any && l.left.length > 1 ? " One yes is enough." : ""}` : `${upper(names(l.left))} ${one(l.left) ? "has" : "have"} not answered.`),
  ].filter(Boolean).join(" ");
}
