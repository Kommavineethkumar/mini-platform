// Adding the cards of a file, and taking them back. The window reads the file and sends the cards part by part; everything it
// sends is checked again here. Each part and the note of what it added (`import:<id>`) are written in one step, so whatever was
// added can always be taken back, also when a later part fails.
import type { WorkerCtx } from "@mini/sdk/worker";
import { addCard, allCards, cardIn, chunkOf, chunksFor, type Deck, markOf, Refusal, removeCard, tidy } from "./decks";
import { counted } from "./days";
import { freshCards, type Seen, seenIn } from "./importPlan";
import type { FileCard } from "./cardFile";
import { deleteDeck, editBooks } from "./store";

/** Cards in one call, and in one import. */
export const PART_MAX = 200;
export const IMPORT_CARDS_MAX = 20_000;
const IMPORT = "import:";
/** What the last part of an import found in its deck, so that the next one need not read all the cards again: a full deck of long ones takes seconds. */
const SEEN = "import-seen";
/** How many imports can be taken back later. */
const KEEP = 5;
/** Chunks of a deck changed in one step when cards are taken out: full of the longest cards, they still fit one write. */
const CHUNKS = 10;

export interface Imported { v: 1; id: string; name: string; at: number; /** By deck: whether the import made it, and a mark of each card as it was added. */ decks: { id: string; made: boolean; cards: [id: string, mark: string][] }[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function readImported(v: unknown): Imported | null {
  if (!isObj(v) || typeof v.id !== "string" || typeof v.name !== "string" || typeof v.at !== "number" || !Array.isArray(v.decks)) return null;
  const decks = v.decks.flatMap((d: unknown): Imported["decks"] => (!isObj(d) || typeof d.id !== "string" || !Array.isArray(d.cards) ? [] : [{
    id: d.id, made: d.made === true, cards: d.cards.filter((c): c is [string, string] => Array.isArray(c) && typeof c[0] === "string" && typeof c[1] === "string"),
  }]));
  return { v: 1, id: v.id, name: v.name, at: v.at, decks };
}
export const cardsIn = (i: Imported): number => i.decks.reduce((n, d) => n + d.cards.length, 0);

/** The imports that can be taken back, the newest first. */
export async function imports(ctx: WorkerCtx): Promise<Imported[]> {
  const { entries } = await ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: IMPORT, limit: 20 });
  return entries.flatMap((e) => readImported(e.value) ?? []).filter((i) => cardsIn(i) > 0).sort((a, b) => b.at - a.at);
}

const newId = (): string => `i_${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 5).toString(36).padStart(5, "0")}`;

interface Kept { v: 1; import: string; deck: string; /** How the deck stood when this was written: it counts only while that is so. */ as: string; fronts: string[]; pairs: string[] }
const standing = (d: Deck, changedAt = d.changedAt): string => `${changedAt} ${d.seq} ${d.total}`;
const keptFor = (v: unknown, id: string, deck: Deck): Seen | null => {
  const k = v as Partial<Kept> | null | undefined;
  return k?.import === id && k.deck === deck.id && k.as === standing(deck) && Array.isArray(k.fronts) && Array.isArray(k.pairs) ? { fronts: new Set(k.fronts), pairs: new Set(k.pairs) } : null;
};

export interface PartInput { import?: string; name: string; deck: Deck; create: boolean; cards: Omit<FileCard, "line" | "deck">[] }

