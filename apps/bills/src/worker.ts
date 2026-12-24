// The actions of Bills. The one place that writes: the view, the launcher, the widget and the Agent all come through here. The rules
// are in core.ts, the words and sums in outlook.ts.
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import type { LauncherAnswer, WidgetData } from "@mini/types";
import {
  type Bill, type BillInput, BILLS_MAX, cancelBill, changeBill, findByName, keepBill, nameTaken, newBill, type PaidInput, payBill, paymentsIn, type PriceInput, problem, readBill, resumeBill, toPay,
} from "./core";
import { currencyOf, guessCurrency, isCurrency } from "./currencies";
import { addDays, compareDays, dateText, daysBetween, isDay, localDay, whenText } from "./days";
import { paymentsText } from "./forNote";
import { upcomingScreen, upcomingWidget } from "./glances";
import { type Cash, plainMoney, toDecimal } from "./money";
import { add, averageText, type BillOut, billOut, type BillPage, billPage, type CurrencyOut, currencyOut, type Decision, type MonthOut, type Overview, overview, paymentsWord, type Say, toComeText, year } from "./outlook";

/** How to take a change back: one of these actions with its input (CONTRACT, "Undo from the bar"). The view's toast runs it too. */
export interface Undo { action: string; input: Record<string, unknown>; title: string }
interface Changed { bill: BillOut; message: string; undo: Undo }
interface Which { id?: string; name?: string }
interface UpcomingPayment { id: string; name: string; date: string; when: string; amount: number; estimated: boolean; waiting: boolean }

export type Actions = {
  "bills.upcoming.v1": { input: { days?: number }; output: { today: string; until: string; summary: string; currency: string; total: number; estimated: boolean; payments: UpcomingPayment[]; decisions: Decision[]; count: number; text: string } };
  "bills.list.v1": { input: Record<string, never>; output: Overview & { summary: string } };
  "bills.bill.v1": { input: Which; output: { bill: BillOut } & BillPage };
  "bills.year.v1": { input: Record<string, never>; output: { currency: string; months: MonthOut[] } };
  "bills.add.v1": { input: BillInput; output: Changed };
  "bills.update.v1": { input: { id: string } & BillInput & PriceInput; output: Changed };
  "bills.paid.v1": { input: Which & PaidInput; output: Changed & { dates: string[] } };
  "bills.keep.v1": { input: Which; output: Changed };
  "bills.cancel.v1": { input: Which; output: Changed };
  "bills.resume.v1": { input: Which; output: Changed };
  "bills.delete.v1": { input: Which; output: { id: string; name: string; message: string; undo: Undo } };
  "bills.restore.v1": { input: { id: string; change?: number }; output: { id: string; name: string; message: string } };
  "bills.currency.set.v1": { input: { currency: string }; output: { currency: CurrencyOut } };
  "bills.launcher.upcoming.v1": { input: Record<string, never>; output: LauncherAnswer };
  "bills.widget.upcoming.v1": { input: Record<string, never>; output: WidgetData };
};

const BOOK = "book", KEY = "bill:";
/** What a bill was before its last change, so that change can be taken back. */
const WAS = "was:";
const GONE_DAYS = 30;
const DAYS_USUAL = 30;
const DAYS_MAX = 366;
const TRIES = 5;
/** `after` is the number of the change; no bill: it was added then. */
interface Was { v: 1; after: number; on: string; bill: unknown }

const today = () => localDay(Date.now());
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const notThere = () => problem("That bill is not there any more.", "not_found");
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// ---------------------------------------------------------------- storage

