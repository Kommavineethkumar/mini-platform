// A live round: people in one workspace answer the same cards of a shared deck at the same time. Pure; RoundView.tsx draws it.
//
// The room `round-<deck>` holds one round: `round`, how far it is; `q:<n>`, its cards with the answers to choose from; and
// `a:<n>:<person>`, what somebody chose. The room `decks` says that one is on (`r:<deck>`), so that people can find it.
// Before that it may hold a time that somebody set for one (`t:<deck>`). Nothing starts by itself: a person still starts it.
//
// A round is for fun and is no review: no card comes back sooner or later for it. Everyone sees how many had a card, never who.
// Below THREE answers even that would tell, so nothing is said.
//
// The other kind is for people who are not there at once: a round in one's own time (OwnRound.tsx). Its room `own-<deck>` holds the
// same three kinds of entries, but nobody goes on for the others: each answers when it suits them, until a day that `o:<deck>` in
// the room `decks` has. A first answer stands, since the right one is shown after it.
import type { Pair } from "./decks";
import { shortWho, TAG } from "./team";

export const ROUND_MAX = 10;
export const CHOICES = 4;
/** From this many answers on, how many had a card says nothing about anybody. */
export const THREE = 3;
/** A round that was left lying is not offered any more after this. */
export const ROUND_MS = 2 * 60 * 60_000;
/** So long before its time a round can be started, and so long after it nobody is told of it any more. */
export const EARLY_MS = 10 * 60_000, LATE_MS = 60 * 60_000;
const FRONT_MAX = 600, BACK_MAX = 160;

/** What Mini calls a round while somebody has it open, so they can ask a teammate in: that teammate's Flashcards gets it back. */
export const roundKey = (deck: string): string => `round-${deck}`;
export const deckOfRound = (key: string): string | undefined => (key.startsWith("round-") ? key.slice(6) : undefined);
export const roundRoom = (deck: string): string => `round-${deck}`;
export const ownKey = (deck: string): string => `own-${deck}`;
export const deckOfOwn = (key: string): string | undefined => (key.startsWith("own-") ? key.slice(4) : undefined);
export const ownRoom = (deck: string): string => `own-${deck}`;
/** How long how a round went can still be seen after its last day. */
export const AFTER_DAYS = 7;
export const ROUND = "round";
export const questionEntry = (n: number): string => `q:${n}`;
export const answerEntry = (n: number, person: string): string => `a:${n}:${person}`;

/** `n` is the card everyone sees, -1 while people come in. `tag` tells one round from the next. */
export interface Round { tag: string; name: string; from: string; who: string; cards: number; n: number; shown: boolean; over: boolean }
/** `card`: its id in the shared deck, by which the ways people left to remember it are found (ways.ts). */
export interface Question { tag: string; front: string; choices: string[]; right: number; card?: string }
export interface Pick { tag: string; pick: number }
export type RoundValue = Round | Question | Pick;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown, from: number, to: number): v is number => Number.isInteger(v) && (v as number) >= from && (v as number) <= to;
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.trim() !== "" && v.length <= max;

export function roundProblem(id: string, v: unknown): string | null {
  if (!isObj(v) || typeof v.tag !== "string" || !TAG.test(v.tag)) return "not of a round";
  if (id === ROUND) return text(v.name, 200) && text(v.from, 200) && shortWho(v.who) && count(v.cards, 1, ROUND_MAX) && count(v.n, -1, v.cards - 1) && typeof v.shown === "boolean" && typeof v.over === "boolean" ? null : "not a round";
  if (/^q:\d$/.test(id)) return text(v.front, FRONT_MAX) && Array.isArray(v.choices) && v.choices.length >= 2 && v.choices.length <= CHOICES && v.choices.every((c) => text(c, BACK_MAX)) && count(v.right, 0, v.choices.length - 1) && (v.card === undefined || (typeof v.card === "string" && TAG.test(v.card))) ? null : "not a card of a round";
  return /^a:\d:./.test(id) && count(v.pick, 0, CHOICES - 1) ? null : "not an answer";
}

const same = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
function mixed<T>(list: readonly T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j] as T, out[i] as T]; }
  return out;
}

/** The cards of a round, picked by chance, each with its own answer among others of the deck. Empty when the deck has too few
 *  different answers to choose from. The wrong ones are about as long as the right one, so its length does not give it away. */
