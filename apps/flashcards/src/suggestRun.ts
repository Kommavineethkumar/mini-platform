// Cards that wait to be checked (suggest.ts): reading the source they are from, keeping them until the person looks, and turning
// what they ticked into cards. One record for each source, `suggest:<id>`, so making cards from a note again replaces the ones that
// wait. `kept:<id>` is what keeping them did, for Undo.
import type { WorkerCtx } from "@mini/sdk/worker";
import { allCards, type Book, type Card, chunkOf, cleanCards, type Deck, deckId, DECKS_MAX, FIRST_DECK, nameProblem, newDeck, pickDeck, Refusal, tidyName } from "./decks";
import { deckNameFrom } from "./noteCards";
import { askedSource, placeOf, type Reads, readerOf, sourceKey, type SourceRef, sourceTitle } from "./source";
import { deleteDeck, editBooks, loadDecks, readBook, type Want } from "./store";
import { type CardAt, cleanSuggestion, type Held, isSuggestionId, type Kept, keepPicked, type LeftOut, type Ticked, planSuggestion, readAsked, rowsOf, type SuggestRow, type Suggestion, suggestionId, takeBackKept, type Waiting, WAITING_MAX, waitingRow } from "./suggest";
import { freeName } from "./team";

const SUGGEST = "suggest:", KEPT = "kept:";
/** How long what is done with can be taken back. */
const DONE_MS = 86_400_000;
const PDF_WAIT_MS = 15_000;
const PDF_CHARS = 200_000;
const GONE = "Those cards no longer wait to be checked.";

// ------------------------------------------------------------------ the source

/** `text` null: it could not be read here. `missing`: it is no longer there. */
interface Read { text: string | null; title?: string; missing?: true }

async function readNote(ctx: WorkerCtx, id: string): Promise<Read> {
  try {
    const { note } = await ctx.invoke<{ note?: { text?: unknown; title?: unknown } }>("notes.get.v1", { id });
    return typeof note?.text === "string" ? { text: note.text, ...(typeof note.title === "string" && note.title ? { title: note.title } : {}) } : { text: null };
  } catch (e) {
    // Notes says it in words. Anything else (a no, a slow answer) leaves open whether it is there.
    return /^No note with id|is in Trash/.test(e instanceof Error ? e.message : "") ? { text: null, missing: true } : { text: null };
  }
}

/** The pages the cards name, from the Reader, which has just read them to whoever made the cards. */
async function readPdf(ctx: WorkerCtx, path: string, pages: readonly number[]): Promise<Read> {
  const span = pages.length ? { fromPage: Math.min(...pages), toPage: Math.max(...pages) } : {};
  const late = new Promise<null>((r) => { setTimeout(() => r(null), PDF_WAIT_MS); });
  const out = await Promise.race([ctx.invoke<{ title?: unknown; truncated?: unknown; pages?: { text?: unknown }[] }>("reader.text.v1", { path, ...span, maxChars: PDF_CHARS }).catch(() => null), late]);
  if (!out || out.truncated === true || !Array.isArray(out.pages)) return { text: null };
  const text = out.pages.map((p) => (typeof p?.text === "string" ? p.text : "")).join("\n");
  return text.trim() ? { text, ...(typeof out.title === "string" && out.title ? { title: out.title } : {}) } : { text: null };
}

async function readSource(ctx: WorkerCtx, s: SourceRef, pages: readonly number[]): Promise<Read> {
  if (s.kind === "note") return readNote(ctx, s.id);
  return s.kind === "document" ? readPdf(ctx, s.path, pages) : { text: null };
}

/** Every card made from this source, in any deck. */
export async function cardsFrom(ctx: WorkerCtx, decks: readonly Deck[], source: SourceRef): Promise<Held[]> {
  const key = sourceKey(source), out: Held[] = [];
  for (const d of decks) for (const card of allCards(await readBook(ctx, d.id))) if (card.source && sourceKey(card.source) === key) out.push({ deck: d.id, card });
  return out;
}

// ------------------------------------------------------------------ what waits

async function stored(ctx: WorkerCtx): Promise<Suggestion[]> {
  const { entries } = await ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: SUGGEST, limit: 100 });
  return entries.flatMap((e) => cleanSuggestion(e.value) ?? []);
}
export async function waiting(ctx: WorkerCtx): Promise<Waiting[]> {
  return (await stored(ctx)).filter((s) => !s.done).sort((a, b) => b.at - a.at).map(waitingRow);
}
async function oneOf(ctx: WorkerCtx, id: unknown, done = false): Promise<Suggestion> {
  const { value } = isSuggestionId(id) ? await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: SUGGEST + id }) : { value: null };
  const s = cleanSuggestion(value);
  if (!s || (!done && s.done)) throw new Refusal(GONE, "gone");
  return s;
}

