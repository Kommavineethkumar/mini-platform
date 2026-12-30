// Decks and cards as they are kept, and every rule about them. Pure: the worker reads and writes (store.ts), the view draws.
//
// How a deck is kept. One small record per deck, `deck:<id>`: its name and a running tally of its cards. The cards are in chunks
// of up to 50, `cards:<deck id>:<number>`. The tally says how many cards are due on which day, so the list of decks, the widget
// and "12 cards ready" read no cards at all, whatever the size of the decks, and one answer writes one chunk and the deck record.
// A side of a card holds at most TEXT_MAX characters, so a full chunk of the longest cards stays well under the 1 MB of a value.
import { counted, dayOf, grouped, inMinutes, nextMidnight, onDay } from "./days";
import { type At, cleanPlan, isReady, learnReady, MINUTE, NEW_PLAN, type Plan } from "./schedule";
import { keptSource, type SourceRef } from "./source";
import { cleanMark, cleanTeam, isDay, type Mark, type News, putBack, takenOut, type TeamLink, touched } from "./team";

export const TEXT_MAX = 1000;
export const NAME_MAX = 60;
export const CHUNK_CARDS = 50;
export const DECK_CARDS_MAX = 5000;
export const DECKS_MAX = 200;
export const NEW_PER_DAY = 10;
export const NEW_PER_DAY_MAX = 200;
/** How many more new cards "Learn more" adds for today. */
export const MORE_NEW = 10;
/** The deck a card goes to when there is none yet and none was named. */
export const FIRST_DECK = "My cards";

/** `shared`: which card of the workspace's deck this is, in a deck that is shared (team.ts). `source`: where it came from, with the words
 *  it is from (source.ts), and `made`, what it said then. */
export interface Card { id: string; front: string; back: string; paused?: true; plan: Plan; shared?: Mark; source?: SourceRef; made?: string }
/** A card as its deck is read. `news`: what somebody else did to it since the person last looked. */
export interface CardRow extends Card { news?: keyof News }
export interface Pair { front: string; back: string }
/** How the cards of a deck are answered in a review: turned over, or the answer typed or picked first. */
export type How = "flip" | "type" | "pick";
export const HOWS: readonly How[] = ["flip", "type", "pick"];

export interface Deck {
  v: 1;
  id: string;
  name: string;
  createdAt: number;
  changedAt: number;
  /** The number of the next card. Ids are never used twice. */
  seq: number;
  /** The chunks and how many cards each holds. */
  chunks: [number, number][];
  /** The tally: all cards, the paused ones, the new ones, the times of those being learned, and the rest by the day they are due. */
  total: number;
  paused: number;
  fresh: number;
  learn: number[];
  days: Record<string, number>;
  /** New cards begun on `day`, and how many more than usual the person asked for. */
  begun: { day: number; count: number; extra: number };
  /** How many answers were given on each of the last days, by the day. */
  answers?: Record<string, number>;
  /** What was answered on each day of the last year, in a few characters a day (progress.ts). Only the Progress page takes it apart. */
  history?: string;
  /** The workspace's deck this one is a copy of, when it is shared. */
  team?: TeamLink;
  /** The day by which the person wants to have begun every card of a deck of their own. A shared deck has its own (`team.by`). */
  by?: number;
  /** How the person answers its cards. Left out when they turn them over. It is theirs alone, also in a shared deck. */
  how?: Exclude<How, "flip">;
}

/** A refusal in words for a person. */
export class Refusal extends Error {
  constructor(message: string, readonly code = "invalid_input") { super(message); }
}

export const DECK_GONE = "That deck is no longer here.";
/** The card on screen was deleted, moved or answered somewhere else: a review goes on with the next one. */
export const CARD_GONE = "That card is no longer in this deck.";
export const CARD_ANSWERED = "That card was answered somewhere else just now.";

export const at = (ms: number): At => ({ ms, day: dayOf(ms) });

// ---------------------------------------------------------------- text

/** The first `max` characters, and never half of an emoji. */
export const cutTo = (s: string, max: number): string => s.slice(0, max).replace(/\p{Cs}$/u, "");

/** A side of a card or a name as it is kept: no odd control characters, no half of an emoji that was cut through, no space at the ends, line breaks as they are. */
export function tidy(v: unknown): string {
  if (typeof v !== "string") return "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: these are the characters to take out
  return v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/\p{Cs}/gu, "").replace(/[^\S\n]+$/gm, "").trim();
}
export const tidyName = (v: unknown): string => tidy(v).replace(/\s+/g, " ").trim();

