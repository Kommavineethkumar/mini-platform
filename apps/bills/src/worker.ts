// The actions of Bills. The one place that writes: the view, the launcher, the widget and the Agent all come through here. The rules
// are in core.ts, the words and sums in outlook.ts.
import { tellRoutines } from "@mini/sdk/routineEvents";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { type DatesInput, type DatesList, datesInRange, datesRefused, mayReadDates, parseDatesInput } from "@mini/sdk/dates";
import { linkedItems, mineKey, whoAsksLinked, type LinkedItem } from "@mini/sdk/linked";
import type { LauncherAnswer, WidgetData } from "@mini/types";
import {
  answerPrice, type Bill, type BillInput, BILLS_MAX, cancelBill, changeBill, choosePrice, findByName, hasPrice, keepBill, nameTaken, newBill, type PaidInput, payBill, paymentsIn, type PriceInput, problem, readBill, resumeBill, readInTime, seenPage, asStored, toPay, toStore, unreadable,
} from "./core";
import { currencyOf, guessCurrency, isCurrency } from "@mini/types/currencies";
import { addDays, compareDays, dateText, daysBetween, isDay, localDay, whenText } from "./days";
import { type FileActions, fileActions } from "./fileActions";
import { paymentsText } from "./forNote";
import { findScreen, upcomingScreen, upcomingWidget } from "./glances";
import { billDates } from "./forSchedule";
import { type Cash, plainMoney, toDecimal } from "@mini/sdk/money";
import { swap, TRIES, values } from "./kv";
import { add, averageText, type BillOut, billOut, type BillPage, billPage, capital, type CurrencyOut, currencyOut, type Decision, type MonthOut, nextText, type Overview, overview, paymentsWord, priceChanges, reminderText, type Say, toComeText, year } from "./outlook";
import { lookAtPages, pageChanged } from "./pageWatch";
import { paymentsBetween, type PaymentsOut, rangeProblem } from "./payments";
import type { Look } from "./pricePage";
import { APP, remind } from "./remind";
import { questionsFor } from "./asking";
import { readCopies, readHere } from "@mini/sdk/teamCopy";
import { type TeamCopy, teamLinks, teamList, type TeamSubs } from "./teamGlance";
import { entryProblem, ROOM, type Value, waiting } from "./teamSubs";
import { follow, putThere, readSpent, SPENT, type SpendingState, stateOf, takeAway, takeOut, writeDue, written } from "./spending";

/** How to take a change back: one of these actions with its input (CONTRACT, "Undo from the bar"). The view's toast runs it too. */
export interface Undo { action: string; input: Record<string, unknown>; title: string }
/** `spending`: what became of the entries in Spending, when there were any to follow the change. */
interface Changed { bill: BillOut; message: string; spending?: string; undo: Undo }
interface Which { id?: string; name?: string }
interface UpcomingPayment { id: string; name: string; date: string; when: string; amount: number; estimated: boolean; waiting: boolean }

