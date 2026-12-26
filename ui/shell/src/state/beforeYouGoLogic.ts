// Before somebody is away, as pure functions (docs/design/collaboration-framework.md, "Before you go"): which items wait on them, and
// the words for it. `beforeYouGo.ts` feeds these; what became of the ones they handed over is awayHandedLogic.ts.
//
// The index, a notification and a question's entry were written by a teammate's Mini and are read by their own rules before they come
// here. What this window does not know is not guessed: an item is only listed for something it can see.
import type { DiscussionEntry } from "@mini/types/discussionIndex";
import type { OrgNotification } from "@mini/types";
import { handedOver, outcomeOf } from "./inboxAnswerLogic";
import { isOpenAsk, type Slot } from "./itemQuestionLogic";

// ------------------------------------------------------------------ what waits on somebody

/** `handed`: it is with them. `named`: a comment names them. `asked`: a question they have not answered. */
export interface Waits { entry: DiscussionEntry; why: "handed" | "named" | "asked"; who: string }
/** A notification and the item of this place that it is about. */
export interface Named { entry: string; note: OrgNotification }
/** The Portal stamps a message and its notification one after the other. */
const SAME_MS = 2000;

/** A comment that names them, and that they have not answered as far as can be told without reading the discussion. */
function unanswered(e: DiscussionEntry, n: OrgNotification, me: string, picked: ReadonlySet<string>): boolean {
  // An answer to them, or that a teammate has what they handed over, names nobody for something to do.
  if (n.kind !== "message" || n.why || n.settled || handedOver(n, me) || outcomeOf(n, me) || picked.has(n.messageId)) return false;
  if (e.last.id === me && e.lastAt >= n.createdAt) return false;
  // Read, and people have written since: whether this person did too is in the messages.
  return n.readAt === null || e.lastAt <= n.createdAt + SAME_MS;
}

/**
 * What waits on `me`: what is with them first, then comments that name them, then questions, each the newest first and each item once.
 * A resolved item waits on nobody, and one that is with somebody else is theirs. `seen`: this person has had the discussion open, so a
 * question in it was put to them too.
 */
export function waitsOnYou(i: { me: string; entries: Iterable<DiscussionEntry>; notes: readonly Named[]; slots: Iterable<Slot>; seen(e: DiscussionEntry): boolean; nameOf(id: string): string | undefined; now: number }): Waits[] {
  const slots = [...i.slots], picked = new Set(slots.flatMap((s) => (s.kind === "pick" && s.by === i.me && s.picks.length ? [s.message] : [])));
  const handed: Waits[] = [], named: (Waits & { at: number })[] = [], asked: (Waits & { at: number })[] = [];
  for (const entry of i.entries) {
    if (entry.resolved) continue;
    if (entry.with) { if (entry.with.to.id === i.me) handed.push({ entry, why: "handed", who: entry.with.by.id === i.me ? "" : entry.with.by.name }); continue; }
    const note = i.notes.filter((n) => n.entry === entry.id && unanswered(entry, n.note, i.me, picked)).map((n) => n.note).sort((a, b) => b.createdAt - a.createdAt)[0];
    if (note) { named.push({ entry, why: "named", who: note.sender.trim() || "A teammate", at: note.createdAt }); continue; }
    const ask = !i.seen(entry) ? undefined : slots.filter((s): s is Extract<Slot, { kind: "ask" }> => isOpenAsk(s, i.now) && s.conversation === entry.conversation && s.by !== i.me && !picked.has(s.message)).sort((a, b) => b.at - a.at)[0];
    if (ask) asked.push({ entry, why: "asked", who: i.nameOf(ask.by) ?? "A teammate", at: ask.at });
  }
  const newest = (l: (Waits & { at: number })[]): Waits[] => l.sort((a, b) => b.at - a.at).map(({ at: _at, ...w }) => w);
  return [...handed.sort((a, b) => (b.entry.with?.at ?? 0) - (a.entry.with?.at ?? 0)), ...newest(named), ...newest(asked)];
}

const things = (n: number): string => (n === 1 ? "1 thing" : `${n} things`);
export const waitsHere = (n: number, place: string): string => `${things(n)} in ${place} ${n === 1 ? "waits" : "wait"} on you`;
export const goTitle = (n: number, place: string): string => `${waitsHere(n, place)}. Hand over what cannot wait, or leave ${n === 1 ? "it" : "them"} for when you are back.`;
export const whyWaits = (w: Waits): string =>
  (w.why === "handed" ? (w.who ? `${w.who} handed it to you` : "It is with you") : w.why === "named" ? `${w.who} named you in a comment` : `${w.who} asks a question here`);
/** What the button does. */
export const handWords = (n: number): string => `Hand over ${things(n)}`;
