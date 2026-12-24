// Learn a PDF's words (Labs: `labsLearnWords`), the rules: what goes to Flashcards, how a deck's answer is read, how well each
// word is known from when its card comes back, and what is kept on this device about it. An answer is another app's data: each
// part is checked, cut and shown as text. Pure: no DOM, no SDK, and the time is passed in.
import type { Term } from "../labs/terms";
import { line, rec } from "../neighbours/client";
import type { Step } from "./known";

export const FLASHCARDS_APP = "dev.mini.flashcards";
export const ACTIONS = { add: "flashcards.cards.add.v1", deck: "flashcards.deck.get.v1", decks: "flashcards.decks.list.v1" } as const;
export const WANTED: readonly string[] = Object.values(ACTIONS);
/** What Flashcards takes: a side of a card, a deck's name, and cards in one call. */
export const LIMITS = { side: 1000, name: 60, cards: 200 } as const;

// ------------------------------------------------------------------ what is sent

/** Text from a PDF or another app as one line: no control characters, and none that turn the writing round. */
export const plain = (v: unknown): string => (typeof v === "string" ? v.replace(/[\p{Cc}\u2028\u2029]/gu, " ").replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").replace(/\s+/g, " ").trim() : "");
/** Cut to `max`, at a word where one ends near, and never through a letter made of two units. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 2).replace(/[\ud800-\udbff]$/, ""), space = head.lastIndexOf(" ");
  return `${(space > max * 0.7 ? head.slice(0, space) : head).trimEnd()} …`;
}

export interface Pair { front: string; back: string }
/** A term's card: the term, and the PDF's own words for it. Null when the PDF gives none that would stand on a card. */
export function cardOf(t: Term): Pair | null {
  const front = cut(plain(t.term), LIMITS.side);
  const said = [...new Set(t.definitions.map((d) => plain(d.long ?? d.text)).filter((s) => s && s !== front))];
  // Defined in two places: both, since the PDF does not say which one counts.
  return front && said.length ? { front, back: cut(said.join(" / "), LIMITS.side) } : null;
}
export const learnable = (terms: readonly Term[]): Term[] => terms.filter((t) => !t.reference && cardOf(t) !== null);

/** The `n`th name to try for a PDF's deck: its title, then "Title (2)". Never more of the PDF than its title. */
export function deckName(title: string, n = 1): string {
  const tail = n > 1 ? ` (${n})` : "";
  return `${cut(plain(title) || "PDF", LIMITS.name - tail.length)}${tail}`;
}

// ------------------------------------------------------------------ what comes back

/** When a card comes back, as Flashcards says it: `due` in milliseconds while it is learned, else a calendar day. */
export interface Plan { k: "new" | "learn" | "review"; due: number; ivl: number }
export interface DeckCard { id: string; front: string; back: string; paused: boolean; plan: Plan }
export interface DeckRow { id: string; name: string; /** Cards to review now. */ ready: number; /** The workspace or project it is shared with, in words. */ where?: string }
export interface Deck extends DeckRow { cards: DeckCard[] }

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const idOf = (v: unknown): string => (typeof v === "string" && /^[\w:.-]{1,80}$/.test(v) ? v : "");
const planOf = (v: unknown): Plan => {
  const p = rec(v);
  return p.k === "learn" || p.k === "review" ? { k: p.k, due: count(p.due), ivl: count(p.ivl) } : { k: "new", due: 0, ivl: 0 };
};
function rowOf(v: unknown): DeckRow | null {
  const d = rec(v), id = idOf(d.id), name = cut(plain(d.name), LIMITS.name);
  if (!id || !name) return null;
  // Shared with people it does not name is still shared.
  return { id, name, ready: count(d.ready), ...(d.team ? { where: line(rec(d.team).where, 80) || "others" } : {}) };
}
/** `flashcards.deck.get.v1`: null for an answer that is not a deck's. */
export function readDeck(answer: unknown): Deck | null {
  const { deck, cards } = rec(answer), row = rowOf(deck);
  if (!row || !Array.isArray(cards)) return null;
  return {
    ...row, cards: cards.slice(0, 5000).flatMap((v) => {
      const c = rec(v), id = idOf(c.id), front = plain(c.front);
      return id && front ? [{ id, front, back: plain(c.back), paused: c.paused === true, plan: planOf(c.plan) }] : [];
    }),
  };
}
/** `flashcards.decks.list.v1`: null when it did not say which decks there are. */
export function readDecks(answer: unknown): DeckRow[] | null {
  const { decks } = rec(answer);
  return Array.isArray(decks) ? decks.flatMap((d) => rowOf(d) ?? []) : null;
}
/** `flashcards.cards.add.v1`: the deck the cards are in now. */
export function readAdded(answer: unknown): DeckRow | null { return rowOf(rec(answer).deck); }

// ------------------------------------------------------------------ how well a word is known

/** Days between the last two times a card came back. Flashcards spaces a card out only as it is answered well, so a gap this
 *  long is what the person has shown. A forgotten card is learned again, so its line comes back. */
export const NEARLY_DAYS = 6, KNOWN_DAYS = 14;
export function stepOf(p: Plan): Step {
  if (p.k === "new") return 0;
  if (p.k === "learn" || p.ivl < NEARLY_DAYS) return 1;
  return p.ivl < KNOWN_DAYS ? 2 : 3;
}
export const STEP_WORDS: Record<Step, string> = { 0: "New", 1: "Learning", 2: "Nearly known", 3: "Known" };

const DAY_MS = 86_400_000, STEP_MS = 15 * 60_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** The person's own calendar day, counted from 1970 as Flashcards counts it. */
export const dayOf = (ms: number): number => { const d = new Date(ms); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS); };