/** Why this cannot be a card, or null. */
export function pairProblem(p: Pair): string | null {
  if (!p.front) return "Write the front of the card.";
  if (!p.back) return "Write the back of the card.";
  if (p.front.length > TEXT_MAX || p.back.length > TEXT_MAX) return `Keep each side to ${grouped(TEXT_MAX)} characters.`;
  return null;
}
export function nameProblem(name: string): string | null {
  if (!name) return "Give the deck a name.";
  return name.length > NAME_MAX ? `Keep the deck's name to ${NAME_MAX} characters.` : null;
}

/** Two cards with the same key are the same card: capitals and spacing do not count. */
const plain = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
export const pairKey = (p: Pair): string => `${plain(p.front)}\n${plain(p.back)}`;
export const turned = (p: Pair): Pair => ({ front: p.back, back: p.front });

export interface AddPlan { add: Pair[]; skipped: Pair[] }

/** Which of `pairs` are new to a deck that holds `have`. With `both`, each also makes the card with its sides swapped, unless it is made from a gap (gaps.ts). */
export function planAdd(have: ReadonlySet<string>, pairs: readonly (Pair & { gap?: true })[], both: boolean): AddPlan {
  const seen = new Set(have);
  const add: Pair[] = [], skipped: Pair[] = [];
  const take = (p: Pair) => { const key = pairKey(p); if (seen.has(key)) return false; seen.add(key); add.push(p); return true; };
  for (const p of pairs) {
    const front = take(p);
    if (!(both && !p.gap && take(turned(p))) && !front) skipped.push(p);
  }
  return { add, skipped };
}

/** The cards that ask the same as `front`, whatever their answer. */
export function sameFront<T extends Pair>(cards: readonly T[], front: string): T[] {
  const asked = plain(front);
  return asked ? cards.filter((c) => plain(c.front) === asked) : [];
}

/** Words without accents and capitals, for finding. */
export const folded = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** The cards that hold every word of `query`, on either side. */
export function findCards<T extends Pair>(cards: readonly T[], query: string): T[] {
  const words = folded(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [...cards];
  return cards.filter((c) => { const text = folded(`${c.front}\n${c.back}`); return words.every((w) => text.includes(w)); });
}

// ---------------------------------------------------------------- stored values, read with care

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const whole = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback);

export function newDeck(id: string, name: string, ms: number): Deck {
  return { v: 1, id, name, createdAt: ms, changedAt: ms, seq: 1, chunks: [], total: 0, paused: 0, fresh: 0, learn: [], days: {}, begun: { day: 0, count: 0, extra: 0 } };
}

/** A stored deck record made safe, or null when it is not one. */
export function cleanDeck(v: unknown): Deck | null {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || typeof v.name !== "string" || !v.name) return null;
  const days: Record<string, number> = {};
  // Plain loops here and below: a deck can have a few hundred days, and the widget goes through all of them in a few milliseconds.
  if (isObj(v.days)) for (const day in v.days) { const n = whole(v.days[day]); if (n > 0 && +day >= 0) days[day] = n; }
  const answers: Record<string, number> = {};
  if (isObj(v.answers)) for (const day in v.answers) { const n = whole(v.answers[day]); if (n > 0 && +day >= 0) answers[day] = n; }
  const begun = isObj(v.begun) ? v.begun : {}, team = cleanTeam(v.team);
  return {
    v: 1, id: v.id, name: v.name, createdAt: whole(v.createdAt), changedAt: whole(v.changedAt), seq: Math.max(1, whole(v.seq, 1)),
    chunks: (Array.isArray(v.chunks) ? v.chunks : []).filter((c): c is [number, number] => Array.isArray(c) && Number.isInteger(c[0]) && whole(c[1]) > 0).map(([n, c]) => [n, c]),
    total: whole(v.total), paused: whole(v.paused), fresh: whole(v.fresh),
    learn: (Array.isArray(v.learn) ? v.learn : []).filter((t): t is number => typeof t === "number" && Number.isFinite(t)),
    days, begun: { day: whole(begun.day), count: whole(begun.count), extra: whole(begun.extra) }, ...(Object.keys(answers).length ? { answers } : {}), ...(typeof v.history === "string" && v.history ? { history: v.history } : {}), ...(team ? { team } : {}), ...(isDay(v.by) ? { by: v.by } : {}), ...(v.how === "type" || v.how === "pick" ? { how: v.how } : {}),
  };
}