interface Book { cash: Cash; decided: boolean }
/** The worker's `Intl` speaks English only, so without a kept currency its time zone is the best hint it has. */
function firstGuess(): string {
  try { return guessCurrency([], new Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return guessCurrency([], undefined); }
}
function readBook(v: unknown): Book {
  const kept = isObj(v) && isCurrency(v.currency) ? v.currency : undefined, code = kept ?? firstGuess(), own = currencyOf(code).digits;
  const scale = kept && isObj(v) && typeof v.scale === "number" && Number.isInteger(v.scale) && v.scale > own && v.scale <= 3 ? v.scale : own;
  return { cash: { code, scale }, decided: !!kept };
}
const writeBook = (cash: Cash) => ({ v: 1, currency: cash.code, scale: cash.scale });

async function values(ctx: WorkerCtx, keys: string[]): Promise<Record<string, unknown>> {
  return (await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys })).values ?? {};
}
async function readAll(ctx: WorkerCtx): Promise<Book & { bills: Bill[] }> {
  const [kept, stored] = await Promise.all([values(ctx, [BOOK]), ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: KEY, limit: 2000 })]);
  const book = readBook(kept[BOOK]);
  return { ...book, bills: stored.entries.flatMap((e) => readBill(e.value, book.cash) ?? []) };
}
const asFound = (seen: Record<string, unknown>, key: string) => (Object.hasOwn(seen, key) ? { present: true, value: seen[key] } : { present: false });
/** Writes only if what was read is still there, all of it or nothing. */
async function swap(ctx: WorkerCtx, seen: Record<string, unknown>, checks: string[], entries: Record<string, unknown>, deleteKeys: string[] = []): Promise<boolean> {
  return (await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks: Object.fromEntries(checks.map((k) => [k, asFound(seen, k)])), entries, deleteKeys })).swapped;
}
const elsewhere = () => problem("This bill is being changed somewhere else. Try again in a moment.", "conflict");

async function idOf(ctx: WorkerCtx, i: Which | undefined): Promise<string> {
  return typeof i?.id === "string" && i.id ? i.id : findByName((await readAll(ctx)).bills, i?.name).id;
}

/** Changes one bill as it is now and keeps what it was. Someone else changing it in the same moment means reading it again. */
async function change(ctx: WorkerCtx, id: string, make: (b: Bill, cash: Cash, day: string) => Bill): Promise<{ before: Bill; after: Bill; cash: Cash; undo: (title: string) => Undo }> {
  const key = KEY + id, day = today();
  for (let i = 0; i < TRIES; i++) {
    const seen = await values(ctx, [BOOK, key]), { cash } = readBook(seen[BOOK]), before = readBill(seen[key], cash);
    if (!before) throw notThere();
    const after = { ...make(before, cash, day), rev: before.rev + 1 };
    const was: Was = { v: 1, after: after.rev, on: day, bill: before };
    if (await swap(ctx, seen, [key], { [key]: after, [WAS + id]: was })) return { before, after, cash, undo: undoOf(id, after.rev) };
  }
  throw elsewhere();
}
const undoOf = (id: string, rev: number) => (title: string): Undo => ({ action: "bills.restore.v1", input: { id, change: rev }, title });

// ---------------------------------------------------------------- words

const sayIn = (cash: Cash): Say => (amount, estimated) => `${estimated ? "about " : ""}${plainMoney(Math.round(amount * 10 ** cash.scale), cash)}`;
/** "₹499 every month, next in 3 days, 27 Dec." */
function sentence(b: BillOut, cash: Cash): string {
  const stands = b.waiting ? b.when : b.next ? `next ${b.when}` : b.when;
  return `${sayIn(cash)(b.amount, b.changesEachTime)} ${b.howOften}${stands ? `, ${stands}` : ""}.`;
}
const taken = (b: Bill, name: string): Error => problem(`You already have a bill called “${b.name}”. Give this one another name, like “${name}, Sam”.`, "conflict");

