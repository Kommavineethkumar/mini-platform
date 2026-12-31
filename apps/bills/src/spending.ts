// Payments written into Spending, Mini's app for what one spends: by the person's press for a bill they pay by hand, or by the
// switch on a bill that pays itself. Each payment goes there once. Bills remembers what it wrote under `spent:<bill id>`, and gives
// Spending a key for each, so a payment is not written twice even when Mini stopped between the two.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type Bill, byHand, type Payment, paymentsIn, problem, unreadable } from "./core";
import { currencyOf } from "@mini/types/currencies";
import { dateText, isDay } from "./days";
import { swap, TRIES, values } from "./kv";
import { type Cash, toDecimal } from "@mini/sdk/money";

export const SPENT = "spent:";
/** Payments remembered for one bill: over five years of a daily one. */
const MARKS_MAX = 2000;
/** The most written in one go; the rest follows in the next. */
const AT_ONCE = 40;

export interface Spent {
  /** By payment date: what was written there, as a decimal. */
  done: Record<string, number>;
  /** Payments before this day count as written: their marks were let go. */
  before: string;
}
export function readSpent(v: unknown): Spent {
  const o = (typeof v === "object" && v !== null ? v : {}) as { done?: unknown; before?: unknown };
  const done = Object.entries(typeof o.done === "object" && o.done !== null ? o.done : {}).filter((e): e is [string, number] => isDay(e[0]) && typeof e[1] === "number");
  return { done: Object.fromEntries(done), before: isDay(o.before) ? o.before : "" };
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** There are marks, and none of them can be read: a payment that is in Spending, or that the person took out there, would look like a new one. */
const lost = (v: unknown): boolean => v !== undefined && v !== null && !(isObj(v) && (isObj(v.done) || (v.done === undefined && isDay(v.before))));
/** The marks that cannot be read among good ones. Their payments count as written, and they stay. */
const oddOf = (v: unknown): Record<string, unknown> => Object.fromEntries(Object.entries(isObj(v) && isObj(v.done) ? v.done : {}).filter(([day, amount]) => !isDay(day) || typeof amount !== "number"));
const marksOf = async (ctx: WorkerCtx, id: string): Promise<Spent> => readSpent((await values(ctx, [SPENT + id]))[SPENT + id]);

/** Marks payments as written with their amount, or with null as not written any more. */
async function mark(ctx: WorkerCtx, id: string, marks: Record<string, number | null>): Promise<void> {
  if (!Object.keys(marks).length) return;
  const key = SPENT + id;
  for (let i = 0; i < TRIES; i++) {
    const seen = await values(ctx, [key]), { done, before } = readSpent(seen[key]);
    if (lost(seen[key])) return;
    const odd = Object.fromEntries(Object.entries(oddOf(seen[key])).filter(([day]) => !Object.hasOwn(marks, day))), any = Object.keys(odd).length > 0;
    const all = Object.entries({ ...done, ...marks }).filter((e): e is [string, number] => e[1] !== null).sort(([a], [b]) => (a < b ? -1 : 1)), kept = all.slice(-MARKS_MAX);
    const from = all.length > kept.length ? kept[0]?.[0] ?? "" : before;
    if (await swap(ctx, seen, [key], kept.length || from || any ? { [key]: { v: 1, done: { ...Object.fromEntries(kept), ...odd }, ...(from ? { before: from } : {}) } } : {}, kept.length || from || any ? [] : [key])) return;
  }
}

// ---------------------------------------------------------------- the other app

type Result = "changed" | "removed" | "kept" | "gone";
const codeOf = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;
const NOT_THERE = "Spending is not installed here, or it is turned off.";
/** Why Spending said no, in words. An older one without these actions counts as not there. */
const whyNot = (e: unknown): string => (codeOf(e) === "not_found" ? NOT_THERE : (e as { message?: string } | null)?.message || "Spending did not answer.");

export interface SpendingState { /** It is there and keeps the same currency. */ ready: boolean; /** Why not, when it is not. */ why?: string; /** It is there, but in another currency. */ differs?: true; /** The payments of the bill asked about that are there. */ dates: string[] }
export async function stateOf(ctx: WorkerCtx, cash: Cash, id?: string): Promise<SpendingState> {
  try {
    const r = await ctx.invoke<{ currency: string; entries: { key: string }[] }>("spending.linked.v1", id ? { prefix: `${id}:` } : {});
    if (r.currency !== cash.code) return { ready: false, why: `Spending is in ${currencyOf(r.currency).name} and Bills is in ${currencyOf(cash.code).name}, so nothing can be written there.`, differs: true, dates: [] };
    return { ready: true, dates: r.entries.map((e) => e.key.slice((id ?? "").length + 1)).filter(isDay).sort() };
  } catch (e) {
    return { ready: false, why: whyNot(e), dates: [] };
  }
}

const OUT_TOO = "It is taken out of Spending too.", STAYS = "It stays in Spending, because you changed it there.";

const paidOn = (b: Bill, date: string): string | undefined => b.log[date]?.paid;
/** One that pays itself counts as paid once its day has come. */
const isPaid = (b: Bill, date: string, today: string): boolean => (byHand(b, date) ? !!paidOn(b, date) : date <= today);
const paymentOn = (b: Bill, date: string): Payment | undefined => paymentsIn(b, date, date)[0];

/** Writes payments, each on the day it was paid, and remembers them. Answers those that were not there yet. */
async function write(ctx: WorkerCtx, b: Bill, cash: Cash, payments: readonly Payment[]): Promise<string[]> {
  const marks: Record<string, number> = {}, fresh: string[] = [];
  try {
    for (const p of payments) {
      const amount = toDecimal(p.amount, cash);
      const date = (byHand(b, p.date) && paidOn(b, p.date)) || p.date;
      const r = await ctx.invoke<{ already?: boolean; entry: { amount: number; date: string } }>("spending.add.v1", { key: `${b.id}:${p.date}`, amount, currency: cash.code, what: b.name, category: "bills", date });
      // Spending was away when an earlier one should have gone: that entry becomes this payment.
      if (r.already && (r.entry.amount !== amount || r.entry.date !== date)) await updateThere(ctx, b.id, p.date, { amount, currency: cash.code, date });
      marks[p.date] = amount;
      if (!r.already) fresh.push(p.date);
    }
  } finally {
    await mark(ctx, b.id, marks);
  }
  return fresh;
}

/** Writes the payments of `dates`, or without them the last one that is paid. */
export async function putThere(ctx: WorkerCtx, b: Bill, cash: Cash, dates: readonly string[] | undefined, today: string): Promise<{ dates: string[]; fresh: string[] }> {
  const last = () => { const early = Object.keys(b.log).filter((d) => paidOn(b, d)).sort().pop() ?? today; return paymentsIn(b, b.terms[0]?.from ?? today, early > today ? early : today).filter((p) => isPaid(b, p.date, today)).slice(-1); };
  const payments = dates ? dates.map((date) => {
    const p = isDay(date) ? paymentOn(b, date) : undefined;
    if (!p) throw problem(`“${b.name}” has no payment on ${isDay(date) ? dateText(date, today) : `“${String(date)}”`}.`, "not_found");
    if (!isPaid(b, date, today)) throw problem(byHand(b, date) ? `The payment of ${dateText(date, today)} is not marked as paid yet.` : `The payment of ${dateText(date, today)} is still to come.`, "conflict");
    return p;
  }) : last();
  if (!payments.length) throw problem(`“${b.name}” has no payment that is paid yet.`, "not_found");
  if (lost((await values(ctx, [SPENT + b.id]))[SPENT + b.id])) throw unreadable(`What Bills wrote into Spending for “${b.name}”`);
  try { await takesKeys(ctx); return { dates: payments.map((p) => p.date), fresh: await write(ctx, b, cash, payments) }; } catch (e) { throw problem(whyNot(e), "conflict"); }
}

/** Asked before anything new is written. A Spending from before 0.2.0 has no such action: it would take the entry but not its key, so it could be written twice and never be taken out again. */
const takesKeys = (ctx: WorkerCtx) => ctx.invoke("spending.linked.v1", {});
const updateThere = async (ctx: WorkerCtx, id: string, date: string, to: Record<string, unknown>): Promise<Result> => (await ctx.invoke<{ result: Result }>("spending.linked.update.v1", { key: `${id}:${date}`, ...to })).result;

/** The days of the payments that were written for a bill. */
export const written = async (ctx: WorkerCtx, id: string): Promise<string[]> => Object.keys((await marksOf(ctx, id)).done);

/** After adding a bill was undone: what it wrote goes too, or the same bill added again would count twice. */
export async function takeAway(ctx: WorkerCtx, id: string, dates: readonly string[]): Promise<string | undefined> {
  if (!dates.length) return undefined;
  try {
    const { stay } = await takeOut(ctx, id, dates);
    return !stay.length ? OUT_TOO : STAYS;
  } catch (e) { return `It stays as it is in Spending. ${(e as Error).message}`; }
}

/** Takes payments out again. `stay`: those that stay, because the person changed them there. */
export async function takeOut(ctx: WorkerCtx, id: string, dates: readonly string[]): Promise<{ out: string[]; stay: string[] }> {
  const marks: Record<string, null> = {}, out: string[] = [], stay: string[] = [];
  try {
    for (const date of dates) { const r = await updateThere(ctx, id, date, { remove: true }); if (r === "kept") stay.push(date); if (r === "removed") out.push(date); marks[date] = null; }
  } catch (e) { throw problem(whyNot(e), "conflict"); } finally { await mark(ctx, id, marks); }
  return { out, stay };
}

/**
 * After a change to a bill: what was written for its payments follows. One that is not paid after all is taken out, one that came
 * to something else, or was paid on another day than `before` had it, is changed. Answers a sentence when there is something to say about it, and the payments that were taken out,
 * for the undo of the change to bring back.
 */
export async function follow(ctx: WorkerCtx, b: Bill, cash: Cash, before?: Bill | null): Promise<{ says?: string; out: string[] }> {
  const { done } = await marksOf(ctx, b.id), marks: Record<string, number | null> = {}, said = new Set<string>(), out: string[] = [];
  for (const [date, was] of Object.entries(done)) {
    const unpaid = byHand(b, date) && !paidOn(b, date), now = paymentOn(b, date), amount = now && toDecimal(now.amount, cash);
    const moved = !!before && byHand(b, date) && paidOn(before, date) !== undefined && paidOn(b, date) !== undefined && paidOn(before, date) !== paidOn(b, date);
    if (!unpaid && (amount === undefined || (amount === was && !moved))) continue;
    try {
      const r = await updateThere(ctx, b.id, date, unpaid ? { remove: true } : { amount, currency: cash.code, ...(moved ? { date: paidOn(b, date) } : {}) });
      if (r === "removed") { said.add(OUT_TOO); out.push(date); }
      if (r === "changed") said.add("Spending is changed too.");
      if (r === "kept") said.add(unpaid ? STAYS : "Spending stays as it is, because you changed the entry there.");
      marks[date] = unpaid ? null : amount ?? was;
    } catch (e) {
      said.add(`It stays as it is in Spending. ${whyNot(e)}`);
      if (unpaid) marks[date] = null;
    }
  }
  await mark(ctx, b.id, marks);
  return { ...(said.size ? { says: [...said].join(" ") } : {}), out };
}

/** After a change that took payments out of Spending was itself taken back: those that are paid again go back in. */
export async function putBack(ctx: WorkerCtx, b: Bill, cash: Cash, dates: readonly string[], today: string): Promise<string | undefined> {
  const paid = dates.filter((d) => isDay(d) && paymentOn(b, d) && isPaid(b, d, today));
  if (!paid.length) return undefined;
  try { return (await putThere(ctx, b, cash, paid, today)).fresh.length ? "It is in Spending again too." : undefined; } catch (e) { return `It is not in Spending again. ${(e as Error).message}`; }
}

/** What is still to be written for the bills with the switch on, oldest first: since it was turned on, up to today. */
export async function dueFor(ctx: WorkerCtx, bills: readonly Bill[], today: string): Promise<{ bill: Bill; payment: Payment }[]> {
  const on = bills.filter((b) => b.spend !== undefined && b.manual === undefined);
  const seen = on.length ? await values(ctx, on.map((b) => SPENT + b.id)) : {};
  return on.flatMap((bill) => {
    const stored = seen[SPENT + bill.id], { done, before } = readSpent(stored), odd = oddOf(stored);
    if (lost(stored)) return [];
    return paymentsIn(bill, bill.spend ?? today, today).filter((p) => done[p.date] === undefined && !Object.hasOwn(odd, p.date) && p.date >= before && p.amount > 0).map((payment) => ({ bill, payment }));
  }).sort((a, b) => (a.payment.date < b.payment.date ? -1 : 1));
}

/** Writes what is due. Without Spending, or with another currency there, it waits. */
export async function writeDue(ctx: WorkerCtx, bills: readonly Bill[], cash: Cash, today: string): Promise<{ written: { bill: Bill; payment: Payment }[]; more: boolean }> {
  const due = await dueFor(ctx, bills, today);
  if (!due.length || !(await stateOf(ctx, cash)).ready) return { written: [], more: false };
  const now = due.slice(0, AT_ONCE), written: typeof now = [];
  for (const d of now) if ((await write(ctx, d.bill, cash, [d.payment])).length) written.push(d);
  return { written, more: due.length > now.length };
}
