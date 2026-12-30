// Ask for a look: someone in a session shared with a team asks one teammate to look at a card, or at the whole session, and the
// card then says where that stands, to everyone: "Waiting for Ben", then "Ben: looks good" or Ben's own words. It follows Canvas's
// "Ask someone" (apps/canvas/src/asks.ts) and says the same things the same way.
//
// - An ask is an ordinary item of the session's room (lookItems.ts), so everyone sees it as it is made and answered. One for each
//   card and person asked; only the one who asked takes it back, and only the one who was asked answers it.
// - The one who was asked is told where Creative tells people things: on the list of sessions ("Asha asked you to look at 2
//   things", waitingFor.ts), on the card itself, and with a note at once when they have the session open; and in their inbox, as
//   whoever asked is when they answer (lookNotice.ts).
// - A card that is deleted takes its asks along, and brings them back with its Undo (model.ts removalOf).
// - A Creative that does not know asks leaves them out: its board is as it was.
//
// Everything here is pure; useLooks.tsx writes, CardLooks.tsx draws.
import { NOT_LATE } from "./late";
import { askLookProblem, type AskLook } from "./lookItems";
import type { Entry, Item, Person } from "./model";

export * from "./lookItems";

/** An ask as the board shows it. */
export interface LookView { id: string; value: AskLook }
export interface Looks {
  /** The asks about each card that is there, first one first; those about the whole session are under `WHOLE`. */
  on: ReadonlyMap<string, readonly LookView[]>;
  /** The ones this person was asked and has not answered: cards in the order they were asked, then the whole session. */
  mine: readonly LookView[];
}
/** The key of the asks about the whole session: no card has it. */
export const WHOLE = "";
export const NO_LOOKS: Looks = { on: new Map(), mine: [] };

const byAsked = (a: LookView, b: LookView) => a.value.at - b.value.at || (a.id < b.id ? -1 : 1);
const inTurn = (a: LookView, b: LookView) => Number(!a.value.card) - Number(!b.value.card) || byAsked(a, b);
const text = (l: Looks): string => JSON.stringify([...l.on.values()]);

/** The session's asks. `last` is handed back when none of them changed, so a vote redraws none of it. */
export function looksOf(entries: readonly Entry<Item>[], me: string, last: Looks = NO_LOOKS): Looks {
  const found = entries.filter((e): e is LookView => e.value.t === "asklook" && askLookProblem(e.value as unknown as Record<string, unknown>) === null);
  if (found.length === 0) return NO_LOOKS;
  const cards = new Set(entries.flatMap((e) => (e.value.t === "card" ? [e.id] : [])));
  const on = new Map<string, LookView[]>();
  for (const { id, value } of found.sort(byAsked)) {
    const key = value.card ?? WHOLE;
    if (key !== WHOLE && !cards.has(key)) continue;
    const list = on.get(key);
    if (list) list.push({ id, value }); else on.set(key, [{ id, value }]);
  }
  const open = [...on.values()].flat().filter((l) => l.value.to.id === me && !l.value.answer);
  const next: Looks = { on, mine: open.sort(inTurn) };
  return text(next) === text(last) ? last : next;
}

/** What this person was asked to look at after `v`, round again to the first; null when nothing else waits. */
export function nextLook(l: Looks, v: LookView): LookView | null {
  const others = l.mine.filter((m) => m.id !== v.id);
  return others.find((m) => inTurn(v, m) < 0) ?? others[0] ?? null;
}

// ------------------------------------------------------------------ words

/** "Ben", "Ben and Cy", "Ben, Cy and Di". */
export const namesText = (names: readonly string[]): string =>
  names.length < 2 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** What the list of sessions says to the one who was asked: "Asha asked you to look at 2 things". */
export function askedText(mine: readonly LookView[]): string {
  const askers = [...new Map(mine.map((l) => [l.value.by.id, l.value.by.name])).values()];
  const who = askers.length > 2 ? `${askers[0]} and ${askers.length - 1} others` : namesText(askers);
  return `${who} asked you to look at ${mine.length > 1 ? `${mine.length} things` : mine[0]?.value.card ? "a card" : "this session"}`;
}

/** Why someone who has not answered yet is not asked twice. */
export const already = (l: AskLook, me: string): string => `${l.by.id === me ? "You" : l.by.name} already asked ${l.to.name} to look at this.`;

/** The answers to this person's asks that came in after `since`, first one first. `late`: written before it, but came after (late.ts). */
export const answersSince = (l: Looks, me: string, since: number, late: ReadonlySet<string> = NOT_LATE): LookView[] =>
  [...l.on.values()].flat().filter((v) => v.value.by.id === me && v.value.to.id !== me && !!v.value.answer && (v.value.answer.at > since || late.has(v.id)))
    .sort((a, b) => (a.value.answer?.at ?? 0) - (b.value.answer?.at ?? 0));
/** What the list says to the one who asked: "2 answers in since you looked". */
export const answersText = (n: number): string => `${n} ${n === 1 ? "answer" : "answers"} in since you looked`;

/** What a card, or the line for the whole session, says of its asks. */
export interface LookLine {
  key: string;
  is: "waiting" | "good" | "change";
  /** "Waiting for Ben", "Ben", "Ben and Cy", "You". */
  who: string;
  /** What to look at, or the words of who would change something. */
  words?: string;
  /** The asks it is about. */
  of: readonly LookView[];
}

/**
 * The lines everyone sees, without the ask that still waits for `me` (which is drawn with its buttons): people of whom the same is
 * said share a line, but an ask of `me` has its own, so that each can be taken back.
 */
export function linesOf(list: readonly LookView[], me: string): LookLine[] {
  const out: (LookLine & { names: string[]; of: LookView[] })[] = [];
  const add = (key: string, is: LookLine["is"], v: LookView, words?: string) => {
    const name = v.value.to.id === me ? "You" : v.value.to.name, there = out.find((l) => l.key === key);
    if (there) { there.of.push(v); if (name === "You") there.names.unshift(name); else there.names.push(name); }
    else out.push({ key, is, who: "", names: [name], of: [v], ...(words ? { words } : {}) });
  };
  for (const v of list) {
    const { answer, note, to, by } = v.value;
    if (answer?.change) add(v.id, "change", v, answer.change);
    else if (answer) add("good", "good", v);
    else if (to.id !== me) add(by.id === me ? v.id : `waiting:${note ?? ""}`, "waiting", v, note);
  }
  return out.map(({ names, ...l }) => ({ ...l, who: l.is === "waiting" ? `Waiting for ${namesText(names)}` : namesText(names) }));
}

// ------------------------------------------------------------------ who can be asked

export interface LookPerson { person: Person; label: string }
/** Everyone but me, by name; two people of one name are told apart by their e-mail address. */
export function askable(people: readonly { id: string; name: string; email?: string }[], me: string): LookPerson[] {
  const others = people.filter((p) => p.id !== me), times = (n: string) => others.filter((p) => p.name.toLowerCase() === n.toLowerCase()).length;
  return [...others].sort((a, b) => a.name.localeCompare(b.name) || (a.email ?? "").localeCompare(b.email ?? ""))
    .map((p) => ({ person: { id: p.id, name: p.name.slice(0, 120) }, label: times(p.name) > 1 && p.email ? `${p.name}, ${p.email}` : p.name }));
}