export function questions(cards: readonly (Pair & { shared?: { id: string } })[], tag: string, random: () => number = Math.random): Question[] {
  const fit = cards.filter((c) => c.front.length <= FRONT_MAX && c.back.length <= BACK_MAX);
  const backs = [...new Map(fit.map((c) => [same(c.back), c.back])).values()];
  if (backs.length < CHOICES) return [];
  // A question with two answers in the deck: neither may be offered as a wrong one for the other.
  const right = new Map<string, Set<string>>();
  for (const c of fit) right.set(same(c.front), (right.get(same(c.front)) ?? new Set()).add(same(c.back)));
  const out: Question[] = [], asked = new Set<string>();
  for (const c of mixed(fit, random)) {
    const front = same(c.front);
    if (asked.has(front) || out.length === ROUND_MAX) continue;
    const wrong = mixed(backs.filter((b) => !right.get(front)?.has(same(b)) && same(b) !== front), random)
      .map((b) => ({ b, off: Math.abs(b.length - c.back.length) })).sort((x, y) => x.off - y.off).slice(0, 2 * CHOICES).map(({ b }) => b);
    if (wrong.length < CHOICES - 1) continue;
    asked.add(front);
    const choices = mixed([c.back, ...mixed(wrong, random).slice(0, CHOICES - 1)], random);
    out.push({ tag, front: c.front, choices, right: choices.indexOf(c.back), ...(c.shared ? { card: c.shared.id } : {}) });
  }
  return out;
}

// ---------------------------------------------------------------- a round as it stands

export interface Entry { id: string; value: RoundValue; by: string }
export interface Table { round: Round; questions: Question[]; /** For each card, who chose what. */ picks: Map<string, number>[] }

/** The round in a room, or undefined when there is none or its cards are not all there yet. An answer counts for whoever wrote it. */
export function tableOf(entries: readonly Entry[]): Table | undefined {
  const round = entries.find((e) => e.id === ROUND)?.value as Round | undefined;
  if (!round) return undefined;
  const all = new Map(entries.filter((e) => e.value.tag === round.tag).map((e) => [e.id, e]));
  const cards = Array.from({ length: round.cards }, (_, n) => all.get(questionEntry(n))?.value as Question | undefined);
  if (cards.some((q) => !q)) return undefined;
  const picks = cards.map((q, n) => new Map([...all.values()].flatMap((e): [string, number][] => {
    const { pick } = e.value as Pick;
    return e.id === answerEntry(n, e.by) && pick < (q?.choices.length ?? 0) ? [[e.by, pick]] : [];
  })));
  return { round, questions: cards as Question[], picks };
}

/** Who goes on to the next card: who started the round, and when they left, one of those who are still there. */
export const leader = (round: Round, here: readonly string[]): string | undefined => (here.includes(round.from) ? round.from : [...here].sort()[0]);

/** "3 of 4 had it", or nothing when so few answered that it would tell who. */
export function hadIt(t: Table, n: number): string {
  const picks = [...(t.picks[n]?.values() ?? [])], had = picks.filter((p) => p === t.questions[n]?.right).length;
  if (picks.length < THREE) return "";
  return had === picks.length ? "Everyone had it." : had === 0 ? "Nobody had it." : `${had} of ${picks.length} had it.`;
}

/** The first card somebody has not answered, or how many there are when they have answered them all. */
export function nextFor(t: Table, me: string): number {
  const n = t.picks.findIndex((p) => !p.has(me));
  return n < 0 ? t.questions.length : n;
}
/** How many people answered a card or more. */
export const answered = (t: Table): number => new Set(t.picks.flatMap((p) => [...p.keys()])).size;

/** A card to look at after a round. */
export interface Seen extends Pair { card?: string }

/** How it went for one person, for their own eyes. `few`: cards they had and most others did not, so a way of theirs to remember
 *  one is worth the most there. With fewer than THREE answers nothing is said of the others. */
export function mine(t: Table, me: string): { answered: number; had: number; missed: Seen[]; few: Seen[] } {
  const out = { answered: 0, had: 0, missed: [] as Seen[], few: [] as Seen[] };
  for (const [n, q] of t.questions.entries()) {
    const pick = t.picks[n]?.get(me);
    if (pick === undefined) continue;
    const seen: Seen = { front: q.front, back: q.choices[q.right] ?? "", ...(q.card ? { card: q.card } : {}) };
    out.answered++;
    if (pick !== q.right) { out.missed.push(seen); continue; }
    out.had++;
    const picks = [...(t.picks[n]?.values() ?? [])];
    if (picks.length >= THREE && picks.filter((p) => p === q.right).length * 2 < picks.length) out.few.push(seen);
  }
  return out;
}
