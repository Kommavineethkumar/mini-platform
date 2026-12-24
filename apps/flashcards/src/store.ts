// Reading and changing decks in storage. Every change is one conditional batch: the deck record must still be what was read, and
// the record and its chunks are written together, so two windows (or the Agent and the person) never overwrite each other and the
// tally always agrees with the cards. When something else was first, the change is made again from what is stored now.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type Book, type Card, cleanCards, cleanDeck, type Deck, DECK_GONE, Refusal } from "./decks";

const DECK = "deck:";
/** A deleted deck: its record under this key, its cards where they were, until it is restored or KEEP_DELETED_MS is over. */
const GONE = "gone:";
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

async function readChunks(ctx: WorkerCtx, deck: string, numbers: readonly number[]): Promise<Map<number, Card[]>> {
  const out = new Map<number, Card[]>();
  if (!numbers.length) return out;
  const { values } = await ctx.cap<{ values: Record<string, unknown> }>("storage.kv", "getMany", { keys: numbers.map((n) => chunkKey(deck, n)) });
  for (const n of numbers) out.set(n, cleanCards(values[chunkKey(deck, n)]));
  return out;
}

const bookOf = async (ctx: WorkerCtx, deck: Deck, chunks: readonly number[]): Promise<Book> => ({ deck, chunks: await readChunks(ctx, deck.id, chunks), touched: new Set() });
const everyChunk = (d: Deck) => d.chunks.map(([n]) => n);

/** A deck with all its cards. */
export async function readBook(ctx: WorkerCtx, id: string): Promise<Book> {
  const { deck } = await readRecord(ctx, id);
  return bookOf(ctx, deck, everyChunk(deck));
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

/** Change one or more decks in one go. `change` works on the books in the order of `wants` and may run again. */
export async function editBooks<T>(ctx: WorkerCtx, wants: readonly Want[], change: (books: Book[], beside: Beside) => T, besideKeys: string[] = []): Promise<T> {
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const checks: Record<string, Check> = {};
    const books: Book[] = [];
    const was: string[] = [];
    for (const w of wants) {
      if (w.create) {
        checks[DECK + w.id] = { present: false };
        books.push({ deck: JSON.parse(JSON.stringify(w.create)) as Deck, chunks: new Map(), touched: new Set() });
        was.push("");
        continue;
      }
      const { raw, deck } = await readRecord(ctx, w.id);
      checks[DECK + w.id] = { present: true, value: raw };
      was.push(JSON.stringify(deck));
      books.push(await bookOf(ctx, deck, w.chunks?.(deck) ?? everyChunk(deck)));
    }
    const kept = besideKeys.length ? (await ctx.cap<{ values: Beside }>("storage.kv", "getMany", { keys: besideKeys })).values : {}, beside = { ...kept };
    const result = change(books, beside);
    const other = besideKeys.filter((k) => JSON.stringify(beside[k]) !== JSON.stringify(kept[k]));
    if (!other.length && books.every((b, i) => !b.touched.size && JSON.stringify(b.deck) === was[i])) return result;
    const entries: Record<string, unknown> = {}, deleteKeys: string[] = [];
    for (const k of besideKeys) checks[k] = Object.hasOwn(kept, k) ? { present: true, value: kept[k] } : { present: false };
    for (const k of other) if (beside[k] === undefined) deleteKeys.push(k); else entries[k] = beside[k];
    for (const { deck, chunks, touched } of books) {
      entries[DECK + deck.id] = { ...deck, changedAt: Date.now() };
      for (const n of touched) {
        const cards = chunks.get(n) ?? [];
        if (cards.length) entries[chunkKey(deck.id, n)] = { v: 1, cards };
        else deleteKeys.push(chunkKey(deck.id, n));
      }
    }
    const { swapped } = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks, entries, deleteKeys });
    if (swapped) return result;
  }
  throw new Refusal("This deck is being changed somewhere else. Try again in a moment.", "conflict");
}

/** `emptyOnly`: leaves it when somebody put a card in it, or shared it, a moment ago. */
export async function deleteDeck(ctx: WorkerCtx, id: string, emptyOnly = false): Promise<Deck> {
  await forgetOldDecks(ctx);
  const { raw, deck } = await readRecord(ctx, id);
  if (emptyOnly && (deck.total > 0 || deck.team)) return deck;
  const { swapped } = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", {
    checks: { [DECK + id]: { present: true, value: raw } }, entries: { [GONE + id]: { ...deck, goneAt: Date.now() } }, deleteKeys: [DECK + id],
  });
  if (!swapped) throw new Refusal("This deck was changed just now, so it was not deleted. Look at it again first.", "conflict");
  return deck;
}

export async function restoreDeck(ctx: WorkerCtx, id: string): Promise<Deck> {
  const { value: raw } = await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: GONE + id });
  const deck = cleanDeck(raw);
  if (!deck) throw new Refusal("That deck cannot be brought back any more.", "not_found");
  const { swapped } = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", {
    checks: { [GONE + id]: { present: true, value: raw }, [DECK + id]: { present: false } }, entries: { [DECK + id]: deck }, deleteKeys: [GONE + id],
  });
  if (!swapped) throw new Refusal("That deck cannot be brought back any more.", "conflict");
  return deck;
}

/** Decks deleted more than KEEP_DELETED_MS ago go for good, cards and all. */
async function forgetOldDecks(ctx: WorkerCtx): Promise<void> {
  const { entries } = await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: GONE, limit: 500 });
  for (const { key, value } of entries) {
    const deck = cleanDeck(value);
    const goneAt = Number((value as { goneAt?: unknown } | null)?.goneAt) || 0;
    if (goneAt > Date.now() - KEEP_DELETED_MS) continue;
    await ctx.cap("storage.kv", "deleteMany", { keys: [...(deck ? everyChunk(deck).map((n) => chunkKey(deck.id, n)) : []), key].slice(0, 500) });
  }
}
