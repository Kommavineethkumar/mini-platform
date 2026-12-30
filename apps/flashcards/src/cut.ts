// Deleted cards, kept for a while so that whoever deleted them can put them back by an id, as they were and with what was learned.
// Without this the way back would have to carry the cards themselves, and only the person's own screen may hand those in.
// Once they are back, the same id deletes them again, as long as nobody changed or practised them since: an undo that is itself undone.
//
// Many long cards are more than storage takes in one write. They go in steps, and each step keeps its own cards in the same write:
// `cut:<id>`, `cut:<id>.1` and so on. Whatever stops half way, the one id brings back all that went, and a second try goes on.
import type { WorkerCtx } from "@mini/sdk/worker";
import { allCards, type Book, type Card, CARD_GONE, chunkOf, chunksFor, cleanCards, type Deck, markOf, Refusal, removeCard, returnCard } from "./decks";
import { type Beside, deleteDeck, editBooks, loadDecks, readChunks, restoreDeck } from "./store";

const CUT = "cut:", KEEP_MS = 30 * 86_400_000, KEEP = 20;
/** Mini keeps values of up to 1 MB and writes 4 MB at once: the cards one step takes out, and the chunks they are in. */
const CUT_BYTES = 800_000, STEP_BYTES = 2_200_000;
interface Cut { deck: string; cards: Card[]; /** The deck went with its last card, and comes back with them. */ deckToo: boolean }
/** What is kept of a delete that was taken back: which cards came back, and how each read then. */
type Back = Omit<Cut, "cards"> & { back: [id: string, mark: string][] };

const bytesOf = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).byteLength;
const inChunks = (ids: readonly string[]) => { const wanted = new Set(ids.map(chunkOf)); return (d: Deck) => d.chunks.map(([n]) => n).filter((n) => wanted.has(n)); };

/** The cards in as few steps as storage takes, those of one chunk together. */
export async function stepsFor(ctx: WorkerCtx, deck: string, ids: readonly string[]): Promise<string[][]> {
  if (ids.length < 2) return [[...ids]];
  const book = await readChunks(ctx, deck, inChunks(ids)), sizes = new Map(allCards(book).map((c) => [c.id, bytesOf(c)])), steps: string[][] = [];
  let step: string[] = [], chunks = new Set<number | null>(), cards = 0, sent = 0;
  for (const id of [...ids].sort((a, b) => (chunkOf(a) ?? 0) - (chunkOf(b) ?? 0))) {
    const n = chunkOf(id), size = sizes.get(id) ?? 0, whole = bytesOf(book.chunks.get(n ?? -1) ?? []);
    if (step.length && (cards + size > CUT_BYTES || (!chunks.has(n) && sent + whole > STEP_BYTES))) { steps.push(step); step = []; chunks = new Set(); cards = 0; sent = 0; }
    if (!chunks.has(n)) sent += whole;
    chunks.add(n); cards += size; step.push(id);
  }
  // In one step they keep the order they were named in.
  return steps.length ? [...steps, step] : [[...ids]];
}

/** Does the steps in turn. What stops a later one is said, for the ones before it are done; what stops the first is the caller's. */
export async function inSteps(steps: readonly string[][], work: (ids: string[], n: number) => Promise<void>): Promise<string | undefined> {
  for (const [n, ids] of steps.entries()) {
    try { await work(ids, n); } catch (e) {
      if (!n) throw e;
      return e instanceof Error && e.message ? e.message : "That did not work. Try again.";
    }
  }
  return undefined;
}

const keyOf = (id: string, n: number): string => `${CUT}${id}${n ? `.${n}` : ""}`;
const idIn = (key: string): string => key.slice(CUT.length).split(".")[0] ?? "";

/** The id a delete keeps its cards under. The oldest ones go. */
async function roomForCut(ctx: WorkerCtx): Promise<string> {
  const { entries } = await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: CUT, limit: 500 }), cuts = new Map<string, { keys: string[]; at: number; back: boolean }>();
  for (const { key, value } of entries) {
    const was = cuts.get(idIn(key)), at = Number((value as { at?: unknown } | null)?.at) || 0, back = !!(value as Partial<Back> | null)?.back;
    cuts.set(idIn(key), { keys: [...(was?.keys ?? []), key], at: Math.max(was?.at ?? 0, at), back: back && was?.back !== false });
  }
  const old = [...cuts.values()].sort((a, b) => b.at - a.at)
    // Those that are back again take no room from what is still deleted.
    .filter((e, _i, all) => all.filter((x) => x.back === e.back).indexOf(e) >= KEEP - 1 || e.at < Date.now() - KEEP_MS);
  if (old.length) await ctx.cap("storage.kv", "deleteMany", { keys: old.flatMap((e) => e.keys).slice(0, 500) });
  return crypto.randomUUID();
}

/** Written together with the delete. */
const keepCut = (beside: Beside, key: string, cut: Cut): void => { beside[key] = { v: 1, at: Date.now(), ...cut }; };

