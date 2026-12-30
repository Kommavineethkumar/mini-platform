// Cards made from a note, an article or a PDF, before the person has looked at them (`flashcards.cards.suggest.v1`). The rules, pure:
// which of them the source really says, which a deck has already, which are a card that is there in new words, and which cards that are
// there the source no longer says. suggestRun.ts reads the source and keeps what waits; SuggestView.tsx is where the person checks it.
//
// Nothing here is a card yet. Only the person makes them ones, and only the rows they left ticked.
import { type Card, cardIn, type Book, type Deck, cutTo, pairKey, type Pair, pairProblem, planAdd, Refusal, replaceCard, addCard, removeCard, returnCard, tidy, tidyName } from "./decks";
import { counted } from "./days";
import { keptSource, kindWord, placeOf, type Reads, readerOf, saidAs, sourceKey, sourceOf, type SourceRef, sourceTitle } from "./source";

/** Cards suggested at once. More than a person checks in one sitting is no help to them. */
export const SUGGEST_MAX = 100;
/** Sources whose cards wait at the same time. */
export const WAITING_MAX = 20;
/** Said to whoever suggested them: a card is left out rather than kept with words nobody wrote. */
export const NO_QUOTE = "Say which words of the source it is from, in quote.";

/** A card in a deck, by where it is. */
export interface CardAt { deck: string; id: string }
export interface Asked extends Pair { quote: string; page?: number; /** The card it takes the place of, when the one who asks knows. */ replaces?: CardAt }
/** `new`: a card to add. `change`: `card` in new words. `gone`: the source no longer has the words `card` is from. */
export interface SuggestItem {
  n: number; kind: "new" | "change" | "gone"; front: string; back: string; quote?: string; page?: number;
  /** Numbers in the answer that the source does not have. */ odd?: string[];
  card?: CardAt;
}
/** `id` is the source's own, so cards made from it again take the place of the ones that wait. `done`: when the person was through with it. */
export interface Suggestion { v: 1; id: string; at: number; source: SourceRef; deck: { id?: string; name: string }; /** The source's text was read here, and each card's words stand in it. */ checked: boolean; items: SuggestItem[]; done?: number }

/** One id for one source, whatever its title is by now. */
export function suggestionId(source: SourceRef): string {
  const key = sourceKey(source);
  let a = 0x811c9dc5, b = 0x9e3779b1;
  for (let i = 0; i < key.length; i++) { const c = key.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b); b ^= b >>> 13; }
  return `s_${(a >>> 0).toString(36).padStart(7, "0")}${(b >>> 0).toString(36).padStart(7, "0")}`;
}
export const isSuggestionId = (v: unknown): v is string => typeof v === "string" && /^s_[a-z0-9]{14}$/.test(v);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const cardAt = (v: unknown): CardAt | undefined => (isObj(v) && typeof v.deck === "string" && typeof v.id === "string" ? { deck: v.deck, id: v.id } : undefined);
/** A stored one made safe, or null. */
export function cleanSuggestion(v: unknown): Suggestion | null {
  if (!isObj(v) || !isSuggestionId(v.id) || !isObj(v.deck) || typeof v.deck.name !== "string" || !Array.isArray(v.items)) return null;
  const source = keptSource(v.source);
  if (!source) return null;
  const items = v.items.flatMap((i: unknown): SuggestItem[] => {
    if (!isObj(i) || typeof i.n !== "number" || (i.kind !== "new" && i.kind !== "change" && i.kind !== "gone")) return [];
    const card = cardAt(i.card);
    if (i.kind !== "new" && !card) return [];
    return [{
      n: i.n, kind: i.kind, front: tidy(i.front), back: tidy(i.back), ...(typeof i.quote === "string" ? { quote: i.quote } : {}), ...(typeof i.page === "number" ? { page: i.page } : {}),
      ...(Array.isArray(i.odd) ? { odd: i.odd.filter((o) => typeof o === "string") } : {}), ...(card ? { card } : {}),
    }];
  });
  return {
    v: 1, id: v.id, at: typeof v.at === "number" ? v.at : 0, source, deck: { ...(typeof v.deck.id === "string" ? { id: v.deck.id } : {}), name: v.deck.name },
    checked: v.checked === true, items, ...(typeof v.done === "number" ? { done: v.done } : {}),
  };
}

/** The cards as they were handed over, each with why it cannot be one. */
export function readAsked(list: unknown): Asked[] {
  if (!Array.isArray(list) || !list.length || list.length > SUGGEST_MAX) throw new Refusal(`Suggest 1 to ${SUGGEST_MAX} cards at a time.`);
  return list.map((c) => {
    const o = isObj(c) ? c : {}, replaces = isObj(o.replaces) ? cardAt({ deck: o.replaces.deck, id: o.replaces.card }) : undefined;
    return { front: tidy(o.front), back: tidy(o.back), quote: tidyName(o.quote), ...(Number.isSafeInteger(o.page) && (o.page as number) > 0 ? { page: o.page as number } : {}), ...(replaces ? { replaces } : {}) };
  });
}

