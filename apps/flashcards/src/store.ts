// Reading and changing decks in storage. Every change is one conditional batch: the deck record must still be what was read, and
// the record and its chunks are written together, so two windows (or the Agent and the person) never overwrite each other and the
// tally always agrees with the cards. When something else was first, the change is made again from what is stored now.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type Book, type Card, cleanCards, cleanDeck, type Deck, deckMark, DECK_GONE, Refusal } from "./decks";
import { type History, historyOf, readHistory, together, writeHistory } from "./progress";

const DECK = "deck:";
/** A deleted deck: its record under this key, its cards where they were, until it is restored or KEEP_DELETED_MS is over. */
const GONE = "gone:";
/** What a deck that was brought back looked like then: whoever has its `id` may delete it again, while it stands like that. */
const BACK = "back:";
/** What was learned in decks that went for good: a deck goes, the days the person studied stay. */
const PAST = "history:gone";
const KEEP_DELETED_MS = 30 * 86_400_000;
const TRIES = 8;

const chunkKey = (deck: string, n: number) => `cards:${deck}:${n}`;
type Check = { present: false } | { present: true; value: unknown };

export async function loadDecks(ctx: WorkerCtx): Promise<Deck[]> {
  const { entries } = await ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: DECK, limit: 500 });
  return entries.map((e) => cleanDeck(e.value)).filter((d): d is Deck => d !== null);
}

async function readRecord(ctx: WorkerCtx, id: string): Promise<{ raw: unknown; deck: Deck }> {
  const { value: raw } = await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: DECK + id });
  const deck = cleanDeck(raw);
  if (!deck) throw new Refusal(DECK_GONE, "not_found");
  return { raw, deck };
}

/** What is stored but cannot be read is never written over: it is left as it is, and the person is told. */
const unreadable = (name: string) => new Refusal(`Some cards of ${name} could not be read. Nothing was changed, and what was kept is still there. An update of Flashcards, or a backup, may bring them back.`, "conflict");
const listIn = (v: unknown): unknown[] | null => { const cards = (v as { cards?: unknown } | null | undefined)?.cards; return Array.isArray(cards) ? cards : null; };
/** Whether the record says where all its cards are. */
function whereCardsAre(raw: unknown, deck: Deck): boolean {
  const { chunks } = raw as { chunks?: unknown };
  return chunks === undefined ? deck.total === 0 : Array.isArray(chunks) && chunks.filter((c) => !(Array.isArray(c) && c[1] === 0)).length === deck.chunks.length;
}

type More = Record<string, unknown>;
/** What stands in a stored deck or card beside what this version reads of it: a newer version wrote it, and it goes along wherever that is written again. */
const besideIn = (stored: unknown, read: object): More => Object.fromEntries(Object.entries(stored as object).filter(([k, v]) => v !== undefined && v !== null && !(k in read)));
/** A deck as it is written over `raw`. When it went is for one that is gone. */
const deckOver = (raw: unknown, was: Deck, now: Deck): More => { const { goneAt: _went, ...more } = besideIn(raw, was); return { ...more, ...now }; };

/** `lost`: the chunks that are there and cannot be read. `odd`: single cards that cannot be, by chunk: they stay in it as they are. `more`: what stands beside the cards that can be, by their ids. */
interface Read { book: Book; lost: number[]; odd: Map<number, unknown[]>; more: Map<string, More> }
async function bookOf(ctx: WorkerCtx, deck: Deck, numbers: readonly number[]): Promise<Read> {
  const out: Read = { book: { deck, chunks: new Map(), touched: new Set() }, lost: [], odd: new Map(), more: new Map() };
  if (!numbers.length) return out;
  const { values } = await ctx.cap<{ values: Record<string, unknown> }>("storage.kv", "getMany", { keys: numbers.map((n) => chunkKey(deck.id, n)) });
  for (const n of numbers) {
    const v = values[chunkKey(deck.id, n)], cards = cleanCards(v), list = listIn(v);
    out.book.chunks.set(n, cards);
    if (!list) { if (v !== undefined && v !== null) out.lost.push(n); continue; }
    const read = new Map(cards.map((c) => [c.id, c]));
    for (const raw of list) { const c = read.get(String((raw as { id?: unknown } | null)?.id)), more = c ? besideIn(raw, c) : {}; if (c && Object.keys(more).length) out.more.set(c.id, more); }
    if (cards.length < list.length) out.odd.set(n, list.filter((c) => !cleanCards({ cards: [c] }).length));
  }
  return out;
}
const everyChunk = (d: Deck) => d.chunks.map(([n]) => n);

/** A deck with all its cards. */
export async function readBook(ctx: WorkerCtx, id: string): Promise<Book> {
  const { deck } = await readRecord(ctx, id);
  return (await bookOf(ctx, deck, everyChunk(deck))).book;
}

