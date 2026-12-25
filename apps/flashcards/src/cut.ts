// Deleted cards, kept for a while so that whoever deleted them can put them back by an id, as they were and with what was learned.
// Without this the way back would have to carry the cards themselves, and only the person's own screen may hand those in.
// Once they are back, the same id deletes them again, as long as nobody changed or practised them since: an undo that is itself undone.
import type { WorkerCtx } from "@mini/sdk/worker";
import { allCards, type Card, chunkOf, cleanCards, markOf, Refusal, removeCard, returnCard } from "./decks";
import { type Beside, deleteDeck, editBooks, loadDecks, restoreDeck } from "./store";

const CUT = "cut:", KEEP_MS = 30 * 86_400_000, KEEP = 20;
/** Mini keeps values of up to 1 MB. A bigger delete has no way back, and says so by naming none. */
const CUT_BYTES = 900_000;
interface Cut { deck: string; cards: Card[]; /** The deck went with its last card, and comes back with them. */ deckToo: boolean }
/** What is kept of a delete that was taken back: which cards came back, and how each read then. */
type Back = Omit<Cut, "cards"> & { back: [id: string, mark: string][] };

/** The key a delete keeps its cards under. The oldest ones go. */
export async function roomForCut(ctx: WorkerCtx): Promise<string> {
  const { entries } = await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: CUT, limit: 500 });
  const old = entries.map(({ key, value }) => ({ key, at: Number((value as { at?: unknown } | null)?.at) || 0, back: !!(value as Partial<Back> | null)?.back })).sort((a, b) => b.at - a.at)
    // Those that are back again take no room from what is still deleted.
    .filter((e, _i, all) => all.filter((x) => x.back === e.back).indexOf(e) >= KEEP - 1 || e.at < Date.now() - KEEP_MS);
  if (old.length) await ctx.cap("storage.kv", "deleteMany", { keys: old.map((e) => e.key) });
  return CUT + crypto.randomUUID();
}

/** Written together with the delete. Answers the id, or nothing when they are too much to keep. */
export function keepCut(beside: Beside, key: string, cut: Cut): string | undefined {
  const value = { v: 1, at: Date.now(), ...cut };
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > CUT_BYTES) return undefined;
  beside[key] = value;
  return key.slice(CUT.length);
}

async function readCut(ctx: WorkerCtx, id: unknown, gone: () => Refusal): Promise<{ key: string; value: unknown }> {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw gone();
  const key = CUT + id;
  return { key, value: (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key })).value };
}

/** Puts them back, once. */
export async function putCutBack(ctx: WorkerCtx, id: unknown): Promise<{ deck: string; restored: number }> {
  const gone = () => new Refusal("Those cards cannot be brought back any more.", "not_found");
  const { key, value } = await readCut(ctx, id, gone);
  const cut = value as (Partial<Cut> & { at?: unknown }) | null, cards = cleanCards(cut);
  if (!cut || typeof cut.deck !== "string" || !cards.length || (Number(cut.at) || 0) < Date.now() - KEEP_MS) throw gone();
  const deck = cut.deck;
  if (cut.deckToo && !(await loadDecks(ctx)).some((d) => d.id === deck)) await restoreDeck(ctx, deck, true);
  return editBooks(ctx, [{ id: deck }], ([book], beside) => {
    if (!book || !beside[key]) throw gone();
    const back = cards.map((c) => returnCard(book, c)).map((c): Back["back"][number] => [c.id, markOf(c)]);
    beside[key] = { v: 1, at: Date.now(), deck, deckToo: cut.deckToo === true, back } satisfies Back & { v: 1; at: number };
    return { deck, restored: back.length };
  }, [key]);
}

/** Deletes what `putCutBack` put back, all of it or nothing: a card that was changed, practised or moved since is no longer what was deleted. */
export async function cutAgain(ctx: WorkerCtx, id: unknown): Promise<{ deck: string; name: string; removed: number; back?: string }> {
  const gone = () => new Refusal("Those cards cannot be deleted again this way any more.", "not_found");
  const { key, value } = await readCut(ctx, id, gone), was = value as (Partial<Back> & { at?: unknown }) | null;
  if (!was || typeof was.deck !== "string" || !Array.isArray(was.back) || !was.back.length || (Number(was.at) || 0) < Date.now() - KEEP_MS) throw gone();
  const { deck, back } = was, wanted = new Set(back.map(([c]) => chunkOf(c)));
  const done = await editBooks(ctx, [{ id: deck, chunks: (d) => d.chunks.map(([n]) => n).filter((n) => wanted.has(n)) }], ([book], beside) => {
    if (!book || !(beside[key] as Partial<Back> | undefined)?.back) throw gone();
    const now = new Map(allCards(book).map((c) => [c.id, markOf(c)]));
    if (back.some(([c, mark]) => now.get(c) !== mark)) throw new Refusal(back.length === 1 ? "This card was changed since, so it was left as it is." : "Some of these cards were changed since, so all were left as they are.", "conflict");
    const cards = back.map(([c]) => removeCard(book, c)), deckToo = was.deckToo === true && book.deck.total === 0;
    beside[key] = undefined;
    return { name: book.deck.name, removed: cards.length, deckToo, back: keepCut(beside, key, { deck, cards, deckToo }) };
  }, [key]);
  if (done.deckToo) await deleteDeck(ctx, deck, true);
  return { deck, name: done.name, removed: done.removed, ...(done.back ? { back: done.back } : {}) };
}