export interface LeftOut { front: string; why: string }
/** A card of a deck, with that deck. */
export interface Held { deck: string; card: Card }
export interface Planned {
  items: SuggestItem[]; leftOut: LeftOut[];
  /** Cards that are there already, and say the same. */ same: number;
  /** Those of them whose words in the source are other ones now: the card stays, only its way back is mended. */ mend: (CardAt & { source: SourceRef })[];
}

/**
 * What the suggested cards come to. `mine`: every card made from this source, in any deck. `there`: the cards of the deck they go to.
 * `reads`: the source's text, or null when it could not be read here; then each card is held against the words it quotes.
 */
export function planSuggestion(asked: readonly Asked[], place: SourceRef, reads: Reads | null, mine: readonly Held[], there: readonly Held[]): Planned {
  const out: Planned = { items: [], leftOut: [], same: 0, mend: [] }, front = (p: Pair) => pairKey({ front: p.front, back: "" });
  const left = new Map(mine.map((h) => [`${h.deck}/${h.card.id}`, h])), seen = new Set<string>(), others = new Set(there.map((h) => pairKey(h.card)));
  // Made before cards kept where they came from, or written by hand: the same question is still the same card.
  const bare = new Map(there.flatMap((h) => (h.card.source ? [] : [[front(h.card), h] as const])));
  const take = (h: Held) => { left.delete(`${h.deck}/${h.card.id}`); return h; };
  const good = asked.filter((c) => {
    const why = pairProblem(c) ?? (!c.quote ? NO_QUOTE : reads && !reads.has(c.quote) ? `The words in quote do not stand in the ${kindWord(place)}. Copy them exactly as they stand there.` : null);
    if (why) out.leftOut.push({ front: cutTo(c.front, 200), why });
    return !why && !seen.has(pairKey(c)) && !!seen.add(pairKey(c));
  });
  // The cards that stay as they are go first, so that none of them is taken for the old words of another.
  const rest = good.filter((c) => {
    const same = [...left.values()].find((h) => pairKey(h.card) === pairKey(c));
    if (same) {
      take(same); out.same++;
      const source = sourceOf(place, c.quote, c.page);
      if (source && same.card.source?.quote !== source.quote) out.mend.push({ deck: same.deck, id: same.card.id, source });
    } else if (others.has(pairKey(c))) out.same++;
    else return true;
    return false;
  });
  const quoted = new Map<string, number>();
  for (const c of rest) quoted.set(c.quote, (quoted.get(c.quote) ?? 0) + 1);
  for (const c of rest) {
    const all = [...left.values()], byWords = all.filter((h) => h.card.source?.quote === sourceOf(place, c.quote, c.page)?.quote);
    const was = all.find((h) => c.replaces?.deck === h.deck && c.replaces.id === h.card.id) ?? all.find((h) => front(h.card) === front(c))
      // One question about these words then, and one now: it is the same one put another way.
      ?? (byWords.length === 1 && quoted.get(c.quote) === 1 ? byWords[0] : undefined) ?? bare.get(front(c));
    bare.delete(front(c));
    const odd = (reads ?? readerOf(c.quote)).lacks(c);
    out.items.push({
      n: out.items.length + 1, kind: was ? "change" : "new", front: c.front, back: c.back, quote: c.quote, ...(c.page ? { page: c.page } : {}), ...(odd.length ? { odd } : {}),
      ...(was ? { card: { deck: take(was).deck, id: was.card.id } } : {}),
    });
  }
  // Only with the text at hand is it known that something is no longer in it.
  if (reads) for (const { deck, card } of left.values()) if (card.source?.quote && !reads.has(card.source.quote)) out.items.push({ n: out.items.length + 1, kind: "gone", front: "", back: "", card: { deck, id: card.id } });
  return out;
}

// ------------------------------------------------------------------ what the person sees

export interface SuggestRow {
  n: number; kind: SuggestItem["kind"]; front: string; back: string; quote?: string; page?: number; odd?: string[];
  /** The card that is there now, for one that changes or goes. `yours`: the person wrote it, or changed it since it was made. */
  was?: Pair & { deckName: string; where?: string; yours?: true };
}
/** The rows with the cards as they stand now. One whose card is gone since is a new card, and a card to take out that is gone needs nothing. */
export function rowsOf(s: Suggestion, find: (at: CardAt) => { card: Card; deck: Deck } | undefined): SuggestRow[] {
  return s.items.flatMap(({ card: at, ...i }): SuggestRow[] => {
    const now = at && find(at);
    if (!now) return i.kind === "gone" ? [] : [{ ...i, kind: "new" }];
    const { card, deck } = now;
    const was = { front: card.front, back: card.back, deckName: deck.name, ...(deck.team ? { where: deck.team.where } : {}), ...(card.made !== saidAs(card) ? { yours: true as const } : {}) };
    return [i.kind === "gone" ? { ...i, front: card.front, back: card.back, ...(card.source?.quote ? { quote: card.source.quote } : {}), was } : { ...i, was }];
  });
}