/** "Learning, back on Friday". */
export function cardWords(c: { paused: boolean; plan: Plan }, now: number): string {
  const p = c.plan, name = STEP_WORDS[stepOf(p)];
  if (c.paused) return `${name}, paused in Flashcards`;
  if (p.k === "new") return "New in Flashcards";
  if (p.k === "learn") {
    const wait = p.due - now;
    // A short step is minutes. One that seems longer was set before the clock was put back.
    return wait <= 0 || wait > STEP_MS ? `${name}, ready to review` : `${name}, back in ${Math.max(1, Math.round(wait / 60_000))} min`;
  }
  const days = p.due - dayOf(now);
  if (days <= 0) return `${name}, ready to review`;
  const when = days === 1 ? "tomorrow" : days < 7 ? `on ${WEEKDAYS[(((p.due + 4) % 7) + 7) % 7]}` : days < 100 ? `in ${days} days` : `in ${Math.round(days / 30.44)} months`;
  return `${name}, back ${when}`;
}

// ------------------------------------------------------------------ what is kept on this device

/** A term's card: its id once the deck has given it, the front it was sent with, and the step its line showed last. */
export interface Linked { id?: string; front: string; step: Step }
export interface Link { deck: string; name: string; cards: ReadonlyMap<string, Linked>; /** That every word is known has been said. */ said?: true }

export const LEARN_PREFIX = "mini.reader.learn.v1:";
/** One key for a workspace and PDF, as Study's. */
export const learnKey = (workspace: string, path: string): string => `${LEARN_PREFIX}${encodeURIComponent(workspace)}:${encodeURIComponent(path)}`;
const LINKED_MAX = 800;
const stepFrom = (v: unknown): Step => (v === 1 || v === 2 || v === 3 ? v : 0);

