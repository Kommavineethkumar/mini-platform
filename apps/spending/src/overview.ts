// The answer to "what is left this month" and "who owes what": asks Bills and Shared costs, joins them with what is written down
// here (together.ts), one currency at a time, and says the sum with its parts. Reads only. An app that is not there is said, never
// counted as nothing to pay.
import type { WorkerCtx } from "@mini/sdk/worker";
import { bookIn, type Entry } from "./book";
import { currencyOf } from "@mini/types/currencies";
import { addDays, addMonths, dayOf, daysInMonth, monthName, monthOf } from "./days";
import { entriesWord } from "./importPlan";
import { type IncomeSum, moreWords, readIncome, sumOf } from "./income";
import { type Cash, plainMoney, toDecimal } from "./money";
import { eachMonth, read } from "./store";
import { AROUND, BILLS_APP, type BillPayment, type Item, join, type Joined, type Once, SHARED_APP, type SharedLine } from "./together";

export interface PartOut { total: number; items: { what: string; amount: number; estimated?: boolean }[]; more: number }
export interface MoneyOut {
  currency: string;
  /** What Spending has for the month, before anything is matched. */
  inSpending: number; entries: number;
  paidBills: PartOut; sharedParts: PartOut;
  /** What stood in two places. `amount` was taken off so that it counts once; 0 when it was not added a second time. */
  countedOnce: { total: number; items: { text: string; amount: number }[]; more: number };
  spent: number; billsToCome: PartOut;
  /** Two that may be the same: the person knows. They are counted as two. */
  maybeSame: { text: string; amount: number }[];
}
export interface OverviewOut extends MoneyOut {
  month: string; limit: number | null; left: number | null;
  /** The same for amounts in other currencies. They are in none of the sums above. */
  otherCurrencies: MoneyOut[];
  owed: { lines: string[]; balances: { currency: string; youOwe: number; owedToYou: number }[] };
  notIncluded: string[];
  /** What came in this month, only where some is written down. It changes none of the sums above. */
  moneyIn?: IncomeSum;
  text: string;
}

const ITEMS = 12, NAMED = 3, UNSURE = 5;

// ---------------------------------------------------------------- the other apps

interface FromBills { currency: string; payments: (Omit<BillPayment, "amount"> & { amount: number })[] }
interface FromShared { lines: (SharedLine & { currency: string })[]; leftOut: { group: string; why: string }[] }
interface Owed { groups: { name: string; payments: { text: string }[] }[] }
interface Groups { groups: { currency: string; myBalance: number; payments: number }[] }

/** What an app answers, or null with a word about why it is not in the sums. */
async function ask<T>(ctx: WorkerCtx, name: string, action: string, input: Record<string, unknown>, left: string[]): Promise<T | null> {
  try { return await ctx.invoke<T>(action, input); } catch (e) {
    const { code, message } = (e ?? {}) as { code?: string; message?: string };
    const why = code === "not_found" ? "it is not installed here, turned off, or needs an update" : code === "capability_not_granted" || code === "capability_not_declared" || code === "forbidden" ? "Spending may not read it. Allow that under Spending in the Library" : (message ?? "it did not answer").replace(/\.$/, "");
    left.push(`${name}: ${why}.`);
    return null;
  }
}

// ---------------------------------------------------------------- words

type Say = (minor: number) => string;
const joined = (words: readonly string[]): string => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);
const sum = (items: readonly Item[]): number => items.reduce((n, i) => n + i.amount, 0);
/** " (Rent ₹25,000, Music ₹119 and 4 more)" */
function named(items: readonly Item[], say: Say): string {
  const top = [...items].sort((a, b) => b.amount - a.amount), more = top.length - NAMED;
  return items.length ? ` (${joined([...top.slice(0, NAMED).map((i) => `${i.what} ${i.estimated ? "about " : ""}${say(i.amount)}`), ...(more > 0 ? [`${more} more`] : [])])})` : "";
}
const quoted = (s: string): string => (s ? `“${s}”` : "an entry without words");
function onceWords(o: Once, say: Say): string {
  if (o.why === "settled") return `${o.what}: ${quoted(o.also)} in Spending only settles up, and your part of those costs is counted already`;
  if (o.why === "bill") return `${o.what}: the same payment as ${quoted(o.also)}`;
  if (o.why === "twice") return `${o.what}: ${quoted(o.also)} in Spending is the whole cost, and your part is there as well`;
  return o.amount ? `${o.what}: ${quoted(o.also)} in Spending is the whole cost, and ${say(o.amount)} of it is the others' part` : `${o.what}: ${quoted(o.also)} in Spending is your part`;
}