/** A deck with some of its chunks. */
export async function readChunks(ctx: WorkerCtx, id: string, chunks: (deck: Deck) => number[]): Promise<Book> {
  const { deck } = await readRecord(ctx, id);
  return (await bookOf(ctx, deck, chunks(deck))).book;
}

/** So many decks are read at once. */
const AT_ONCE = 8;
/** The cards of many decks whose records were just read, for the pages that count them. */
export async function cardsOf(ctx: WorkerCtx, decks: readonly Deck[]): Promise<{ deck: Deck; card: Card }[]> {
  const out: { deck: Deck; card: Card }[] = [];
  for (let i = 0; i < decks.length; i += AT_ONCE) {
    const read = await Promise.all(decks.slice(i, i + AT_ONCE).map((deck) => bookOf(ctx, deck, everyChunk(deck))));
    for (const { book } of read) for (const cards of book.chunks.values()) for (const card of cards) out.push({ deck: book.deck, card });
  }
  return out;
}

/** What was answered in decks that are deleted. */
export async function pastHistories(ctx: WorkerCtx, today: number): Promise<(History | null)[]> {
  const [{ entries }, { value }] = await Promise.all([ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: GONE, limit: 500 }), ctx.cap<{ value: unknown }>("storage.kv", "get", { key: PAST })]);
  return [readHistory(value), ...entries.map((e) => { const deck = cleanDeck(e.value); return deck && historyOf(deck, today); })];
}

export interface Want {
  id: string;
  /** The deck to make when there is none under this id yet. */
  create?: Deck;
  /** Which chunks the change needs. All of them when left out. */
  chunks?: (deck: Deck) => number[];
}

/** Other values that change together with the decks, by key. Set one to write it, to undefined to delete it. */
export type Beside = Record<string, unknown>;

/** Change one or more decks in one go. `change` works on the books in the order of `wants` and may run again. `at`: when the decks will say they were changed. */
export async function editBooks<T>(ctx: WorkerCtx, wants: readonly Want[], change: (books: Book[], beside: Beside, at: number) => T, besideKeys: string[] = []): Promise<T> {
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const checks: Record<string, Check> = {};
    const books: Book[] = [], reads: Read[] = [];
    const was: string[] = [], asKept: ((now: Deck) => More)[] = [];
    for (const w of wants) {
      if (w.create) {
        checks[DECK + w.id] = { present: false };
        const book: Book = { deck: JSON.parse(JSON.stringify(w.create)) as Deck, chunks: new Map(), touched: new Set() };
        books.push(book);
        reads.push({ book, lost: [], odd: new Map(), more: new Map() });
        was.push("");
        asKept.push((now) => ({ ...now }));
        continue;
      }
      const { raw, deck } = await readRecord(ctx, w.id);
      checks[DECK + w.id] = { present: true, value: raw };
      was.push(JSON.stringify(deck));
      const first = { ...deck };
      asKept.push((now) => deckOver(raw, first, now));
      if (!whereCardsAre(raw, deck)) throw unreadable(deck.name);
      const read = await bookOf(ctx, deck, w.chunks?.(deck) ?? everyChunk(deck));
      if (w.chunks && read.lost.length) throw unreadable(deck.name);
      reads.push(read);
      books.push(read.book);
    }
    const kept = besideKeys.length ? (await ctx.cap<{ values: Beside }>("storage.kv", "getMany", { keys: besideKeys })).values : {}, beside = { ...kept };
    const at = Date.now(), result = change(books, beside, at);
    const other = besideKeys.filter((k) => JSON.stringify(beside[k]) !== JSON.stringify(kept[k]));
    if (!other.length && books.every((b, i) => !b.touched.size && JSON.stringify(b.deck) === was[i])) return result;
    const entries: Record<string, unknown> = {}, deleteKeys: string[] = [];
    for (const k of besideKeys) checks[k] = Object.hasOwn(kept, k) ? { present: true, value: kept[k] } : { present: false };
    for (const k of other) if (beside[k] === undefined) deleteKeys.push(k); else entries[k] = beside[k];
    for (const [i, { book: { deck, chunks, touched }, lost, odd, more }] of reads.entries()) {
      if (lost.some((n) => touched.has(n))) throw unreadable(deck.name);
      const full = new Map([...touched].map((n) => [n, [...(chunks.get(n) ?? []).map((c) => ({ ...more.get(c.id), ...c })), ...(odd.get(n) ?? [])]]));
      // A chunk that keeps a card nobody can read is as full as it is, and is not begun again.
      for (const n of odd.keys()) if (touched.has(n)) deck.chunks = [...deck.chunks.filter(([c]) => c !== n), [n, full.get(n)?.length ?? 0]];
      entries[DECK + deck.id] = { ...(asKept[i]?.(deck) ?? deck), changedAt: at };
      for (const [n, cards] of full) {
        if (cards.length) entries[chunkKey(deck.id, n)] = { v: 1, cards };
        else deleteKeys.push(chunkKey(deck.id, n));
      }
    }
    const { swapped } = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks, entries, deleteKeys });
    if (swapped) return result;
  }
  throw new Refusal("This deck is being changed somewhere else. Try again in a moment.", "conflict");
}