export function cleanCards(v: unknown): Card[] {
  const list = isObj(v) && Array.isArray(v.cards) ? v.cards : [];
  return list.flatMap((c: unknown) => {
    if (!isObj(c) || typeof c.id !== "string") return [];
    const front = tidy(c.front), back = tidy(c.back), shared = cleanMark(c.shared), source = keptSource(c.source);
    return front && back ? [{ id: c.id, front, back, ...(c.paused === true ? { paused: true as const } : {}), plan: cleanPlan(c.plan), ...(shared ? { shared } : {}), ...(source ? { source, ...(typeof c.made === "string" ? { made: c.made } : {}) } : {}) }] : [];
  });
}

/** A card as it stands, in a few characters: when it is still the same, nobody has changed or practised it since. */
export function markOf(c: Card): string {
  const p = c.plan, text = JSON.stringify([c.front, c.back, !!c.paused, p.k, p.step, p.due, p.ivl, p.ease, p.reps, p.lapses]);
  return short(text);
}
function short(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length.toString(36)}.${(h >>> 0).toString(36)}`;
}
/** The same for a whole deck: its name, its day, whom it is shared with, and every card. Not when it was saved, so a change that was taken back leaves it the same. */
export const deckMark = (b: Book): string => short(JSON.stringify([b.deck.name, b.deck.by ?? null, b.deck.team?.id ?? null, allCards(b).map((c) => [c.id, markOf(c)]).sort(([a = ""], [z = ""]) => (a < z ? -1 : 1))]));

// ---------------------------------------------------------------- changing a deck

/** A deck and those of its chunks that were read. `touched` are the chunks to write back. */
export interface Book { deck: Deck; chunks: Map<number, Card[]>; touched: Set<number> }

/** A card's id is its chunk's number and its own: "3-141". So one card is found without reading the others. */
export const chunkOf = (cardId: string): number | null => { const m = /^(\d{1,6})-\d{1,9}$/.exec(cardId); return m ? Number(m[1]) : null; };
export const orderOf = (cardId: string): number => Number(cardId.slice(cardId.indexOf("-") + 1)) || 0;
export const allCards = (book: Book): Card[] => [...book.chunks.values()].flat().sort((a, b) => orderOf(a.id) - orderOf(b.id));

/** Put a card into the tally (`by` 1) or take it out (-1). */
function tally(deck: Deck, card: Card, by: 1 | -1): void {
  deck.total = Math.max(0, deck.total + by);
  if (card.paused) { deck.paused = Math.max(0, deck.paused + by); return; }
  if (card.plan.k === "new") { deck.fresh = Math.max(0, deck.fresh + by); return; }
  if (card.plan.k === "learn") {
    if (by === 1) { deck.learn.push(card.plan.due); deck.learn.sort((a, b) => a - b); return; }
    const i = deck.learn.indexOf(card.plan.due);
    if (i >= 0) deck.learn.splice(i, 1);
    return;
  }
  const n = (deck.days[card.plan.due] ?? 0) + by;
  if (n > 0) deck.days[card.plan.due] = n;
  else delete deck.days[card.plan.due];
}

function resize(deck: Deck, chunk: number, size: number): void {
  const entry = deck.chunks.find(([n]) => n === chunk);
  if (size === 0) deck.chunks = deck.chunks.filter(([n]) => n !== chunk);
  else if (entry) entry[1] = size;
  else deck.chunks.push([chunk, size]);
}

const room = (deck: Deck, chunk: number) => CHUNK_CARDS - (deck.chunks.find(([n]) => n === chunk)?.[1] ?? 0);

/** The chunks the next `count` cards go to: the ones with room first, then new ones. The worker reads those before it adds. */
export function chunksFor(deck: Deck, count: number): number[] {
  const out: number[] = [];
  let left = count;
  for (const [n, size] of deck.chunks) {
    if (left <= 0) return out;
    if (size < CHUNK_CARDS) { out.push(n); left -= CHUNK_CARDS - size; }
  }
  for (let n = deck.chunks.reduce((max, [c]) => Math.max(max, c), 0) + 1; left > 0; n++) { out.push(n); left -= CHUNK_CARDS; }
  return out;
}

function put(book: Book, chunk: number, card: Card): Card {
  const cards = book.chunks.get(chunk) ?? [];
  cards.push(card);
  book.chunks.set(chunk, cards);
  book.touched.add(chunk);
  resize(book.deck, chunk, cards.length);
  tally(book.deck, card, 1);
  return card;
}

/** Add one card. The chunk it goes to must have been read (`chunksFor`). */
export function addCard(book: Book, { shared: _elsewhere, ...card }: Omit<Card, "id" | "plan"> & { plan?: Plan }): Card {
  touched(book.deck);
  return insertCard(book, card);
}
/** The same for a card that comes from the workspace's deck, or goes back to it: it keeps its mark, and nobody is told of it. */
export function insertCard(book: Book, card: Omit<Card, "id" | "plan"> & { plan?: Plan }): Card {
  if (book.deck.total >= DECK_CARDS_MAX) throw new Refusal(`A deck holds up to ${grouped(DECK_CARDS_MAX)} cards. Start another deck for the rest.`, "conflict");
  const [chunk = 1] = chunksFor(book.deck, 1);
  return put(book, chunk, { ...card, id: `${chunk}-${book.deck.seq++}`, plan: card.plan ?? { ...NEW_PLAN } });
}

export function cardIn(book: Book, id: string): Card {
  const card = book.chunks.get(chunkOf(id) ?? -1)?.find((c) => c.id === id);
  if (!card) throw new Refusal(CARD_GONE, "not_found");
  return card;
}

export function replaceCard(book: Book, next: Card): Card {
  const chunk = chunkOf(next.id) ?? -1;
  const before = cardIn(book, next.id);
  if (before.front !== next.front || before.back !== next.back) touched(book.deck);
  book.chunks.set(chunk, (book.chunks.get(chunk) ?? []).map((c) => (c.id === next.id ? next : c)));
  book.touched.add(chunk);
  tally(book.deck, before, -1);
  tally(book.deck, next, 1);
  return next;
}

export function removeCard(book: Book, id: string): Card {
  const card = dropCard(book, id);
  takenOut(book.deck, card);
  return card;
}
/** The same for a card that is gone from the workspace's deck already. */
export function dropCard(book: Book, id: string): Card {
  const chunk = chunkOf(id) ?? -1;
  const card = cardIn(book, id);
  const rest = (book.chunks.get(chunk) ?? []).filter((c) => c.id !== id);
  book.chunks.set(chunk, rest);
  book.touched.add(chunk);
  resize(book.deck, chunk, rest.length);
  tally(book.deck, card, -1);
  return card;
}

/** Put a deleted card back under its own id, or, when its place has been filled since, as a card with a new one. */
export function returnCard(book: Book, gone: Card): Card {
  const card = putBack(book.deck, gone);
  const chunk = chunkOf(card.id);
  const taken = chunk === null || orderOf(card.id) >= book.deck.seq || (book.chunks.get(chunk) ?? []).some((c) => c.id === card.id);
  if (chunk === null || taken || room(book.deck, chunk) <= 0 || book.deck.total >= DECK_CARDS_MAX) return insertCard(book, card);
  return put(book, chunk, card);
}

// ---------------------------------------------------------------- what is ready, and what comes next

export function perDay(settings: Record<string, unknown> | undefined): number {
  const v = settings?.newPerDay;
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(NEW_PER_DAY_MAX, Math.round(v)) : NEW_PER_DAY;
}

/** How many new cards a day it takes to have begun `cards` of them by the end of the day `by`, from `day` on. */
export const paceFor = (cards: number, by: number, day: number): number => (by < day ? 0 : Math.min(NEW_PER_DAY_MAX, Math.ceil(cards / (by - day + 1))));
const begunOn = (deck: Deck, day: number): number => (deck.begun.day === day ? deck.begun.count : 0);
/** The day it is to be known by: that of the workspace, once the person learns by it, or the person's own. */
const dayOfDeck = (deck: Deck): number | undefined => (deck.team ? deck.team.by : deck.by);
/** How many new cards a day this deck shows: the person's number, or more when they want to have begun them all by a day. */
export const newADay = (deck: Deck, now: At, limit: number): number => { const by = dayOfDeck(deck); return by === undefined ? limit : Math.max(limit, paceFor(deck.fresh + begunOn(deck, now.day), by, now.day)); };

/** How many new cards this deck may still show today. */
export function newLeft(deck: Deck, now: At, limit: number): number {
  const begun = deck.begun.day === now.day ? deck.begun : { count: 0, extra: 0 };
  return Math.min(deck.fresh, Math.max(0, newADay(deck, now, limit) + begun.extra - begun.count));
}
/** A new card was answered for the first time (1), or that answer was taken back (-1). */
export function begin(deck: Deck, now: At, by: 1 | -1): void {
  if (deck.begun.day !== now.day) deck.begun = { day: now.day, count: 0, extra: 0 };
  deck.begun.count = Math.max(0, deck.begun.count + by);
}
/** How many days back a deck still knows how much was answered. */
export const ANSWER_DAYS = 7;
/** A card was answered on `day` (1), or its last answer was taken back (-1). */
export function countAnswer(deck: Deck, day: number, by: 1 | -1, today = day): void {
  const kept = Object.fromEntries(Object.entries(deck.answers ?? {}).filter(([d]) => +d > today - ANSWER_DAYS && +d <= today)), n = Math.max(0, (kept[day] ?? 0) + by);
  delete kept[day];
  if (n) kept[day] = n;
  if (Object.keys(kept).length) deck.answers = kept; else delete deck.answers;
}
/** Allow MORE_NEW more new cards today. */
export function learnMore(deck: Deck, now: At, limit: number): void {
  if (deck.begun.day !== now.day) deck.begun = { day: now.day, count: 0, extra: 0 };
  deck.begun.extra = Math.max(0, MORE_NEW + deck.begun.count - newADay(deck, now, limit));
}

/** Cards of this deck to review now, new ones within today's limit included. */
export function readyIn(deck: Deck, now: At, limit: number): number {
  let n = deck.learn.filter((t) => learnReady(t, now.ms)).length + newLeft(deck, now, limit);
  for (const day in deck.days) if (+day <= now.day) n += deck.days[day] ?? 0;
  return n;
}

export interface Next { count: number; when: string }

/** The cards that come next after the ones that are ready: first those back within minutes, else those of the first day that has any. */
export function nextUp(decks: readonly Deck[], now: At, limit: number): Next | null {
  const waiting = decks.flatMap((d) => d.learn.filter((t) => !learnReady(t, now.ms)));
  if (waiting.length) return { count: waiting.length, when: inMinutes((Math.min(...waiting) - now.ms) / MINUTE) };
  let first = Number.POSITIVE_INFINITY, count = 0;
  const on = (day: number, n: number) => { if (day < first) { first = day; count = 0; } if (day === first) count += n; };
  for (const d of decks) {
    for (const day in d.days) if (+day > now.day && +day <= first) on(+day, d.days[day] ?? 0);
    const left = d.fresh - newLeft(d, now, limit), by = dayOfDeck(d), fresh = Math.min(left, by === undefined ? limit : Math.max(limit, paceFor(left, by, now.day + 1)));
    if (fresh > 0) on(now.day + 1, fresh);
  }
  return count ? { count, when: onDay(first, now.day) } : null;
}

export interface DayLoad { day: number; cards: number; minutes: number }
/** Looks at a card take about this long, a new one twice. */
const SECONDS_A_LOOK = 20;
/**
 * How many cards a person has to look at on each of the next `days` days, today first, and about how long it takes. New cards are
 * counted on the days they will be shown, and once more the day after, when most of them come back. What a review moves further
 * on is not known yet, so the days after tomorrow are a good guess and no more.
 */
export function loadAhead(decks: readonly Deck[], now: At, limit: number, days: number): DayLoad[] {
  const looks = Array.from({ length: days + 1 }, () => ({ cards: 0, looks: 0 }));
  const add = (i: number, n: number, each = 1) => { const at = looks[i]; if (at && n > 0) { at.cards += n; at.looks += n * each; } };
  for (const d of decks) {
    let left = d.fresh;
    for (let i = 0; i < days; i++) {
      const fresh = i === 0 ? newLeft(d, now, limit) : Math.min(left, newADay({ ...d, fresh: left }, { ...now, day: now.day + i }, limit));
      left -= fresh;
      add(i, fresh, 2); add(i + 1, fresh);
    }
    add(0, d.learn.length);
    for (const day in d.days) if (+day < now.day + days) add(Math.max(0, +day - now.day), d.days[day] ?? 0);
  }
  return looks.slice(0, days).map((l, i) => ({ day: now.day + i, cards: l.cards, minutes: l.cards ? Math.max(5, Math.ceil((l.looks * SECONDS_A_LOOK) / 300) * 5) : 0 }));
}

/** "3 cards tomorrow", "1 card in 8 min". */
export const nextText = (n: Next | null): string | null => (n ? `${counted(n.count, "card")} ${n.when}` : null);

/** When what is ready next changes by itself: a learning card's time, else the coming midnight. */
export function changesAt(decks: readonly Deck[], now: At): number {
  return Math.min(nextMidnight(now.ms), ...decks.flatMap((d) => d.learn.filter((t) => t > now.ms)));
}

// ---------------------------------------------------------------- a deck as the actions answer it

export interface DeckRow {
  id: string; name: string;
  /** All cards, the ones ready now, the paused ones, and the new ones that wait for another day. */
  cards: number; ready: number; paused: number; newWaiting: number;
  /** What comes after the ready ones, in words, or null. */
  next: string | null;
  /** The workspace or project it is shared with, `where` in words. `edits` goes up with every change that is for everyone. */
  team?: { place: string; id: string; where: string; edits: number; /** How many cards others added and changed since the person last looked. */ news?: { added: number; changed: number };
    /** Cards the person has not begun, and how many they began today. `by`: the day by which they want to have begun them all. */ fresh: number; begun: number; by?: number };
  /** The same of a deck of the person's own that they want to know by a day. */ own?: { by: number; fresh: number; begun: number };
  /** Set when its answers are typed or picked, and not for cards that are turned over. */ how?: Exclude<How, "flip">;
}
export function deckRow(deck: Deck, now: At, limit: number): DeckRow {
  const { added = [], changed = [] } = deck.team?.news ?? {}, news = added.length + changed.length > 0 && { added: added.length, changed: changed.length };
  const team = deck.team && { place: deck.team.place, id: deck.team.id, where: deck.team.where, edits: deck.team.edits, ...(news ? { news } : {}), fresh: deck.fresh, begun: begunOn(deck, now.day), ...(deck.team.by === undefined ? {} : { by: deck.team.by }) };
  return { id: deck.id, name: deck.name, cards: deck.total, ready: readyIn(deck, now, limit), paused: deck.paused, newWaiting: deck.fresh - newLeft(deck, now, limit), next: nextText(nextUp([deck], now, limit)), ...(team ? { team } : {}), ...(deck.how ? { how: deck.how } : {}), ...(!team && deck.by !== undefined && deck.by >= now.day ? { own: { by: deck.by, fresh: deck.fresh, begun: begunOn(deck, now.day) } } : {}) };
}
/** Digits next to each other are read as one number, so Week 2 stands before Week 10. The worker has no `Intl`, so it is written here. */
export const byName = (a: { name: string }, b: { name: string }): number => {
  const x = plain(a.name).split(/(\d+)/), y = plain(b.name).split(/(\d+)/);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const p = x[i] as string, q = y[i] as string, by = i % 2 ? Number(p) - Number(q) || p.length - q.length : 0;
    if (by) return by;
    if (p !== q) return p < q ? -1 : 1;
  }
  return x.length - y.length;
};

const DECK_ID = /^d_[a-z0-9]{8,}$/;
export const deckId = (ms: number): string => `d_${ms.toString(36)}${Math.floor(Math.random() * 36 ** 5).toString(36).padStart(5, "0")}`;

/** The one deck an id or a name means. Several with that name, or none, is a sentence that says what to do. */
export function pickDeck<T extends { id: string; name: string }>(decks: readonly T[], wanted: string): T {
  const byId = decks.find((d) => d.id === wanted);
  if (byId) return byId;
  if (DECK_ID.test(wanted)) throw new Refusal(DECK_GONE, "not_found");
  const named = decks.filter((d) => plain(d.name) === plain(tidyName(wanted)));
  if (named.length === 1 && named[0]) return named[0];
  if (named.length > 1) throw new Refusal(`${named.length} decks are called “${tidyName(wanted)}”. Use the id of one of them: ${named.map((d) => d.id).join(", ")}.`, "conflict");
  const some = decks.slice(0, 8).map((d) => d.name).join(", ");
  throw new Refusal(decks.length ? `There is no deck called “${cutTo(tidyName(wanted), NAME_MAX)}”. Your decks: ${some}${decks.length > 8 ? " and more" : ""}.` : "There are no decks yet.", "not_found");
}

/** Whether `pickDeck` found none because the name is new: then a deck of that name can be made. An id is that of a deck that was deleted. */
export const isNewName = (e: unknown, wanted: string): boolean => e instanceof Refusal && e.code === "not_found" && !DECK_ID.test(wanted);

/** The cards of a book whose turn it is, for a review: see session.ts for their order. */
export function readyCards(book: Book, now: At, limit: number): Card[] {
  const cards = allCards(book).filter((c) => !c.paused && isReady(c.plan, now));
  let fresh = newLeft(book.deck, now, limit);
  return cards.filter((c) => c.plan.k !== "new" || fresh-- > 0);
}