export interface Waiting { id: string; at: number; title: string; kind: SourceRef["kind"]; deck: string; new: number; changed: number; gone: number }
export function waitingRow(s: Suggestion): Waiting {
  const n = (kind: SuggestItem["kind"]) => s.items.filter((i) => i.kind === kind).length;
  return { id: s.id, at: s.at, title: sourceTitle(s.source), kind: s.source.kind, deck: s.deck.name, new: n("new"), changed: n("change"), gone: n("gone") };
}
/** "8 new cards, 2 changed and 1 to take out" */
export function waitingWords(w: Pick<Waiting, "new" | "changed" | "gone">): string {
  const parts = [w.new && counted(w.new, "new card"), w.changed && (w.new ? `${w.changed} changed` : counted(w.changed, "changed card")), w.gone && `${w.new || w.changed ? w.gone : counted(w.gone, "card")} no longer in it`].filter(Boolean) as string[];
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "";
}

// ------------------------------------------------------------------ keeping them

export interface Ticked { n: number; front?: string; back?: string }
/** What keeping them did, for taking it back. */
export interface Kept { v: 1; id: string; deck: string; created: boolean; added: { id: string; said: string }[]; changed: { deck: string; before: Card; said: string }[]; removed: { deck: string; card: Card }[] }

/**
 * The ticked rows become cards. `books`: by deck, the one they go to and those with a card that changes. A row that was not ticked is
 * the person's answer too: the card it was about stays, and is not asked about again until the source is read anew.
 */
export function keepPicked(s: Suggestion, picks: readonly Ticked[], target: Book, created: boolean, books: ReadonlyMap<string, Book>): Kept {
  const out: Kept = { v: 1, id: s.id, deck: target.deck.id, created, added: [], changed: [], removed: [] }, picked = new Map(picks.map((p) => [p.n, p]));
  const add: (Pair & { source?: SourceRef })[] = [];
  for (const i of s.items) {
    const pick = picked.get(i.n), book = i.card && books.get(i.card.deck);
    let was: Card | undefined;
    try { was = book && i.card ? cardIn(book, i.card.id) : undefined; } catch { /* deleted since */ }
    if (i.kind === "gone") {
      if (!book || !was) continue;
      if (pick) out.removed.push({ deck: book.deck.id, card: removeCard(book, was.id) }); else settle(book, was);
      continue;
    }
    if (!pick) { if (book && was) settle(book, was); continue; }
    const pair = { front: pick.front === undefined ? i.front : tidy(pick.front), back: pick.back === undefined ? i.back : tidy(pick.back) }, problem = pairProblem(pair);
    if (problem) throw new Refusal(`“${cutTo(i.front, 60)}”: ${problem}`);
    const source = sourceOf(placeOf(s.source), i.quote, i.page);
    if (!book || !was) { add.push({ ...pair, ...(source ? { source } : {}) }); continue; }
    const next: Card = { ...was, ...pair, ...(source ? { source, made: saidAs(pair) } : {}) };
    out.changed.push({ deck: book.deck.id, before: was, said: saidAs(pair) });
    replaceCard(book, next);
  }
  const have = new Set([...target.chunks.values()].flat().map(pairKey)), by = new Map(add.map((a) => [pairKey(a), a.source]));
  for (const p of planAdd(have, add, false).add) {
    const source = by.get(pairKey(p)), card = addCard(target, { front: p.front, back: p.back, ...(source ? { source, made: saidAs(p) } : {}) });
    out.added.push({ id: card.id, said: saidAs(card) });
  }
  return out;
}
/** The card stays as the person wants it, also where the source says something else: only its passage is let go. */
function settle(book: Book, card: Card): void {
  if (!card.source?.quote) return;
  const { quote: _old, ...place } = card.source;
  replaceCard(book, { ...card, source: place });
}

/** Takes it back. A card that was changed or practised since stays as it is. Answers how many did. */
export function takeBackKept(k: Kept, books: ReadonlyMap<string, Book>): number {
  let stayed = 0;
  const now = (deck: string, id: string): [Book, Card] | undefined => { const book = books.get(deck); try { return book && [book, cardIn(book, id)]; } catch { return undefined; } };
  for (const { id, said } of k.added) {
    const at = now(k.deck, id);
    if (!at) continue;
    if (saidAs(at[1]) !== said || at[1].plan.reps > 0) stayed++; else removeCard(at[0], id);
  }
  for (const { deck, before, said } of k.changed) {
    const at = now(deck, before.id);
    if (!at) continue;
    if (saidAs(at[1]) !== said) { stayed++; continue; }
    const { source: _s, made: _m, ...rest } = at[1];
    replaceCard(at[0], { ...rest, front: before.front, back: before.back, ...(before.source ? { source: before.source } : {}), ...(before.made === undefined ? {} : { made: before.made }) });
  }
  for (const { deck, card } of k.removed) { const book = books.get(deck); if (book) returnCard(book, card); }
  return stayed;
}