export function readLink(raw: unknown): Link | null {
  const r = rec(raw), deck = idOf(r.deck), cards = new Map<string, Linked>();
  if (r.v !== 1 || !deck) return null;
  for (const v of Array.isArray(r.cards) ? r.cards : []) {
    if (cards.size >= LINKED_MAX) break;
    const c = rec(v), term = typeof c.t === "string" ? c.t.slice(0, 200) : "", id = idOf(c.id);
    if (term) cards.set(term, { ...(id ? { id } : {}), front: plain(c.f).slice(0, LIMITS.side) || plain(term), step: stepFrom(c.s) });
  }
  return { deck, name: cut(plain(r.name), LIMITS.name) || "Flashcards", cards, ...(r.said === true ? { said: true as const } : {}) };
}
export const writeLink = (l: Link) => ({
  v: 1, deck: l.deck, name: l.name,
  // The front is the term itself nearly always, and is then not written twice.
  cards: [...l.cards].slice(0, LINKED_MAX).map(([t, c]) => ({ t, ...(c.id ? { id: c.id } : {}), ...(c.front === plain(t) ? {} : { f: c.front }), s: c.step })),
  ...(l.said ? { said: true } : {}),
});
export const sameLink = (a: Link, b: Link): boolean => JSON.stringify(writeLink(a)) === JSON.stringify(writeLink(b));

/**
 * The deck laid beside the PDF's terms: which card is whose. A card is known by its id, so one whose text the person changed is
 * still the same; one without an id yet, or that came back under another, by its front. A card that is gone leaves its term as
 * it was before.
 */
export function match(link: Link | null, terms: readonly Term[], deck: Deck): { link: Link; cards: ReadonlyMap<string, DeckCard> } {
  const byId = new Map(deck.cards.map((c) => [c.id, c])), byFront = new Map<string, DeckCard>();
  for (const c of deck.cards) if (!byFront.has(c.front)) byFront.set(c.front, c);
  const cards = new Map<string, DeckCard>(), taken = new Set<string>();
  const claim = (t: Term, c: DeckCard | undefined) => { if (c && !taken.has(c.id) && !cards.has(t.key)) { cards.set(t.key, c); taken.add(c.id); } };
  const before = (t: Term) => link?.cards.get(t.key);
  // Ids first, so a front written by hand never takes a card that is another term's.
  for (const t of terms) claim(t, byId.get(before(t)?.id ?? ""));
  for (const t of terms) { const b = before(t); if (b) claim(t, byFront.get(b.front)); claim(t, byFront.get(plain(t.term))); }
  const linked = new Map<string, Linked>();
  for (const t of terms) { const c = cards.get(t.key); if (c) linked.set(t.key, { id: c.id, front: before(t)?.front ?? plain(t.term), step: stepOf(c.plan) }); }
  return { link: { deck: deck.id, name: deck.name, cards: linked, ...(link?.said ? { said: true as const } : {}) }, cards };
}

/** The words whose line gets lighter between two looks, with the step it showed before. A word that slipped back just has its line again. */
export function movedOn(was: Link | null, now: Link): Map<string, Step> {
  const out = new Map<string, Step>();
  for (const [t, c] of now.cards) { const b = was?.cards.get(t); if (b && c.step > b.step) out.set(t, b.step); }
  return out;
}

/** A deck of the PDF's own name is this PDF's when a card in it is one this PDF would make. */
export const isOurs = (deck: Deck, terms: readonly Term[]): boolean => {
  const have = new Set(deck.cards.map((c) => `${c.front}\n${c.back}`));
  return terms.some((t) => { const c = cardOf(t); return !!c && have.has(`${c.front}\n${c.back}`); });
};

export const wordCount = (n: number): string => `${n} ${n === 1 ? "word" : "words"}`;
/** "You know 11 of 18." Null with nothing learned here. */
export function tallyWords(steps: Iterable<Step>): string | null {
  const all = [...steps], known = all.filter((s) => s === 3).length;
  if (!all.length) return null;
  if (known < all.length) return `You know ${known || "none"} of ${all.length}${known ? "" : " yet"}.`;
  return all.length === 1 ? "You know the word you chose." : `You know all ${all.length}.`;
}

/** Whether every word chosen is known now, and that this is to be said: once, and again only after one was forgotten and learned anew. */
export function allKnown(l: Link): { link: Link; say: boolean } {
  const all = l.cards.size > 0 && [...l.cards.values()].every((c) => c.step === 3);
  if (all) return { link: l.said ? l : { ...l, said: true }, say: !l.said };
  if (!l.said) return { link: l, say: false };
  const { said: _said, ...link } = l;
  return { link, say: false };
}
