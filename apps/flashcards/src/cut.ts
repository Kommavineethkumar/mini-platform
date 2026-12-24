// Deleted cards, kept for a while so that whoever deleted them can put them back by an id, as they were and with what was learned.
// Without this the way back would have to carry the cards themselves, and only the person's own screen may hand those in.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type Card, cleanCards, Refusal, returnCard } from "./decks";
import { type Beside, editBooks, loadDecks, restoreDeck } from "./store";

const CUT = "cut:", KEEP_MS = 30 * 86_400_000, KEEP = 20;
/** Mini keeps values of up to 1 MB. A bigger delete has no way back, and says so by naming none. */
const CUT_BYTES = 900_000;
interface Cut { deck: string; cards: Card[]; /** The deck went with its last card, and comes back with them. */ deckToo: boolean }

/** The key a delete keeps its cards under. The oldest ones go. */
export async function roomForCut(ctx: WorkerCtx): Promise<string> {
  const { entries } = await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: CUT, limit: 500 });
  const old = entries.map(({ key, value }) => ({ key, at: Number((value as { at?: unknown } | null)?.at) || 0 })).sort((a, b) => b.at - a.at)
    .filter((e, i) => i >= KEEP - 1 || e.at < Date.now() - KEEP_MS);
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

/** Puts them back, once. */
export async function putCutBack(ctx: WorkerCtx, id: unknown): Promise<number> {
  const gone = () => new Refusal("Those cards cannot be brought back any more.", "not_found");
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw gone();
  const key = CUT + id, { value } = await ctx.cap<{ value: unknown }>("storage.kv", "get", { key });
  const cut = value as (Partial<Cut> & { at?: unknown }) | null, cards = cleanCards(cut);
  if (!cut || typeof cut.deck !== "string" || !cards.length || (Number(cut.at) || 0) < Date.now() - KEEP_MS) throw gone();
  const deck = cut.deck;
  if (cut.deckToo && !(await loadDecks(ctx)).some((d) => d.id === deck)) await restoreDeck(ctx, deck);
  return editBooks(ctx, [{ id: deck }], ([book], beside) => {
    if (!book || !beside[key]) throw gone();
    beside[key] = undefined;
    return cards.map((c) => returnCard(book, c)).length;
  }, [key]);
}