export type Actions = FileActions & {
  "bills.upcoming.v1": { input: { days?: number }; output: { today: string; until: string; summary: string; currency: string; total: number; estimated: boolean; payments: UpcomingPayment[]; decisions: Decision[]; count: number; text: string } };
  "bills.list.v1": { input: Record<string, never>; output: Overview & { summary: string } };
  "bills.bill.v1": { input: Which; output: { bill: BillOut } & BillPage };
  "bills.year.v1": { input: Record<string, never>; output: { currency: string; months: MonthOut[] } };
  "bills.payments.v1": { input: { from: string; to: string }; output: PaymentsOut };
  "bills.add.v1": { input: BillInput; output: Changed };
  "bills.update.v1": { input: { id: string } & BillInput & PriceInput; output: Changed };
  "bills.paid.v1": { input: Which & PaidInput; output: Omit<Changed, "undo"> & { dates: string[]; /** Null: it was so already. */ undo: Undo | null } };
  "bills.keep.v1": { input: Which; output: Changed };
  "bills.cancel.v1": { input: Which; output: Changed };
  "bills.price.choose.v1": { input: Which & { key?: string; none?: boolean }; output: Changed };
  "bills.price.use.v1": { input: Which & { amount: number }; output: Changed };
  "bills.price.stays.v1": { input: Which & { amount: number }; output: Changed };
  "bills.price.look.v1": { input: Record<string, never>; output: { there: boolean; looked: number } };
  "bills.price.changed.v1": { input: { event: Record<string, unknown> }; output: { ours: boolean } };
  "bills.resume.v1": { input: Which; output: Changed };
  "bills.delete.v1": { input: Which; output: { id: string; name: string; message: string; spending?: string; undo: Undo } };
  "bills.restore.v1": { input: { id: string; change?: number }; output: { id: string; name: string; message: string; spending?: string } };
  "bills.currency.set.v1": { input: { currency: string }; output: { currency: CurrencyOut; undo: Undo | null } };
  "bills.spending.state.v1": { input: { id?: string }; output: SpendingState };
  "bills.spending.set.v1": { input: Which & { dates?: string[]; there?: boolean }; output: { id: string; dates: string[]; message: string; undo?: Undo } };
  "bills.spending.write.v1": { input: Record<string, never>; output: { written: number; message: string; more: boolean } };
  "bills.dates.list.v1": { input: DatesInput; output: DatesList };
  "bills.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "bills.remind.v1": { input: Record<string, never>; output: { sent: boolean } };
  "bills.launcher.upcoming.v1": { input: Record<string, never>; output: LauncherAnswer };
  "bills.team.v1": { input: Record<string, never>; output: TeamSubs };
  "bills.launcher.find.v1": { input: { query?: string }; output: LauncherAnswer };
  "bills.widget.upcoming.v1": { input: Record<string, never>; output: WidgetData };
};

const BOOK = "book", KEY = "bill:";
/** What a bill was before its last change, so that change can be taken back. */
const WAS = "was:";
const GONE_DAYS = 30;
const DAYS_USUAL = 30;
const DAYS_MAX = 366;
/** One change: its number, and the bill before it. No bill: it was added then. */
interface Earlier { change: number; bill: unknown }
/** `after`: the number the bill has while that change is its last one, and `change` the number it was made with, once a later one was
 *  taken back. `earlier`: the changes before it, the last one first, so that several are taken back one after the other. */
interface Was { v: 1; after: number; change?: number; on: string; bill: unknown; earlier?: Earlier[] }
const WAS_MAX = 8;

const today = () => localDay(Date.now());
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const notThere = () => problem("That bill is not there any more.", "not_found");
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// ---------------------------------------------------------------- storage

/** `lost`: something is kept and cannot be read, so the currency is only a guess. */
interface Book { cash: Cash; decided: boolean; lost: boolean }
/** The worker's `Intl` speaks English only, so without a kept currency its time zone is the best hint it has. */
function firstGuess(): string {
  try { return guessCurrency([], new Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return guessCurrency([], undefined); }
}
function readBook(v: unknown): Book {
  const kept = isObj(v) && isCurrency(v.currency) ? v.currency : undefined, code = kept ?? firstGuess(), own = currencyOf(code).digits;
  const scale = kept && isObj(v) && typeof v.scale === "number" && Number.isInteger(v.scale) && v.scale > own && v.scale <= 3 ? v.scale : own;
  return { cash: { code, scale }, decided: !!kept, lost: !kept && v !== undefined && v !== null };
}
/** A guess is good enough to show amounts, never to write them. */
function sure<B extends Book>(b: B): B { if (b.lost) throw unreadable("The currency of your bills"); return b; }
const writeBook = (cash: Cash) => ({ v: 1, currency: cash.code, scale: cash.scale });

async function readAll(ctx: WorkerCtx): Promise<Book & { bills: Bill[] }> {
  const [kept, stored] = await Promise.all([values(ctx, [BOOK]), ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: KEY, limit: 2000 })]);
  const book = readBook(kept[BOOK]);
  return { ...book, bills: stored.entries.flatMap((e) => readBill(e.value, book.cash) ?? []) };
}
const elsewhere = () => problem("This bill is being changed somewhere else. Try again in a moment.", "conflict");

async function idOf(ctx: WorkerCtx, i: Which | undefined): Promise<string> {
  return typeof i?.id === "string" && i.id ? i.id : findByName((await readAll(ctx)).bills, i?.name).id;
}

