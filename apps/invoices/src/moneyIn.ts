// Payments added to the money that came in, in Spending, Mini's app for what one spends and gets: one at a time, on the person's
// press. Spending gets a key for each, so the same payment is never there twice, and only Invoices can take out what it wrote. That a
// payment was added is noted under `moneyin:<payment id>`, so Spending is only asked about those when one is removed.
import type { WorkerCtx } from "@mini/sdk/worker";
import { currencyOf } from "@mini/types/currencies";
import type { Invoice, Payment } from "./invoice";
import { toDecimal } from "./money";
import { getMany, refuse } from "./store";

const NOTED = "moneyin:", KEY = "payment:";
/** The most that Spending keeps of the words. */
const WHAT_MAX = 120;

/** `ready`: it can be added there. `why`: in words, when Spending is there and keeps another currency. `payments`: the ids of those of the invoice that are there. */
export interface MoneyInState { ready: boolean; why?: string; payments: string[] }

const NOT_THERE = "Spending is not installed here, or it is turned off.";
const whyNot = (e: unknown): string => ((e as { code?: string } | null)?.code === "not_found" ? NOT_THERE : (e as { message?: string } | null)?.message || "Spending did not answer.");

interface Look { currency: string; /** Left out by a Spending from before it took money in from other apps. */ income?: { key: string }[] }
const look = (ctx: WorkerCtx): Promise<Look> => ctx.invoke<Look>("spending.linked.v1", { income: true, prefix: KEY });
/** Why it cannot be added, in words, and whether that is because of the currency. */
function against(got: Look, inv: Pick<Invoice, "currency">): { why: string; differs?: true } | null {
  if (!got.income) return { why: "This Spending is an older one. Update it, then try again." };
  return got.currency === inv.currency ? null : { why: `Spending is in ${currencyOf(got.currency).name} and this invoice is in ${currencyOf(inv.currency).name}, so its payments cannot be added there.`, differs: true };
}

export async function stateFor(ctx: WorkerCtx, inv: Invoice): Promise<MoneyInState> {
  if (!inv.payments.length) return { ready: false, payments: [] };
  try {
    const got = await look(ctx), no = against(got, inv), there = new Set((got.income ?? []).map((e) => e.key));
    return { ready: !no, ...(no?.differs ? { why: no.why } : {}), payments: inv.payments.filter((p) => there.has(KEY + p.id)).map((p) => p.id) };
  } catch { return { ready: false, payments: [] }; }
}

function whatOf(inv: Invoice): string {
  const end = `invoice ${inv.number}`;
  if (!inv.client.name) return `Invoice ${inv.number}`;
  let name = "";
  for (const c of inv.client.name) { if (name.length + c.length + 2 + end.length > WHAT_MAX) break; name += c; }
  return `${name}, ${end}`;
}

/** Adds one payment, on the day it was paid. False when it was there already. */
export async function putIn(ctx: WorkerCtx, inv: Invoice, p: Payment): Promise<boolean> {
  let no: ReturnType<typeof against>;
  // Asked first: a Spending from before would take the payment but not its key, so it could be there twice.
  try { no = against(await look(ctx), inv); } catch (e) { throw refuse(whyNot(e), "conflict"); }
  if (no) throw refuse(no.why, "conflict");
  // Noted first: were Mini to stop between the two, removing the payment would still ask Spending for it.
  await ctx.cap("storage.kv", "set", { key: NOTED + p.id, value: 1 });
  try {
    return !(await ctx.invoke<{ already?: boolean }>("spending.income.add.v1", { key: KEY + p.id, currency: inv.currency, amount: toDecimal(p.amount, inv.currency), what: whatOf(inv), date: p.date })).already;
  } catch (e) { throw refuse(whyNot(e), "conflict"); }
}

/** kept: the person changed it there, so it stays; gone: it is not there any more. */
export async function takeOut(ctx: WorkerCtx, id: string): Promise<"removed" | "kept" | "gone"> {
  try {
    const { result } = await ctx.invoke<{ result: "removed" | "kept" | "gone" }>("spending.linked.update.v1", { key: KEY + id, income: true, remove: true });
    if (result !== "kept") await ctx.cap("storage.kv", "delete", { key: NOTED + id });
    return result;
  } catch (e) { throw refuse(whyNot(e), "conflict"); }
}

/** Those of these payments that were added to Spending. */
export async function noted(ctx: WorkerCtx, ids: readonly string[]): Promise<string[]> {
  const values = ids.length ? await getMany(ctx, ids.map((id) => NOTED + id)) : {};
  return ids.filter((id) => values[NOTED + id] !== undefined);
}

export const KEPT = "It stays in Spending, because you changed it there.";
/** Payments are off their invoice: they go from Spending too. Answers a sentence when there is something to say, and those that went. The invoice is changed by now, so this never fails. */
export async function follow(ctx: WorkerCtx, ids: readonly string[]): Promise<{ says?: string; out: string[] }> {
  const said = new Set<string>(), out: string[] = [];
  for (const id of await noted(ctx, ids).catch(() => [])) {
    try {
      const r = await takeOut(ctx, id);
      if (r === "removed") { out.push(id); said.add("It is taken out of Spending too."); }
      if (r === "kept") said.add(KEPT);
    } catch (e) { said.add(`Spending still has it. ${(e as Error).message}`); }
  }
  return { ...(said.size ? { says: [...said].join(" ") } : {}), out };
}

/** The removal was taken back: what went from Spending with it is there again. */
export async function again(ctx: WorkerCtx, inv: Invoice, p: Payment): Promise<string> {
  try { await putIn(ctx, inv, p); return "It is in Spending again too."; } catch (e) { return `It is not in Spending again. ${(e as Error).message}`; }
}