export async function addPart(ctx: WorkerCtx, part: PartInput): Promise<{ /** Null when there is nothing to take back. */ id: string | null; added: number; known: number }> {
  if (part.import !== undefined && !/^i_[a-z0-9]{8,20}$/.test(part.import)) throw new Refusal("That import is not known.");
  const id = part.import ?? newId(), key = IMPORT + id, { deck } = part;
  if (part.import === undefined) for (const old of (await imports(ctx)).slice(KEEP - 1)) await ctx.cap("storage.kv", "deleteMany", { keys: [IMPORT + old.id] });
  const before = part.create ? undefined : (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: SEEN })).value;
  // Only the chunks the cards go to, while what was found the last time still holds. Null: it no longer did, so all of the deck is read.
  const add = (some: boolean) => editBooks(ctx, [{ id: deck.id, ...(part.create ? { create: deck } : some ? { chunks: (d: Deck) => chunksFor(d, part.cards.length) } : {}) }], ([book], beside, at) => {
    if (!book) throw new Refusal("That deck is no longer here.", "not_found");
    // What is in a shared deck goes to everyone there. An import is for the person alone.
    if (book.deck.team) throw new Refusal(`${book.deck.name} is shared with ${book.deck.team.where}. Import into a deck of your own instead.`, "conflict");
    const was = readImported(beside[key]);
    if (part.import !== undefined && !was) throw new Refusal("That import was taken back meanwhile, so nothing more was added.", "conflict");
    const all: Imported = was ?? { v: 1, id, name: part.name, at: Date.now(), decks: [] };
    const here = all.decks.find((d) => d.id === deck.id) ?? { id: deck.id, made: part.create, cards: [] };
    const kept = some ? keptFor(beside[SEEN], id, book.deck) : null;
    if (some && !kept) return null;
    const seen = kept ?? seenIn(allCards(book), new Set(here.cards.map(([c]) => c))), { add, known } = freshCards(part.cards, seen);
    if (cardsIn(all) + add.length > IMPORT_CARDS_MAX) throw new Refusal(`One import holds up to ${IMPORT_CARDS_MAX / 1000},000 cards. Import the rest from a file of its own.`);
    for (const c of add) { const card = addCard(book, c); here.cards.push([card.id, markOf(card)]); }
    if (add.length) beside[key] = { ...all, decks: [...all.decks.filter((d) => d !== here && d.id !== here.id), here] };
    // A part that is not full is the last one of its deck.
    if (part.cards.length < PART_MAX) beside[SEEN] = undefined;
    else if (add.length) beside[SEEN] = { v: 1, import: id, deck: deck.id, as: standing(book.deck, at), fronts: [...seen.fronts], pairs: [...seen.pairs] } satisfies Kept;
    return { added: add.length, known };
  }, [key, SEEN]);
  const done = (keptFor(before, id, deck) && await add(true)) || await add(false);
  if (!done) throw new Refusal("This deck is being changed somewhere else. Try again in a moment.", "conflict");
  return { id: part.import !== undefined || done.added ? id : null, ...done };
}

const taken = (n: number): string => (n === 1 ? "1 you changed, practised or deleted since was left as it is." : `${counted(n, "card")} you changed, practised or deleted since were left as they are.`);
const sharedSince = (n: number): string => `${counted(n, "card")} ${n === 1 ? "is" : "are"} in a deck you shared since, so ${n === 1 ? "it stays" : "they stay"} for everyone.`;

/** Takes out what an import added. A card that was changed, practised, moved or deleted since stays as it is, and so does every card of
 *  a deck that was shared since: taking it out here would take it out for the others too. */
export async function takeBackImport(ctx: WorkerCtx, wanted: unknown): Promise<{ removed: number; message: string }> {
  const id = tidy(wanted), found = (await imports(ctx)).find((i) => i.id === id);
  if (!found) throw new Refusal("That import can no longer be taken back.", "not_found");
  const key = IMPORT + id;
  let removed = 0, shared = 0;
  for (const d of found.decks) {
    const all = [...new Set(d.cards.map(([c]) => chunkOf(c) ?? -1))];
    try {
      for (let i = 0; i < all.length; i += CHUNKS) {
        const chunks = new Set(all.slice(i, i + CHUNKS)), later = new Set(all.slice(i + CHUNKS));
        const done = await editBooks(ctx, [{ id: d.id, chunks: (deck) => deck.chunks.map(([n]) => n).filter((n) => chunks.has(n)) }], ([book], beside) => {
          if (!book) return { gone: 0, empty: false, shared: 0 };
          const now = new Map(allCards(book).map((c) => [c.id, markOf(c)])), still = d.cards.filter(([c, mark]) => now.get(c) === mark), same = book.deck.team ? [] : still;
          for (const [c] of same) removeCard(book, cardIn(book, c).id);
          // What is left to take back, in case this stops half way.
          const was = readImported(beside[key]), cards = d.cards.filter(([c]) => later.has(chunkOf(c) ?? -1));
          if (was) beside[key] = { ...was, decks: [...was.decks.filter((x) => x.id !== d.id), ...(cards.length ? [{ ...d, cards }] : [])] };
          return { gone: same.length, empty: book.deck.total === 0, shared: still.length - same.length };
        }, [key]);
        removed += done.gone; shared += done.shared;
        if (d.made && done.empty) await deleteDeck(ctx, d.id, true);
      }
    } catch (e) {
      // A deck deleted since took its cards along.
      if (!(e instanceof Refusal && e.code === "not_found")) throw e;
    }
  }
  await ctx.cap("storage.kv", "deleteMany", { keys: [key] });
  const stayed = cardsIn(found) - removed - shared;
  return { removed, message: `Took back ${counted(removed, "card")} from ${found.name}.${shared ? ` ${sharedSince(shared)}` : ""}${stayed > 0 ? ` ${taken(stayed)}` : ""}` };
}