/** `make` answers null for a bill that is so already: nothing is written, and what the change before it kept to undo stays. Changes one bill as it is now and keeps what it was. Someone else changing it in the same moment means reading it again. */
async function change(ctx: WorkerCtx, id: string, make: (b: Bill, cash: Cash, day: string) => Bill | null): Promise<{ before: Bill; after: Bill; cash: Cash; undo: (title: string) => Undo }> {
  const key = KEY + id, day = today();
  for (let i = 0; i < TRIES; i++) {
    const seen = await values(ctx, [BOOK, key, WAS + id]), { cash } = sure(readBook(seen[BOOK])), before = readBill(seen[key], cash);
    if (!before) throw notThere();
    const made = make(before, cash, day);
    if (!made) return { before, after: before, cash, undo: undoOf(id, before.rev) };
    const after = { ...made, rev: before.rev + 1 };
    const was: Was = { v: 1, after: after.rev, on: day, bill: asStored(seen[key], before), earlier: changesOf(seen[WAS + id], before.rev).slice(0, WAS_MAX - 1) };
    if (await swap(ctx, seen, [key], { [key]: toStore(seen[key], before, after), [WAS + id]: was })) return { before, after, cash, undo: undoOf(id, after.rev) };
  }
  throw elsewhere();
}
/** Takes in what a page showed, for every bill it is linked to. No change of the person's, so it raises no `rev` and Undo still holds. */
async function noteLook(ctx: WorkerCtx, url: string, look: Look): Promise<{ again: boolean; news: string[] }> {
  const day = today(), mine = (await readAll(ctx)).bills.filter((b) => b.page?.url === url && hasPrice(b, day));
  let again = false;
  const news: string[] = [];
  for (const { id } of mine) {
    const key = KEY + id;
    for (let i = 0; i < TRIES; i++) {
      const seen = await values(ctx, [BOOK, key]), { cash } = readBook(seen[BOOK]), b = readBill(seen[key], cash);
      // Unlinked, or linked to another page, while this one was read.
      if (b?.page?.url !== url || readBook(seen[BOOK]).lost) break;
      const next = seenPage(b, look, cash, day);
      if (!(await swap(ctx, seen, [key], { [key]: toStore(seen[key], b, next) }))) continue;
      if (next.page?.now && !next.page.now.sure) again = true;
      if (next.page?.now?.sure && next.page.now.amount !== (b.page.now?.sure ? b.page.now.amount : undefined)) news.push(id);
      break;
    }
  }
  return { again, news };
}
/** The changes that can still be taken back from a bill whose number is `rev`, the last one first. */
function changesOf(v: unknown, rev: number): Earlier[] {
  if (!isObj(v) || v.after !== rev) return [];
  const before = (Array.isArray(v.earlier) ? v.earlier : []).filter((e): e is Earlier => isObj(e) && typeof e.change === "number");
  return [{ change: typeof v.change === "number" ? v.change : rev, bill: v.bill ?? null }, ...before];
}
const undoOf = (id: string, rev: number) => (title: string): Undo => ({ action: "bills.restore.v1", input: { id, change: rev }, title });

// ---------------------------------------------------------------- words