export default defineWorker<Actions>({
  async "bills.upcoming.v1"(input, ctx) {
    const day = today(), days = input?.days ?? DAYS_USUAL;
    if (!Number.isInteger(days) || days < 1 || days > DAYS_MAX) throw problem(`“days” is a whole number from 1 to ${DAYS_MAX}.`);
    const { bills, cash, decided } = await readAll(ctx), all = overview(bills, cash, decided, day), until = addDays(day, days);
    const payments = bills.flatMap((b) => {
      const waiting = toPay(b, day), dates = new Set(waiting.map((p) => p.date));
      return [...waiting, ...paymentsIn(b, day, until).filter((p) => !dates.has(p.date) && !b.log[p.date]?.paid)]
        .map((p) => ({ id: b.id, name: b.name, date: p.date, when: p.date < day ? `was due ${dateText(p.date, day)}` : whenText(p.date, day), amount: toDecimal(p.amount, cash), estimated: p.estimated, waiting: dates.has(p.date) }));
    }).sort((a, b) => compareDays(a.date, b.date) || a.name.localeCompare(b.name));
    const total = add(payments.map((p) => p.amount), cash), { decisions } = all;
    return { today: day, until, summary: `${toComeText(all, sayIn(cash))}.`, currency: cash.code, total, estimated: payments.some((p) => p.estimated), payments, decisions, count: payments.length + decisions.length, text: paymentsText(payments, total, decisions, sayIn(cash)) };
  },

  async "bills.list.v1"(_input, ctx) {
    const { bills, cash, decided } = await readAll(ctx), all = overview(bills, cash, decided, today()), say = sayIn(cash);
    return { summary: `${toComeText(all, say)}. ${averageText(all, say)}.`, ...all };
  },

  async "bills.bill.v1"(input, ctx) {
    const { bills, cash } = await readAll(ctx), day = today(), b = input?.id ? bills.find((x) => x.id === input.id) : findByName(bills, input?.name);
    if (!b) throw notThere();
    return { bill: billOut(b, cash, day), ...billPage(b, cash, day) };
  },

  async "bills.year.v1"(_input, ctx) {
    const { bills, cash } = await readAll(ctx);
    return { currency: cash.code, months: year(bills, cash, today()) };
  },

  async "bills.add.v1"(input, ctx) {
    const day = today(), { bills, cash, decided } = await readAll(ctx);
    const b = newBill(newId(), input ?? {}, cash, day), had = nameTaken(bills, b.name);
    if (had) throw taken(had, b.name);
    if (bills.length >= BILLS_MAX) throw problem(`Bills holds at most ${BILLS_MAX}. Delete some you no longer need first.`, "conflict");
    const was: Was = { v: 1, after: b.rev, on: day, bill: null };
    await swap(ctx, {}, [], { [KEY + b.id]: b, [WAS + b.id]: was, ...(decided ? {} : { [BOOK]: writeBook(cash) }) });
    const bill = billOut(b, cash, day);
    return { bill, message: `Added ${b.name}: ${sentence(bill, cash)}`, undo: undoOf(b.id, b.rev)(`Remove “${b.name}” again`) };
  },

  async "bills.update.v1"(input, ctx) {
    const { id, ...fields } = input ?? {};
    if (typeof id !== "string") throw problem("Say which bill to change, by its id.");
    const { bills } = fields.name === undefined ? { bills: [] } : await readAll(ctx);
    const { before, after, cash, undo } = await change(ctx, id, (b, cash, day) => {
      const next = changeBill(b, fields, cash, day), had = nameTaken(bills, next.name, id);
      if (had) throw taken(had, next.name);
      return next;
    });
    const bill = billOut(after, cash, today());
    return { bill, message: `Saved ${after.name}: ${sentence(bill, cash)}`, undo: undo(`Change “${before.name}” back`) };
  },

  async "bills.paid.v1"(input, ctx) {
    const day = today(), { id: _id, name: _name, ...given } = input ?? {};
    let dates: string[] = [];
    const { after, cash, undo } = await change(ctx, await idOf(ctx, input), (b, cash) => { const r = payBill(b, given, cash, day); dates = r.dates; return r.bill; });
    const which = dates.length === 1 && dates[0] ? `the payment of ${dateText(dates[0], day)}` : paymentsWord(dates.length);
    const did = given.paid === false ? "Marked as not paid" : after.manual === undefined ? "Kept what it came to" : "Marked as paid";
    return { bill: billOut(after, cash, day), dates, message: `${did}: ${after.name}, ${which}.`, undo: undo(given.paid === false ? `Mark “${after.name}” as paid again` : `Take back what was marked for “${after.name}”`) };
  },

  async "bills.keep.v1"(input, ctx) {
    const { after, cash, undo } = await change(ctx, await idOf(ctx, input), (b, _cash, day) => keepBill(b, day));
    return { bill: billOut(after, cash, today()), message: `You keep ${after.name}. It is asked about again before a later payment.`, undo: undo(`Ask about “${after.name}” again`) };
  },

  async "bills.cancel.v1"(input, ctx) {
    const { after, cash, undo } = await change(ctx, await idOf(ctx, input), (b, _cash, day) => cancelBill(b, day)), bill = billOut(after, cash, today());
    return { bill, message: `Marked ${after.name} as cancelled here. The company was not told. That is ${sayIn(cash)(bill.perYear, bill.changesEachTime)} less a year.`, undo: undo(`Take “${after.name}” up again`) };
  },

  async "bills.resume.v1"(input, ctx) {
    const { after, cash, undo } = await change(ctx, await idOf(ctx, input), (b, _cash, day) => resumeBill(b, day)), bill = billOut(after, cash, today());
    return { bill, message: `${after.name} is in use again: ${sentence(bill, cash)}`, undo: undo(`Mark “${after.name}” as cancelled again`) };
  },

  async "bills.delete.v1"(input, ctx) {
    const day = today(), id = await idOf(ctx, input), key = KEY + id;
    for (let i = 0; i < TRIES; i++) {
      const [seen, old, kept] = await Promise.all([
        values(ctx, [BOOK, key]), ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: WAS, limit: 2000 }), ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix: KEY }),
      ]);
      const b = readBill(seen[key], readBook(seen[BOOK]).cash);
      if (!b) throw notThere();
      const was: Was = { v: 1, after: b.rev + 1, on: day, bill: b };
      // What was deleted long ago can go for good now.
      const stale = old.entries.filter((e) => e.key !== WAS + id && !kept.keys.includes(KEY + e.key.slice(WAS.length)) && !(isObj(e.value) && isDay(e.value.on) && daysBetween(e.value.on, day) <= GONE_DAYS)).map((e) => e.key);
      if (await swap(ctx, seen, [key], { [WAS + id]: was }, [key, ...stale.slice(0, 100)])) return { id, name: b.name, message: `Deleted ${b.name}.`, undo: undoOf(id, was.after)(`Bring back “${b.name}”`) };
    }
    throw elsewhere();
  },

  async "bills.restore.v1"(input, ctx) {
    const id = input?.id;
    if (typeof id !== "string" || !id) throw problem("Say which bill, by its id.");
    const key = KEY + id, seen = await values(ctx, [BOOK, key, WAS + id]), { cash } = readBook(seen[BOOK]), was = seen[WAS + id], now = readBill(seen[key], cash);
    if (!isObj(was) || typeof was.after !== "number") throw problem("There is no change left to take back for this bill.", "not_found");
    if ((input.change !== undefined && input.change !== was.after) || (now && now.rev !== was.after)) throw problem("This bill was changed again since. Open it to put it right.", "conflict");
    const before = readBill(was.bill, cash);
    const done = before ? await swap(ctx, seen, [key, WAS + id], { [key]: { ...before, rev: was.after + 1 } }, [WAS + id]) : await swap(ctx, seen, [key, WAS + id], {}, [key, WAS + id]);
    if (!done) throw elsewhere();
    const name = before?.name ?? now?.name ?? "The bill";
    return { id, name, message: before ? `${name} is as it was before.` : `${name} is removed again.` };
  },

  async "bills.currency.set.v1"(input, ctx) {
    const code = typeof input?.currency === "string" ? input.currency.trim().toUpperCase() : "";
    if (!isCurrency(code)) throw problem("currency must be a three-letter code in use today, like INR, EUR or USD.");
    for (let i = 0; i < TRIES; i++) {
      const seen = await values(ctx, [BOOK]), { cash, decided } = readBook(seen[BOOK]), own = currencyOf(code).digits;
      // Amounts keep the decimals they have, so nothing is rounded on the way to another currency and back.
      const next = { code, scale: decided ? Math.max(own, cash.scale) : own };
      if (await swap(ctx, seen, [BOOK], { [BOOK]: writeBook(next) })) return { currency: currencyOut(next, true) };
    }
    throw elsewhere();
  },

  async "bills.launcher.upcoming.v1"(_input, ctx) {
    const { bills, cash, decided } = await readAll(ctx);
    return upcomingScreen(overview(bills, cash, decided, today()), sayIn(cash));
  },

  async "bills.widget.upcoming.v1"(_input, ctx) {
    const { bills, cash, decided } = await readAll(ctx);
    return upcomingWidget(overview(bills, cash, decided, today()), sayIn(cash));
  },
});