function moneyOut(j: Joined, cash: Cash, say: Say): MoneyOut {
  const dec = (n: number): number => toDecimal(n, cash);
  const part = (items: readonly Item[]): PartOut => ({ total: dec(sum(items)), items: [...items].sort((a, b) => b.amount - a.amount).slice(0, ITEMS).map((i) => ({ ...i, amount: dec(i.amount) })), more: Math.max(0, items.length - ITEMS) });
  return {
    currency: cash.code, inSpending: dec(j.written), entries: j.count, paidBills: part(j.bills), sharedParts: part(j.parts),
    countedOnce: { total: dec(j.once.reduce((n, o) => n + o.amount, 0)), items: j.once.slice(0, ITEMS).map((o) => ({ text: onceWords(o, say), amount: dec(o.amount) })), more: Math.max(0, j.once.length - ITEMS) },
    spent: dec(j.spent), billsToCome: part(j.toCome),
    maybeSame: j.maybe.slice(0, UNSURE).map((m) => ({ text: `${m.what} in ${m.where} and ${quoted(m.entry)} in Spending`, amount: dec(m.amount) })),
  };
}

/** The sum with its parts, a line each. Every line that is not nothing, so the lines add up. */
function sums(j: Joined, say: Say): string[] {
  const off = j.once.reduce((n, o) => n + o.amount, 0);
  const more = [
    j.bills.length && `Paid bills that are not in Spending: ${say(sum(j.bills))}${named(j.bills, say)}`,
    j.parts.length && `Your part of shared costs that are not in Spending: ${say(sum(j.parts))}${named(j.parts, say)}`,
    off && `Taken off, so it counts once: ${say(off)}`,
  ].filter(Boolean) as string[];
  return [`${j.count || !more.length ? `In Spending: ${say(j.written)}, in ${entriesWord(j.count)}` : ""}`, ...more, ...(more.length ? [`Spent in all: ${say(j.spent)}`] : [])].filter(Boolean);
}

const isEmpty = (j: Joined): boolean => !(j.count || j.bills.length || j.parts.length || j.toCome.length || j.once.length);

// ---------------------------------------------------------------- the answer

