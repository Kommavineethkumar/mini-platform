// What a fill-up or work cost, written into Spending, Mini's app for what one spends: only when the person asks for it, entry by entry.
// The entry's id is the key Spending knows it by, so it is not written twice even when Mini stopped between the two. What was written
// is remembered under `spent:<entry id>`: only such an entry is followed, and one the person changed in Spending is left alone.
import { currencyOf } from "@mini/types/currencies";
import type { WorkerCtx } from "@mini/sdk/worker";
import { money, problem, readFill, readVehicle, readWork, type Vehicle } from "./core";
import { isDay } from "./days";
import { toDecimal } from "./money";

export const SPENT = "spent:";
/** Spending's own category for it. One the person chose for the same words comes first there. */
const CATEGORY = "Transport";

/** What stands there for an entry, the amount as a decimal. */
interface There { amount: number; what: string; date: string }
/** `out`: taken out because the entry or its cost went; it goes back in when that comes back. */
interface Mark extends There { v: 1; out?: true }
interface Cost extends There { car: Vehicle; /** In words, for the messages. */ said: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const readMark = (x: unknown): Mark | null => (isObj(x) && typeof x.amount === "number" && typeof x.what === "string" && isDay(x.date) ? { v: 1, amount: x.amount, what: x.what, date: x.date, ...(x.out === true ? { out: true } : {}) } : null);
const get = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key })).value ?? null;
const markOf = async (ctx: WorkerCtx, id: string) => readMark(await get(ctx, SPENT + id));
const forget = (ctx: WorkerCtx, ids: readonly string[]) => ctx.cap("storage.kv", "deleteMany", { keys: ids.map((id) => SPENT + id) });
const remember = (ctx: WorkerCtx, id: string, { amount, what, date }: There, out?: true) => ctx.cap("storage.kv", "set", { key: SPENT + id, value: { v: 1, amount, what, date, ...(out ? { out } : {}) } satisfies Mark });
const same = (a: There, b: There): boolean => a.amount === b.amount && a.what === b.what && a.date === b.date;
const plain = ({ amount, what, date }: There): There => ({ amount, what, date });

/** The entry as Spending is to have it, or null when it is gone or has no cost. */
async function costAt(ctx: WorkerCtx, id: string): Promise<Cost | null> {
  const raw = await get(ctx, id), fill = id.startsWith("fill:") ? readFill(raw) : null, e = fill ?? (id.startsWith("work:") ? readWork(raw) : null), car = readVehicle(await get(ctx, `car:${id.split(":")[1] ?? ""}`));
  if (!e?.cost || !car) return null;
  const what = "what" in e ? e.what : car.fuel === "kwh" ? "Charging" : "Fuel";
  return { amount: toDecimal(e.cost), what, date: e.day, car, said: `${what}, ${money(e.cost, car.currency)}` };
}

// ---------------------------------------------------------------- the other app

type Result = "changed" | "removed" | "kept" | "gone";
const NOT_THERE = "Spending is not installed here, or it is turned off.";
/** Why Spending said no, in words. An older one without these actions counts as not there. */
const whyNot = (e: unknown): string => ((e as { code?: string } | null)?.code === "not_found" ? NOT_THERE : (e as { message?: string } | null)?.message || "Spending did not answer.");
const updateThere = async (ctx: WorkerCtx, id: string, to: Record<string, unknown>): Promise<Result> => (await ctx.invoke<{ result: Result }>("spending.linked.update.v1", { key: id, ...to })).result;

/** Writes it there, or puts right what is there from before. False: it was there. */
async function addThere(ctx: WorkerCtx, id: string, c: Cost): Promise<boolean> {
  // Asked first: a Spending from before 0.2.0 would take the entry but not its key, so it could be written twice and never be taken out.
  await ctx.invoke("spending.linked.v1", {});
  const now = { ...plain(c), currency: c.car.currency };
  const { already, entry } = await ctx.invoke<{ already?: boolean; entry: There }>("spending.add.v1", { key: id, ...now, category: CATEGORY, note: c.car.name });
  if (already && !same(entry, c)) await updateThere(ctx, id, now);
  await remember(ctx, id, c);
  return !already;
}