export interface Suggested { id?: string; deck: { id?: string; name: string }; new: number; changed: number; gone: number; same: number; leftOut: LeftOut[]; checked: boolean; text: string; undo?: { action: string; input: Record<string, unknown>; title: string } }

export async function suggest(ctx: WorkerCtx, input: { source?: unknown; deck?: unknown; cards?: unknown }): Promise<Suggested> {
  const asked = readAsked(input.cards), given = askedSource(input.source);
  if (!given) throw new Refusal("Say where the cards are from: a note by its id, a web page by its url, or a PDF or file by its path in the workspace.");
  const read = await readSource(ctx, given, asked.flatMap((c) => c.page ?? []));
  if (read.missing) throw new Refusal("That note is not there, or it is in Trash. Find it with notes.search.v1 first.", "not_found");
  const place = placeOf({ ...given, ...(read.title ? { title: read.title.slice(0, 200) } : {}) }), reads: Reads | null = read.text === null ? null : readerOf(read.text);
  const decks = await loadDecks(ctx), mine = await cardsFrom(ctx, decks, place), id = suggestionId(place);
  const deck = goesTo(decks, tidyName(input.deck), place, mine);
  const there = deck.id ? allCards(await readBook(ctx, deck.id)).map((card): Held => ({ deck: deck.id ?? "", card })) : [];
  const { items, leftOut, same, mend } = planSuggestion(asked, place, reads, mine, there);
  if (mend.length) await editBooks(ctx, wantsOf(mend), (books) => { for (const b of books) for (const m of mend) if (m.deck === b.deck.id) mendCard(b, m.id, m.source); });
  const all = await stored(ctx), others = all.filter((s) => s.id !== id), old = others.filter((s) => s.done && s.done < Date.now() - DONE_MS);
  if (old.length) await ctx.cap("storage.kv", "deleteMany", { keys: old.flatMap((s) => [SUGGEST + s.id, KEPT + s.id]) });
  if (items.length && others.filter((s) => !s.done).length >= WAITING_MAX) throw new Refusal(`Cards from ${WAITING_MAX} other sources wait to be checked already. Ask the person to look at those in Flashcards first.`, "conflict");
  const s: Suggestion = { v: 1, id, at: Date.now(), source: place, deck, checked: reads !== null, items };
  if (items.length) await ctx.cap("storage.kv", "setMany", { entries: { [SUGGEST + id]: s } });
  // Made again, and nothing is left to ask: what waited from an older look at the source goes.
  else if (!leftOut.length) await ctx.cap("storage.kv", "deleteMany", { keys: [SUGGEST + id] });
  const row = waitingRow(s);
  return {
    ...(items.length ? { id } : {}), deck, new: row.new, changed: row.changed, gone: row.gone, same, leftOut, checked: s.checked, text: said(row, same, leftOut.length),
    ...(items.length ? { undo: { action: "flashcards.suggested.dismiss.v1", input: { id }, title: `Take back the cards from ${row.title}`.slice(0, 80) } } : {}),
  };
}

function said(w: Waiting, same: number, left: number): string {
  const n = w.new + w.changed + w.gone, out: string[] = [];
  if (n) out.push(`${n === 1 ? "1 card waits" : `${n} cards wait`} in Flashcards for the person to check (${w.new} new, ${w.changed} changed, ${w.gone} no longer in the source). Nothing is added or changed before they press Keep there.`);
  else if (!left) out.push("Every card is in the deck already, so there is nothing to check.");
  if (same) out.push(`${same} ${same === 1 ? "is" : "are"} there already.`);
  if (left) out.push(`${left} ${left === 1 ? "was" : "were"} left out: see leftOut. Suggest them all again, with those put right.`);
  return out.join(" ");
}

/** The deck they go to: the one that was named, else the one that has most of the cards from this source, else one named after it. */
function goesTo(decks: readonly Deck[], wanted: string, place: SourceRef, mine: readonly Held[]): { id?: string; name: string } {
  if (wanted) {
    try { const { id, name } = pickDeck(decks, wanted); return { id, name }; } catch (e) { if (!(e instanceof Refusal && e.code === "not_found")) throw e; }
    const problem = nameProblem(wanted);
    if (problem) throw new Refusal(problem);
    return { name: wanted };
  }
  const most = decks.map((d) => ({ d, n: mine.filter((h) => h.deck === d.id).length })).filter((x) => x.n).sort((a, b) => b.n - a.n)[0]?.d;
  if (most) return { id: most.id, name: most.name };
  // Never one that is shared with others by the chance of its name: they would get the cards too.
  const name = freeName(deckNameFrom(place.title ?? (place.kind === "note" ? "" : sourceTitle(place).replace(/\.\w{1,5}$/, ""))) || FIRST_DECK, "mine", decks.filter((d) => d.team).map((d) => d.name)), own = decks.find((d) => d.name.toLowerCase() === name.toLowerCase());
  return own ? { id: own.id, name: own.name } : { name };
}

