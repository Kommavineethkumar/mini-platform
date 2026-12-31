// What a shop came to, written into Spending, Mini's app for what one spends, on the person's press. The amount is in Spending's own
// currency. Each total goes there once, under a key the page gives it, so a second press, or one after Mini stopped in between, does not
// write it twice. Cookbook remembers which ticked things a total was for (`shopTotals.ts`), so that it does not ask about them again.
import type { WorkerCtx } from "@mini/sdk/worker";
import { plainMoney, toDecimal } from "@mini/sdk/money";
import { isCurrency } from "@mini/types/currencies";
import { cashOf, costOf } from "./costs";
import { cutTo } from "./dish";
import { readTotals, SPENT, THINGS_MAX, totalsOut } from "./shopTotals";
import { change, refuse } from "./store";

/** What it is called there. Spending finds the category by it: one the person named so or chose for it before, or else Food. */
const GROCERIES = "Groceries";
const KEY = /^[A-Za-z0-9_-]{1,80}$/;

type Result = "changed" | "removed" | "kept" | "gone";
/** Why Spending said no, in words. An older one without these actions counts as not there. */
const whyNot = (e: unknown): string => ((e as { code?: string } | null)?.code === "not_found" ? "Spending is not installed here, or it is turned off." : (e as { message?: string } | null)?.message || "Spending did not answer.");
const updateThere = async (ctx: WorkerCtx, key: string, to: Record<string, unknown>): Promise<Result> => (await ctx.invoke<{ result: Result }>("spending.linked.update.v1", { key, ...to })).result;
/** Also asked before anything is written: a Spending from before 0.2.0 has no such action, and would take the entry but not its key. */
const currencyThere = async (ctx: WorkerCtx): Promise<string> => (await ctx.invoke<{ currency: string }>("spending.linked.v1", {})).currency;

export interface SpendingState { ready: boolean; /** What Spending counts in. */ currency?: string; /** Why nothing can be written there. */ why?: string }
export async function stateOf(ctx: WorkerCtx): Promise<SpendingState> {
  try { return { ready: true, currency: await currencyThere(ctx) }; } catch (e) { return { ready: false, why: whyNot(e) }; }
}

export const keyOf = (v: unknown): string => { if (typeof v !== "string" || !KEY.test(v)) throw refuse("key is a name for this shop, up to 80 letters, digits, - and _."); return v; };

/** Writes one total. `said`: how it reads. */
export async function putTotal(ctx: WorkerCtx, key: string, input: { amount?: unknown; currency?: unknown; items?: unknown }, date: string): Promise<{ said: string; message: string }> {
  const { amount, currency, items = [] } = input;
  if (typeof amount !== "number") throw refuse("Give the amount as a number, like 42.5.");
  if (currency !== undefined && !isCurrency(currency)) throw refuse("currency must be a code like EUR.");
  if (!Array.isArray(items) || items.length > THINGS_MAX || !items.every((i) => typeof i === "string" && i.length <= 100)) throw refuse(`items must be a list of up to ${THINGS_MAX} ids.`);
  const about = (e: unknown): Error => refuse(whyNot(e), "conflict");
  const code = await currencyThere(ctx).catch((e) => { throw about(e); });
  if (currency !== undefined && currency !== code) throw refuse("Spending counts in another currency now. Nothing was written. Close this and try again.", "conflict");
  const read = costOf(amount, code), cash = cashOf(code);
  if ("help" in read) throw refuse(read.help);
  const now = { amount: toDecimal(read.minor, cash), currency: code }, said = `${plainMoney(read.minor, cash)} for groceries`;
  let budget: string | undefined, theirs = false;
  try {
    const r = await ctx.invoke<{ already?: boolean; budget?: string; entry: { amount: number } }>("spending.add.v1", { key, ...now, what: GROCERIES, date });
    budget = r.budget;
    // It went there before the answer was lost, and the person has corrected the total since.
    if (r.already && r.entry.amount !== now.amount) theirs = await updateThere(ctx, key, now) === "kept";
  } catch (e) { throw about(e); }
  if (theirs) throw refuse("This shop is in Spending already, and you changed it there, so it stays as it is.", "conflict");
  await change(ctx, { beside: [SPENT] }, (s) => { s.beside[SPENT] = totalsOut([...readTotals(s.beside[SPENT]).filter((t) => t.key !== key), ...(items.length ? [{ key, ids: items as string[] }] : [])]); }, false);
  return { said: cutTo(said, 60), message: [`${said} is in Spending.`, budget].filter(Boolean).join(" ") };
}

/** Takes a total out again. One the person changed there stays, and they are told. */
export async function takeTotalOut(ctx: WorkerCtx, key: string): Promise<string> {
  let r: Result;
  try { r = await updateThere(ctx, key, { remove: true }); } catch (e) { throw refuse(whyNot(e), "conflict"); }
  if (r === "kept") throw refuse("It stays in Spending, because you changed it there.", "conflict");
  await change(ctx, { beside: [SPENT] }, (s) => { s.beside[SPENT] = totalsOut(readTotals(s.beside[SPENT]).filter((t) => t.key !== key)); }, false);
  return r === "gone" ? "It is not in Spending any more." : "It is taken out of Spending.";
}