export async function overview(ctx: WorkerCtx, asked: string | undefined): Promise<OverviewOut> {
  const today = dayOf(new Date()), month = asked ?? monthOf(today), notIncluded: string[] = [];
  const around = [addMonths(month, -1), month, addMonths(month, 1)], from = addDays(`${month}-01`, -AROUND), to = addDays(`${month}-${daysInMonth(month)}`, AROUND);
  const { book, months } = await read(ctx, around), entries: Entry[] = [...months.values()].flat();
  // An entry an app wrote can have been moved to any day since. Its key still says which payment it is.
  await eachMonth(ctx, (m, list) => { if (!around.includes(m)) entries.push(...list.filter((e) => e.by?.app === BILLS_APP || e.by?.app === SHARED_APP)); });
  const [bills, shared, owing, groups] = await Promise.all([
    ask<FromBills>(ctx, "Bills", "bills.payments.v1", { from, to }, notIncluded),
    ask<FromShared>(ctx, "Shared costs", "sharedcosts.mine.v1", { from, to }, notIncluded),
    ask<Owed>(ctx, "Shared costs", "sharedcosts.owed.v1", {}, []), ask<Groups>(ctx, "Shared costs", "sharedcosts.groups.list.v1", {}, []),
  ]);
  for (const g of shared?.leftOut ?? []) notIncluded.push(`${g.group} in Shared costs: ${g.why}`);

  // Spending that was never used has no currency of its own yet: only a guess. The one the money is in comes first then.
  const home: Cash = book.decided ? book.cash : { code: bills?.payments.length ? bills.currency : shared?.lines[0]?.currency ?? book.cash.code, scale: 3 };
  const cashOf = (code: string): Cash => (code === home.code ? home : { code, scale: 3 });
  const codes = [...new Set([home.code, ...(bills?.payments.length ? [bills.currency] : []), ...(shared?.lines ?? []).map((l) => l.currency)])];
  // Two currencies can share a sign ($5 and $5): then the other one is written by its code.
  const sayIn = (cash: Cash): Say => (minor) => (cash.code !== home.code && currencyOf(cash.code).symbol === currencyOf(home.code).symbol ? plainMoney(minor, cash).replace(currencyOf(cash.code).symbol, `${cash.code} `).replace("  ", " ") : plainMoney(minor, cash));
  const all = codes.map((code) => {
    const cash = cashOf(code), minor = (n: number): number => Math.round(n * 10 ** cash.scale);
    const j = join({
      month, today, entries: code === home.code ? entries : [],
      bills: bills?.currency === code ? bills.payments.map((p) => ({ ...p, amount: minor(p.amount) })) : [],
      shared: (shared?.lines ?? []).filter((l) => l.currency === code).map((l) => ({ ...l, paid: minor(l.paid), part: minor(l.part) })),
    });
    return { j, cash, say: sayIn(cash) };
  });
  const [main, ...others] = all as [(typeof all)[number], ...typeof all], { j, say } = main, rest = others.filter((o) => !isEmpty(o.j));
  const limit = book.decided ? bookIn(book, month).limit : null, left = limit === null ? null : limit - j.spent - j.coming;

  const balances = new Map<string, { youOwe: number; owedToYou: number }>();
  for (const g of groups?.groups ?? []) if (g.payments && g.myBalance) {
    const was = balances.get(g.currency) ?? { youOwe: 0, owedToYou: 0 }, n = Math.round(g.myBalance * 1000);
    balances.set(g.currency, { youOwe: was.youOwe + Math.max(0, -n), owedToYou: was.owedToYou + Math.max(0, n) });
  }
  const lines = (owing?.groups ?? []).flatMap((g) => g.payments.map((p) => `${g.name}: ${p.text}`));

  const came = (await readIncome(ctx, [month], book.cash)).get(month) ?? [], inTotal = sum(came);

  // ---- words
  const name = monthName(month, today), once = j.once.map((o) => onceWords(o, say));
  const head = left === null
    ? `${say(j.spent)} spent in ${name}${j.toCome.length ? `, and ${say(j.coming)} in bills still to come` : ""}. There is no monthly budget in Spending, so there is nothing to say what is left of.`
    : `${left < 0 ? `${say(-left)} over` : `${say(left)} left of`} ${say(limit ?? 0)} in ${name}${j.toCome.length ? ", with the bills still to come taken off" : ""}.`;
  const list = (title: string, rows: readonly string[]): string => (rows.length ? `${title}\n${rows.map((r) => `- ${r}`).join("\n")}` : "");
  const text = [
    head,
    came.length ? `${moreWords(inTotal, inTotal - j.spent, say)}.` : "",
    list("How it adds up:", [...sums(j, say), ...(j.toCome.length ? [`Bills still to come: ${say(j.coming)}${named(j.toCome, say)}`] : []), ...(left === null ? [] : [`${say(limit ?? 0)} less ${say(j.spent)}${j.coming ? ` less ${say(j.coming)}` : ""} is ${say(left)}`])]),
    list("Counted once:", once.slice(0, UNSURE)),
    list("Perhaps the same, and counted as two:", j.maybe.slice(0, UNSURE).map((m) => `${m.what} in ${m.where} and ${quoted(m.entry)} in Spending, ${say(m.amount)}`)),
    ...rest.map((o) => list(`In ${currencyOf(o.cash.code).name}, not in the sums above and not converted:`, [...sums(o.j, o.say), ...(o.j.toCome.length ? [`Bills still to come: ${o.say(o.j.coming)}${named(o.j.toCome, o.say)}`] : [])])),
    list("Who owes what now, in Shared costs. It changes nothing above, where only your own part counts:", lines.slice(0, ITEMS)),
    list("Not in these sums:", notIncluded),
  ].filter(Boolean).join("\n\n");
  return {
    month, limit: limit === null ? null : toDecimal(limit, home), left: left === null ? null : toDecimal(left, home), ...moneyOut(j, home, say),
    otherCurrencies: rest.map((o) => moneyOut(o.j, o.cash, o.say)),
    owed: { lines: lines.slice(0, ITEMS), balances: [...balances].map(([currency, b]) => ({ currency, youOwe: b.youOwe / 1000, owedToYou: b.owedToYou / 1000 })) },
    notIncluded, ...(came.length ? { moneyIn: sumOf(came, j.spent, book.cash) } : {}), text,
  };
}