const mendCard = (b: Book, id: string, source: SourceRef): void => {
  const n = chunkOf(id) ?? -1, cards = b.chunks.get(n);
  if (!cards?.some((c) => c.id === id)) return;
  b.chunks.set(n, cards.map((c) => (c.id === id ? { ...c, source } : c)));
  b.touched.add(n);
};
/** The decks these cards are in, and of each only the parts with them. `whole`: this deck in full. */
function wantsOf(at: readonly CardAt[], whole?: Want): Want[] {
  const ids = [...new Set(at.map((c) => c.deck))].filter((d) => d !== whole?.id);
  return [...(whole ? [whole] : []), ...ids.map((id): Want => { const parts = new Set(at.flatMap((c) => (c.deck === id ? [chunkOf(c.id)] : []))); return { id, chunks: (d) => d.chunks.map(([n]) => n).filter((n) => parts.has(n)) }; })];
}

export interface Look { id: string; source: SourceRef; deck: { id?: string; name: string }; checked: boolean; rows: SuggestRow[] }
export async function look(ctx: WorkerCtx, id: unknown): Promise<Look> {
  const s = await oneOf(ctx, id), books = new Map<string, { deck: Deck; cards: Map<string, Card> }>(), decks = await loadDecks(ctx);
  for (const deck of new Set(s.items.flatMap((i) => i.card?.deck ?? []))) if (decks.some((d) => d.id === deck)) { const book = await readBook(ctx, deck); books.set(deck, { deck: book.deck, cards: new Map(allCards(book).map((c) => [c.id, c])) }); }
  const rows = rowsOf(s, (at) => { const b = books.get(at.deck), card = b?.cards.get(at.id); return b && card && { deck: b.deck, card }; });
  const now = s.deck.id ? decks.find((d) => d.id === s.deck.id) : decks.find((d) => d.name.toLowerCase() === s.deck.name.toLowerCase());
  return { id: s.id, source: s.source, deck: now ? { id: now.id, name: now.name } : { name: s.deck.name }, checked: s.checked, rows };
}

export interface KeptAnswer { deck: { id: string; name: string; created: boolean }; added: number; changed: number; removed: number }
export async function keep(ctx: WorkerCtx, input: { id?: unknown; deck?: unknown; items?: unknown }): Promise<KeptAnswer> {
  const s = await oneOf(ctx, input.id), picks: Ticked[] = (Array.isArray(input.items) ? input.items : []).filter((p): p is Ticked => typeof p?.n === "number");
  const decks = await loadDecks(ctx), wanted = tidyName(input.deck) || s.deck.id || s.deck.name;
  let to: Deck | undefined;
  try { to = pickDeck(decks, wanted); } catch (e) { if (!(e instanceof Refusal && (e.code === "not_found" || e.code === "gone"))) throw e; }
  const name = tidyName(input.deck) || s.deck.name;
  if (!to) {
    const problem = nameProblem(name);
    if (problem) throw new Refusal(problem);
    if (decks.length >= DECKS_MAX) throw new Refusal(`There is room for ${DECKS_MAX} decks. Delete one you no longer use first.`, "conflict");
  }
  const picked = new Set(picks.map((p) => p.n)), still = s.items.flatMap((i) => (i.card && decks.some((d) => d.id === i.card?.deck) ? i.card : []));
  // No deck is made for nothing: with no new card in it there is nothing to put there.
  const adds = s.items.some((i) => picked.has(i.n) && i.kind !== "gone" && (i.kind === "new" || !still.includes(i.card as CardAt)));
  const deck = to ?? (adds ? newDeck(deckId(Date.now()), name, Date.now()) : decks.find((d) => still.some((c) => c.deck === d.id)));
  if (!deck) { await finish(ctx, s); return { deck: { id: "", name, created: false }, added: 0, changed: 0, removed: 0 }; }
  const created = !to && adds;
  const kept = await editBooks(ctx, wantsOf(still, { id: deck.id, ...(created ? { create: deck } : {}) }), (books, beside) => {
    const now = cleanSuggestion(beside[SUGGEST + s.id]), [target] = books;
    if (!now || now.done || now.at !== s.at) throw new Refusal(now && !now.done ? "These cards were made again just now. Look at them once more." : GONE, "conflict");
    if (!target) throw new Refusal(GONE, "gone");
    const k = keepPicked(s, picks, target, created, new Map(books.map((b) => [b.deck.id, b])));
    beside[SUGGEST + s.id] = { ...s, done: Date.now() };
    beside[KEPT + s.id] = k;
    return k;
  }, [SUGGEST + s.id, KEPT + s.id]);
  return { deck: { id: deck.id, name: deck.name, created }, added: kept.added.length, changed: kept.changed.length, removed: kept.removed.length };
}