/** `emptyOnly`: leaves it when somebody put a card in it, or shared it, a moment ago. `again`: only a deck that `restoreDeck` brought back under this id, and nobody used since. */
export async function deleteDeck(ctx: WorkerCtx, id: string, emptyOnly = false, again?: string): Promise<Deck> {
  await forgetOldDecks(ctx);
  const { raw, deck } = await readRecord(ctx, id);
  if (again !== undefined) {
    const back = (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: BACK + id })).value as { id?: unknown; mark?: unknown } | null | undefined;
    if (!again || back?.id !== again) throw new Refusal("This deck cannot be deleted again this way any more.", "not_found");
    if (back.mark !== deckMark((await bookOf(ctx, deck, everyChunk(deck))).book)) throw new Refusal("This deck was changed since, so it was left as it is.", "conflict");
  }
  if (emptyOnly && (deck.total > 0 || deck.team)) return deck;
  const { swapped } = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", {
    checks: { [DECK + id]: { present: true, value: raw } }, entries: { [GONE + id]: { ...deckOver(raw, deck, deck), ...(whereCardsAre(raw, deck) ? {} : { chunks: (raw as { chunks?: unknown }).chunks }), goneAt: Date.now() } }, deleteKeys: [DECK + id, ...(again === undefined ? [] : [BACK + id])],
  });
  if (!swapped) throw new Refusal("This deck was changed just now, so it was not deleted. Look at it again first.", "conflict");
  return deck;
}

/** `again`: what `deleteDeck` takes to delete it again. `withCards`: it comes back for its cards, so what an earlier way back named still counts. */
export async function restoreDeck(ctx: WorkerCtx, id: string, withCards = false): Promise<{ deck: Deck; again: string }> {
  const { value: raw } = await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: GONE + id });
  const deck = cleanDeck(raw);
  if (!deck) throw new Refusal("That deck cannot be brought back any more.", "not_found");
  const again = crypto.randomUUID(), mark = deckMark((await bookOf(ctx, deck, everyChunk(deck))).book);
  const { swapped } = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", {
    checks: { [GONE + id]: { present: true, value: raw }, [DECK + id]: { present: false } }, entries: { [DECK + id]: whereCardsAre(raw, deck) ? deckOver(raw, deck, deck) : { ...deckOver(raw, deck, deck), chunks: (raw as { chunks?: unknown }).chunks }, ...(withCards ? {} : { [BACK + id]: { id: again, mark, at: Date.now() } }) }, deleteKeys: [GONE + id],
  });
  if (!swapped) throw new Refusal("That deck cannot be brought back any more.", "conflict");
  return { deck, again };
}

/** Decks deleted more than KEEP_DELETED_MS ago go for good, cards and all. */
async function forgetOldDecks(ctx: WorkerCtx): Promise<void> {
  const { entries } = await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: GONE, limit: 500 });
  const back = (await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: BACK, limit: 500 })).entries;
  const old = back.filter(({ value }) => (Number((value as { at?: unknown } | null)?.at) || 0) <= Date.now() - KEEP_DELETED_MS).map((e) => e.key);
  if (old.length) await ctx.cap("storage.kv", "deleteMany", { keys: old });
  for (const { key, value } of entries) {
    const deck = cleanDeck(value);
    const goneAt = Number((value as { goneAt?: unknown } | null)?.goneAt) || 0;
    // One that does not say when it went cannot be read: it stays, and an update may bring it back.
    if (!goneAt || goneAt > Date.now() - KEEP_DELETED_MS) continue;
    const keys = [...(deck ? everyChunk(deck).map((n) => chunkKey(deck.id, n)) : []), key], history = readHistory(deck?.history);
    if (!history) { await ctx.cap("storage.kv", "deleteMany", { keys: keys.slice(0, 500) }); continue; }
    // Its days go over in the same moment, so none is counted twice or lost. When something else was first, the next delete does it.
    const { value: past } = await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: PAST }), sum = together([readHistory(past), history]);
    await ctx.cap("storage.kv", "compareExchangeMany", {
      checks: { [key]: { present: true, value }, [PAST]: past === undefined || past === null ? { present: false } : { present: true, value: past } }, entries: { [PAST]: writeHistory(sum ?? history) }, deleteKeys: keys,
    });
  }
}