const sayIn = (cash: Cash): Say => (amount, estimated) => `${estimated ? "about " : ""}${plainMoney(Math.round(amount * 10 ** cash.scale), cash)}`;
/** The list of the team in front, as this device last read it. */
const teamHere = (ctx: WorkerCtx, day: string) => readHere<Value>(ctx, ROOM, entryProblem, day);
/** Beside the person's own bills. A copy that can not be read must not take those away. */
const besides = async (ctx: WorkerCtx, day: string): Promise<TeamCopy | null> => { const c = await teamHere(ctx, day).catch(() => null); return c === "none" ? null : c; };
/** "₹499 every month, next in 3 days, 27 Dec." */
function sentence(b: BillOut, cash: Cash): string {
  const stands = b.waiting ? b.when : b.next ? `next ${b.when}` : b.when;
  return `${sayIn(cash)(b.amount, b.changesEachTime)} ${b.howOften}${stands ? `, ${stands}` : ""}.`;
}
/** What became of a changed bill's entries in Spending, as a field of the answer and the end of its message. */
const followed = async (ctx: WorkerCtx, b: Bill, cash: Cash): Promise<{ spending?: string }> => { const spending = await follow(ctx, b, cash); return spending ? { spending } : {}; };
const said = (message: string, { spending }: { spending?: string }): string => (spending ? `${message} ${spending}` : message);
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
    return { bill: billOut(b, cash, day), ...billPage(b, cash, day, readSpent((await values(ctx, [SPENT + b.id]))[SPENT + b.id]).done) };
  },

  async "bills.year.v1"(_input, ctx) {
    const { bills, cash } = await readAll(ctx);
    return { currency: cash.code, months: year(bills, cash, today()) };
  },

  async "bills.payments.v1"(input, ctx) {
    const wrong = rangeProblem(input?.from, input?.to);
    if (wrong) throw problem(wrong);
    const { bills, cash } = await readAll(ctx);
    return paymentsBetween(bills, cash, today(), input.from, input.to);
  },

  async "bills.add.v1"(input, ctx) {
    const day = today(), { bills, cash, decided } = sure(await readAll(ctx));
    const b = newBill(newId(), input ?? {}, cash, day), had = nameTaken(bills, b.name);
    if (had) throw taken(had, b.name);
    if (bills.length >= BILLS_MAX) throw problem(`Bills holds at most ${BILLS_MAX}. Delete some you no longer need first.`, "conflict");
    const was: Was = { v: 1, after: b.rev, on: day, bill: null };
    await swap(ctx, {}, [], { [KEY + b.id]: b, [WAS + b.id]: was, ...(decided ? {} : { [BOOK]: writeBook(cash) }) });
    const bill = billOut(b, cash, day);
    // For a recipe the person set to run for each new bill: its name and day, never what it costs.
    await tellRoutines(ctx, APP, "bills.bill.added", { billId: b.id, title: b.name, ...(bill.next ? { date: bill.next } : {}) });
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
    const bill = billOut(after, cash, today()), more = await followed(ctx, after, cash);
    return { bill, ...more, message: said(`Saved ${after.name}: ${sentence(bill, cash)}`, more), undo: undo(`Change “${before.name}” back`) };
  },

  async "bills.paid.v1"(input, ctx) {
    const day = today(), { id: _id, name: _name, ...given } = input ?? {};
    let dates: string[] = [], so = false;
    const { before, after, cash, undo } = await change(ctx, await idOf(ctx, input), (b, cash) => {
      const r = payBill(b, given, cash, day), was = r.dates.map((d) => b.log[d]), now = r.dates.map((d) => r.bill.log[d]);
      dates = r.dates; so = JSON.stringify(was) === JSON.stringify(now);
      return so ? null : r.bill;
    });
    const which = dates.length === 1 && dates[0] ? `the payment of ${dateText(dates[0], day)}` : paymentsWord(dates.length);
    const did = given.paid === false ? "Marked as not paid" : after.manual === undefined ? "Kept what it came to" : "Marked as paid";
    // One payment named by its day, as a widget's button names it, is unmarked by its day: a later payment marked since stays marked.
    const one = given.date !== undefined && given.amount === undefined && given.paid !== false && before.log[given.date]?.paid === undefined;
    const title = given.paid === false ? `Mark “${after.name}” as paid again` : `Take back what was marked for “${after.name}”`;
    const back: Undo = one ? { action: "bills.paid.v1", input: { id: after.id, date: given.date, paid: false }, title } : undo(title);
    const more = await followed(ctx, after, cash);
    return { bill: billOut(after, cash, day), dates, ...more, message: said(`${did}: ${after.name}, ${which}.`, more), undo: so ? null : back };
  },

  async "bills.keep.v1"(input, ctx) {
    const { after, cash, undo } = await change(ctx, await idOf(ctx, input), (b, _cash, day) => keepBill(b, day));
    return { bill: billOut(after, cash, today()), message: `You keep ${after.name}. It is asked about again before a later payment.`, undo: undo(`Ask about “${after.name}” again`) };
  },

  async "bills.cancel.v1"(input, ctx) {
    const { after, cash, undo } = await change(ctx, await idOf(ctx, input), (b, _cash, day) => cancelBill(b, day)), bill = billOut(after, cash, today());
    return { bill, message: `Marked ${after.name} as cancelled here. The company was not told. That is ${sayIn(cash)(bill.perYear, bill.changesEachTime)} less a year.`, undo: undo(`Take “${after.name}” up again`) };
  },

  async "bills.price.choose.v1"(input, ctx) {
    const { key, none } = input ?? {};
    if (key !== undefined && typeof key !== "string") throw problem("Say which price by its key.");
    const { after, cash, undo } = await change(ctx, await idOf(ctx, input), (b) => choosePrice(b, { key, none: none === true }));
    const message = none ? `The prices on the page of ${after.name} are not followed.` : key === undefined ? `Bills asks again which price of ${after.name} is yours.` : `Bills tells you when the price of ${after.name} changes on its page.`;
    return { bill: billOut(after, cash, today()), message, undo: undo(`Take back what was chosen for “${after.name}”`) };
  },

  async "bills.price.use.v1"(input, ctx) {
    const { after, cash, undo } = await change(ctx, await idOf(ctx, input), (b, cash, day) => answerPrice(b, input.amount, true, cash, day)), bill = billOut(after, cash, today()), more = await followed(ctx, after, cash);
    return { bill, ...more, message: said(`Saved the new price of ${after.name}: ${sentence(bill, cash)}`, more), undo: undo(`Give “${after.name}” its old price back`) };
  },

  async "bills.price.stays.v1"(input, ctx) {
    const { after, cash, undo } = await change(ctx, await idOf(ctx, input), (b, cash, day) => answerPrice(b, input.amount, false, cash, day)), bill = billOut(after, cash, today());
    return { bill, message: `${after.name} stays at ${sayIn(cash)(bill.amount, bill.changesEachTime)}. Bills tells you when its page changes again.`, undo: undo(`Ask about the new price of “${after.name}” again`) };
  },

  async "bills.price.look.v1"(_input, ctx) {
    const day = today(), { bills } = await readAll(ctx), pages = bills.flatMap((b) => (b.page && !b.page.none && hasPrice(b, day) ? [{ ...b.page, near: !readInTime(b, day) }] : []));
    return lookAtPages(ctx, pages.map((p) => ({ url: p.url, fresh: !p.read && !p.trouble, late: p.trouble?.why === "unread" || p.near })), (url, look) => noteLook(ctx, url, look), async (ids) => {
      // One that was answered while it waited is no news any more.
      const { bills, cash } = await readAll(ctx), news = priceChanges(bills, cash, day).filter((c) => ids.includes(c.id)).length;
      // It may be seen by others, so it names no bill and no amount. Linking the page was asking to be told.
      if (news) await ctx.cap("notify", "toast", { text: `${news === 1 ? "1 bill has a new price" : `${news} bills have a new price`} to look at`, action: "Open", view: { viewId: "main" }, deliver: true }).catch(() => { /* the list says it */ });
    });
  },

  async "bills.price.changed.v1"(input, ctx) { return { ours: await pageChanged(ctx, input?.event) }; },

  async "bills.resume.v1"(input, ctx) {
    const { after, cash, undo } = await change(ctx, await idOf(ctx, input), (b, _cash, day) => resumeBill(b, day)), bill = billOut(after, cash, today());
    return { bill, message: `${after.name} is in use again: ${sentence(bill, cash)}`, undo: undo(`Mark “${after.name}” as cancelled again`) };
  },

  async "bills.delete.v1"(input, ctx) {
    const day = today(), id = await idOf(ctx, input), key = KEY + id;
    // They are what was spent, with or without the bill.
    const left = (await written(ctx, id)).length ? { spending: "What is in Spending stays there." } : {};
    for (let i = 0; i < TRIES; i++) {
      const [seen, old, kept] = await Promise.all([
        values(ctx, [BOOK, key, WAS + id]), ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: WAS, limit: 2000 }), ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix: KEY }),
      ]);
      const b = readBill(seen[key], readBook(seen[BOOK]).cash);
      if (!b) throw notThere();
      const was: Was = { v: 1, after: b.rev + 1, on: day, bill: asStored(seen[key], b), earlier: changesOf(seen[WAS + id], b.rev).slice(0, WAS_MAX - 1) };
      // What was deleted long ago can go for good now. One that does not say when cannot be read, and stays.
      const stale = old.entries.filter((e) => e.key !== WAS + id && !kept.keys.includes(KEY + e.key.slice(WAS.length)) && isObj(e.value) && isDay(e.value.on) && daysBetween(e.value.on, day) > GONE_DAYS).map((e) => e.key);
      if (await swap(ctx, seen, [key], { [WAS + id]: was }, [key, ...stale.slice(0, 100).flatMap((k) => [k, SPENT + k.slice(WAS.length)])])) return { id, name: b.name, ...left, message: said(`Deleted ${b.name}.`, left), undo: undoOf(id, was.after)(`Bring back “${b.name}”`) };
    }
    throw elsewhere();
  },

  async "bills.restore.v1"(input, ctx) {
    const id = input?.id;
    if (typeof id !== "string" || !id) throw problem("Say which bill, by its id.");
    const key = KEY + id, seen = await values(ctx, [BOOK, key, WAS + id]), { cash } = sure(readBook(seen[BOOK])), was = seen[WAS + id], now = readBill(seen[key], cash);
    const none = () => problem("There is no change left to take back for this bill.", "not_found");
    if (!isObj(was) || typeof was.after !== "number") throw none();
    const [last, ...rest] = changesOf(was, was.after) as [Earlier, ...Earlier[]], next = rest[0];
    // Without its number, only a change just made is meant, never the one before a change that was taken back.
    if (input.change === undefined ? last.change !== was.after : input.change > last.change) throw none();
    if ((input.change !== undefined && input.change !== last.change) || (now && now.rev !== was.after)) throw problem("This bill was changed again since. Open it to put it right.", "conflict");
    const before = readBill(last.bill, cash), rev = was.after + 1;
    const left: Was | undefined = next && { v: 1, after: rev, change: next.change, on: String(was.on), bill: next.bill, earlier: rest.slice(1) };
    const there = before ? [] : await written(ctx, id);
    const done = before ? await swap(ctx, seen, [key, WAS + id], { [key]: { ...(asStored(last.bill, before) as object), rev }, ...(left ? { [WAS + id]: left } : {}) }, left ? [] : [WAS + id]) : await swap(ctx, seen, [key, WAS + id], {}, [key, WAS + id, SPENT + id]);
    if (!done) throw elsewhere();
    const name = before?.name ?? now?.name ?? "The bill", gone = await takeAway(ctx, id, there), more = before ? await followed(ctx, before, cash) : gone ? { spending: gone } : {};
    return { id, name, ...more, message: said(before ? `${name} is as it was before.` : `${name} is removed again.`, more) };
  },

  async "bills.currency.set.v1"(input, ctx) {
    const code = typeof input?.currency === "string" ? input.currency.trim().toUpperCase() : "";
    if (!isCurrency(code)) throw problem("currency must be a three-letter code in use today, like INR, EUR or USD.");
    for (let i = 0; i < TRIES; i++) {
      const seen = await values(ctx, [BOOK]), { cash, decided } = sure(readBook(seen[BOOK])), own = currencyOf(code).digits;
      // Amounts keep the decimals they have, so nothing is rounded on the way to another currency and back.
      const next = { code, scale: decided ? Math.max(own, cash.scale) : own };
      if (await swap(ctx, seen, [BOOK], { [BOOK]: writeBook(next) })) return { currency: currencyOut(next, true), undo: cash.code === code ? null : { action: "bills.currency.set.v1", input: { currency: cash.code }, title: `Back to ${currencyOf(cash.code).name}` } };
    }
    throw elsewhere();
  },

  ...fileActions({ readAll, toChange: async (ctx) => sure(await readAll(ctx)), values, swap, writeBook, newId, book: BOOK, bill: KEY }),
  async "bills.spending.state.v1"(input, ctx) {
    return stateOf(ctx, readBook((await values(ctx, [BOOK]))[BOOK]).cash, typeof input?.id === "string" && input.id ? input.id : undefined);
  },

  async "bills.spending.set.v1"(input, ctx) {
    const { bills, cash } = await readAll(ctx), day = today(), b = input?.id ? bills.find((x) => x.id === input.id) : findByName(bills, input?.name);
    if (!b) throw notThere();
    const { id, name } = b, there = input.there !== false, back = (dates: string[], title: string): { undo?: Undo } => (dates.length ? { undo: { action: "bills.spending.set.v1", input: { id, dates, there: !there }, title } } : {});
    if (!there) {
      const dates = input.dates ?? (await stateOf(ctx, cash, id)).dates.slice(-1);
      if (!dates.length) throw problem(`Nothing of “${name}” is in Spending.`, "not_found");
      const stay = await takeOut(ctx, id, dates), out = dates.filter((d) => !stay.includes(d));
      return { id, dates: out, message: stay.length ? `${name} stays in Spending, because you changed it there.` : `${name} is taken out of Spending.`, ...back(out, `Add “${name}” to Spending again`) };
    }
    const { dates, fresh } = await putThere(ctx, b, cash, input.dates, day);
    return { id, dates, message: fresh.length ? `Added to Spending: ${name}, ${fresh.length === 1 ? `the payment of ${dateText(fresh[0] ?? day, day)}` : paymentsWord(fresh.length)}.` : `${name} is in Spending already.`, ...back(fresh, `Take “${name}” out of Spending`) };
  },

  async "bills.spending.write.v1"(_input, ctx) {
    const { bills, cash } = await readAll(ctx), { written, more } = await writeDue(ctx, bills, cash, today()), only = written.length === 1 ? written[0] : undefined;
    const message = only ? `Written into Spending: ${only.bill.name}, ${sayIn(cash)(toDecimal(only.payment.amount, cash), only.payment.estimated)}` : written.length ? `${paymentsWord(written.length)} written into Spending` : "";
    return { written: written.length, message, more };
  },

  async "bills.dates.list.v1"(input, ctx) {
    if (!mayReadDates(ctx.actor, ctx.task)) throw datesRefused();
    const range = parseDatesInput(input), day = today();
    return { icon: "refresh", dates: datesInRange(billDates((await readAll(ctx)).bills, range, day), range) };
  },

  // By name and day, never an amount: the list it is shown in may be on a shared screen.
  async "bills.linked.items.v1"(input, ctx) {
    whoAsksLinked(ctx.actor, ctx.task);
    const day = today(), [{ bills, cash, decided }, team] = await Promise.all([readAll(ctx), besides(ctx, day)]);
    const own = overview(bills, cash, decided, day).bills.map((b) => ({ key: mineKey(b.id), title: b.name, kind: "Bill", detail: b.group === "over" ? capital(b.when) : nextText(b) }));
    return linkedItems(input, [...own, ...(team ? teamLinks(team, day) : [])]);
  },

  async "bills.remind.v1"(_input, ctx) {
    const sent = await remind(ctx, async (day) => {
      // What the team's list says must not keep the person from hearing about their own bills.
      const [{ bills, cash, decided }, teams] = await Promise.all([readAll(ctx), readCopies<Value>(ctx, ROOM, entryProblem, day).catch(() => [])]);
      return reminderText(overview(bills, cash, decided, day), teams.flatMap((t) => waiting(t.entries, t.me, day)), teams.reduce((n, t) => n + questionsFor(t.entries, { id: t.me, looks: t.looks === true }, day), 0));
    });
    // The payments that go into Spending by themselves go now too. What fails here is tried again when Bills is opened.
    const { bills, cash } = await readAll(ctx);
    await writeDue(ctx, bills, cash, today()).catch(() => {});
    return sent;
  },

  async "bills.launcher.upcoming.v1"(_input, ctx) {
    const day = today(), [{ bills, cash, decided }, team] = await Promise.all([readAll(ctx), besides(ctx, day)]);
    return upcomingScreen(overview(bills, cash, decided, day), sayIn(cash), team);
  },

  async "bills.team.v1"(_input, ctx) {
    const day = today();
    return teamList(await teamHere(ctx, day), day);
  },

  // Every bill: Mini picks the ones that have the words.
  async "bills.launcher.find.v1"(_input, ctx) {
    const { bills, cash, decided } = await readAll(ctx);
    return findScreen(overview(bills, cash, decided, today()), sayIn(cash));
  },

  async "bills.widget.upcoming.v1"(_input, ctx) {
    const day = today(), [{ bills, cash, decided }, team] = await Promise.all([readAll(ctx), besides(ctx, day)]);
    return upcomingWidget(overview(bills, cash, decided, day), sayIn(cash), team);
  },
});