/** Deletes those of the cards that are there. `back`: the id that brings them back. `stopped`: why only some went. */
export async function cutCards(ctx: WorkerCtx, deck: string, ids: string[], emptyDeckToo: boolean): Promise<{ removed: Card[]; deckToo: boolean; back: string; stopped?: string }> {
  const back = await roomForCut(ctx), removed: Card[] = [];
  let deckToo = false;
  const stopped = await inSteps(await stepsFor(ctx, deck, ids), async (some, n) => {
    const key = keyOf(back, n);
    const cards = await editBooks(ctx, [{ id: deck, chunks: inChunks(some) }], ([book], beside) => {
      const here = new Set(book ? allCards(book).map((c) => c.id) : []), gone = book ? some.filter((c) => here.has(c)).map((c) => removeCard(book, c)) : [];
      deckToo = emptyDeckToo && gone.length > 0 && book?.deck.total === 0;
      if (gone.length) keepCut(beside, key, { deck, cards: gone, deckToo });
      return gone;
    }, [key]);
    removed.push(...cards);
  });
  if (!removed.length) throw new Refusal(ids.length === 1 ? CARD_GONE : "Those cards are no longer in this deck.", "not_found");
  if (deckToo) await deleteDeck(ctx, deck);
  const order = new Map(ids.map((id, i) => [id, i]));
  return { removed: removed.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)), deckToo, back, ...(stopped ? { stopped } : {}) };
}

/** All that is kept under one id, step by step. */
async function readCut(ctx: WorkerCtx, id: unknown, gone: () => Refusal): Promise<{ deck: string; steps: { key: string; value: Partial<Cut & Back> }[] }> {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw gone();
  const { entries } = await ctx.cap<{ entries: { key: string; value: Partial<Cut & Back> & { at?: unknown } | null }[] }>("storage.kv", "getPrefix", { prefix: CUT + id, limit: 500 });
  const steps = entries.flatMap(({ key, value }) => (value && typeof value.deck === "string" && (Number(value.at) || 0) >= Date.now() - KEEP_MS ? [{ key, value }] : [])), deck = steps[0]?.value.deck;
  if (deck === undefined) throw gone();
  return { deck, steps };
}

/** Puts them back, once. What an earlier try brought back already is left alone. */
export async function putCutBack(ctx: WorkerCtx, id: unknown): Promise<{ deck: string; restored: number; /** With those of an earlier try. */ all: number }> {
  const gone = () => new Refusal("Those cards cannot be brought back any more.", "not_found"), { deck, steps } = await readCut(ctx, id, gone);
  const left = steps.filter(({ value }) => cleanCards(value).length);
  if (!left.length) throw gone();
  if (left.some(({ value }) => value.deckToo) && !(await loadDecks(ctx)).some((d) => d.id === deck)) await restoreDeck(ctx, deck, true);
  let restored = 0;
  for (const { key } of left) {
    // The chunks they were in, and those with room for the ones whose place was taken.
    const ids = cleanCards(left.find((s) => s.key === key)?.value).map((c) => c.id), chunks = (d: Deck) => [...new Set([...inChunks(ids)(d), ...chunksFor(d, ids.length)])];
    restored += await editBooks(ctx, [{ id: deck, chunks }], ([book], beside) => {
      const cut = beside[key] as Partial<Cut> | undefined, cards = cleanCards(cut);
      if (!book || !cards.length) throw gone();
      const back = cards.map((c) => returnCard(book, c)).map((c): Back["back"][number] => [c.id, markOf(c)]);
      beside[key] = { v: 1, at: Date.now(), deck, deckToo: cut?.deckToo === true, back } satisfies Back & { v: 1; at: number };
      return back.length;
    }, [key]);
  }
  return { deck, restored, all: restored + steps.reduce((n, { value }) => n + (value.back?.length ?? 0), 0) };
}

/** Deletes what `putCutBack` put back, all of it or nothing: a card that was changed, practised or moved since is no longer what was deleted. */
export async function cutAgain(ctx: WorkerCtx, id: unknown): Promise<{ deck: string; name: string; removed: number }> {
  const gone = () => new Refusal("Those cards cannot be deleted again this way any more.", "not_found"), { deck, steps } = await readCut(ctx, id, gone);
  const left = steps.filter(({ value }) => Array.isArray(value.back) && value.back.length), all = left.flatMap(({ value }) => value.back ?? []);
  if (!all.length) throw gone();
  const same = (book: Book, back: Back["back"]): void => {
    const now = new Map(allCards(book).map((c) => [c.id, markOf(c)]));
    if (back.some(([c, mark]) => now.get(c) !== mark)) throw new Refusal(all.length === 1 ? "This card was changed since, so it was left as it is." : "Some of these cards were changed since, so all were left as they are.", "conflict");
  };
  if (left.length > 1) same(await readChunks(ctx, deck, inChunks(all.map(([c]) => c))), all);
  let name = "", removed = 0, deckToo = false;
  for (const { key, value } of left) {
    await editBooks(ctx, [{ id: deck, chunks: inChunks((value.back ?? []).map(([c]) => c)) }], ([book], beside) => {
      const was = beside[key] as Partial<Back> | undefined, back = was?.back;
      if (!book || !back) throw gone();
      same(book, back);
      const cards = back.map(([c]) => removeCard(book, c));
      deckToo = left.some((s) => s.value.deckToo) && book.deck.total === 0;
      keepCut(beside, key, { deck, cards, deckToo });
      name = book.deck.name;
    }, [key]);
    removed += value.back?.length ?? 0;
  }
  if (deckToo) await deleteDeck(ctx, deck, true);
  return { deck, name, removed };
}