/** Through with it: it waits no more, and Undo can bring it back for a day. */
async function finish(ctx: WorkerCtx, s: Suggestion): Promise<void> {
  await ctx.cap("storage.kv", "setMany", { entries: { [SUGGEST + s.id]: { ...s, done: Date.now() } } });
  await ctx.cap("storage.kv", "deleteMany", { keys: [KEPT + s.id] });
}
export async function dismiss(ctx: WorkerCtx, id: unknown): Promise<{ id: string }> {
  const s = await oneOf(ctx, id);
  await finish(ctx, s);
  return { id: s.id };
}

/** Puts back what Keep or Discard did: the cards as they were, and the suggested ones waiting again. */
export async function takeBack(ctx: WorkerCtx, id: unknown): Promise<{ id: string; stayed: number }> {
  const s = await oneOf(ctx, id, true);
  if (!s.done) return { id: s.id, stayed: 0 };
  const { done: _done, ...again } = s, k = readKept((await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: KEPT + s.id })).value);
  if (!k) { await ctx.cap("storage.kv", "setMany", { entries: { [SUGGEST + s.id]: again } }); return { id: s.id, stayed: 0 }; }
  const decks = new Set((await loadDecks(ctx)).map((d) => d.id));
  const at = [...k.added.map((a) => ({ deck: k.deck, id: a.id })), ...k.changed.map((c) => ({ deck: c.deck, id: c.before.id }))].filter((c) => decks.has(c.deck));
  // Cards that come back may need any part of their deck.
  const whole = new Set(k.removed.map((r) => r.deck)), wants = [...wantsOf(at).filter((w) => !whole.has(w.id)), ...[...whole].filter((d) => decks.has(d)).map((d) => ({ id: d }))];
  const stayed = await editBooks(ctx, wants, (books, beside) => {
    const n = takeBackKept(k, new Map(books.map((b) => [b.deck.id, b])));
    beside[SUGGEST + s.id] = again;
    beside[KEPT + s.id] = undefined;
    return n;
  }, [SUGGEST + s.id, KEPT + s.id]);
  if (k.created && decks.has(k.deck)) await deleteDeck(ctx, k.deck, true);
  return { id: s.id, stayed };
}
function readKept(v: unknown): Kept | null {
  const k = v as Kept | null;
  if (!k || typeof k !== "object" || k.v !== 1 || !Array.isArray(k.added) || !Array.isArray(k.changed) || !Array.isArray(k.removed)) return null;
  const card = (c: unknown) => cleanCards({ cards: [c] })[0];
  return { ...k, changed: k.changed.flatMap((c) => { const before = card(c.before); return before ? [{ ...c, before }] : []; }), removed: k.removed.flatMap((r) => { const c = card(r.card); return c ? [{ deck: r.deck, card: c }] : []; }) };
}

// ------------------------------------------------------------------ does the source still say it?

/** `stale`: the cards whose words are no longer in it. Both left out for a source that cannot be read here. */
export interface SourceState { source: SourceRef; cards: number; stale?: string[]; missing?: true }
const NOTES_READ = 20;
/** The sources a deck's cards are from. Only notes are read again: a page or a PDF would have to be opened for it. */
export async function sourcesOf(ctx: WorkerCtx, deck: string): Promise<SourceState[]> {
  const by = new Map<string, { source: SourceRef; cards: Card[] }>();
  for (const c of allCards(await readBook(ctx, deck))) {
    if (!c.source) continue;
    const key = sourceKey(c.source), at = by.get(key) ?? { source: placeOf(c.source), cards: [] };
    at.cards.push(c); by.set(key, at);
  }
  let left = NOTES_READ;
  return Promise.all([...by.values()].map(async ({ source, cards }): Promise<SourceState> => {
    const state: SourceState = { source, cards: cards.length };
    if (source.kind !== "note" || left-- <= 0) return state;
    const { text, title, missing } = await readNote(ctx, source.id);
    if (missing) return { ...state, missing };
    if (text === null) return state;
    const reads = readerOf(text);
    return { ...state, source: title ? { ...source, title } : source, stale: cards.filter((c) => c.source?.quote && !reads.has(c.source.quote)).map((c) => c.id) };
  }));
}