export interface SpendingState { /** It is there and keeps the vehicle's currency. */ ready: boolean; /** Why not, when it is not. */ why?: string; /** It is there, but in another currency. */ differs?: true; /** The vehicle's entries that are there. */ ids: string[] }
export async function stateOf(ctx: WorkerCtx, v: Vehicle): Promise<SpendingState> {
  try {
    const r = await ctx.invoke<{ currency: string; entries: { key: string }[] }>("spending.linked.v1", { prefix: "" });
    if (r.currency !== v.currency) return { ready: false, why: `Spending is in ${currencyOf(r.currency).name} and ${v.name} is in ${currencyOf(v.currency).name}, so nothing can be written there.`, differs: true, ids: [] };
    return { ready: true, ids: r.entries.map((e) => e.key).filter((id) => id.split(":")[1] === v.id.split(":")[1]) };
  } catch (e) {
    return { ready: false, why: whyNot(e), ids: [] };
  }
}

/** Writes the cost of one entry, once. */
export async function putThere(ctx: WorkerCtx, id: string): Promise<{ fresh: boolean; said: string }> {
  const c = await costAt(ctx, id);
  if (!c) throw (await get(ctx, id)) === null ? problem("That is not here any more.", "not_found") : problem("Nothing is written down about what this cost. Add the cost first.", "conflict");
  try { return { fresh: await addThere(ctx, id, c), said: c.said }; } catch (e) { throw problem(whyNot(e), "conflict"); }
}

/** Takes one out again, by the person's word: it does not come back by itself. */
export async function takeOut(ctx: WorkerCtx, id: string): Promise<{ result: Result; said: string }> {
  const said = (await costAt(ctx, id))?.said ?? (await markOf(ctx, id))?.what ?? "This";
  let result: Result;
  try { result = await updateThere(ctx, id, { remove: true }); } catch (e) { throw problem(whyNot(e), "conflict"); }
  if (result !== "kept") await forget(ctx, [id]);
  return { result, said };
}

/**
 * After an entry was changed, deleted or brought back: what was written for it follows. Answers a sentence when there is something to
 * say about it. Nothing here can fail the change; what could not follow is tried again with the next change of the entry.
 */
export async function follow(ctx: WorkerCtx, id: string): Promise<string | undefined> {
  const mark = await markOf(ctx, id);
  if (!mark) return undefined;
  const now = await costAt(ctx, id);
  if (now ? !mark.out && same(mark, now) : mark.out) return undefined;
  try {
    if (mark.out && now) return (await addThere(ctx, id, now)) ? "It is in Spending again too." : undefined;
    const r = await updateThere(ctx, id, now ? { ...plain(now), currency: now.car.currency } : { remove: true });
    if (r === "gone") await forget(ctx, [id]);
    else if (now) await remember(ctx, id, now);
    else if (r === "removed") await remember(ctx, id, mark, true);
    return r === "removed" ? "It is taken out of Spending too." : r === "changed" ? "Spending is changed too." : r === "kept" ? (now ? "Spending stays as it is, because you changed the entry there." : "It stays in Spending, because you changed it there.") : undefined;
  } catch (e) {
    return mark.out ? `It is not in Spending again. ${whyNot(e)}` : `It stays as it is in Spending. ${whyNot(e)}`;
  }
}

/** The entries of a vehicle that were written there. */
export async function written(ctx: WorkerCtx, car: string): Promise<string[]> {
  const own = car.split(":")[1] ?? "", all = await Promise.all(["fill", "work"].map((type) => ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: `${SPENT}${type}:${own}:`, limit: 2000 })));
  return all.flatMap((r) => r.entries).filter((e) => { const m = readMark(e.value); return m && !m.out; }).map((e) => e.key.slice(SPENT.length));
}

/** The entries of an import that were written there. Asked before it is taken back. */
export async function writtenBy(ctx: WorkerCtx, from: string): Promise<string[]> {
  const { keys } = await ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix: SPENT }), out: string[] = [];
  for (const id of keys.map((k) => k.slice(SPENT.length))) if ((await get(ctx, id) as { from?: unknown } | null)?.from === from) out.push(id);
  return out;
}
/** After it was: what was written for its entries goes too. They cannot come back, so nothing is remembered about them. */
export async function followGone(ctx: WorkerCtx, ids: readonly string[]): Promise<string | undefined> {
  const said = new Set<string>();
  for (const id of ids) { const says = await follow(ctx, id); if (says) said.add(says); }
  if (ids.length) await forget(ctx, ids);
  return said.size ? [...said].join(" ") : undefined;
}
