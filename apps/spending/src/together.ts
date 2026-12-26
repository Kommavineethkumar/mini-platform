// One month from three apps: what is written down here, the bills in Bills and the person's part of what Shared costs keeps.
// The same money can stand in all three, so it is matched first and counted once:
//  1. An entry one of those apps wrote carries that app's own name for the payment (`Entry.by`): that is certain.
//  2. An entry the person typed, or a bank file brought, is taken for the same payment when the amount is the same, the days are
//     near and the words agree. The answer names each of these, so the person can say when one is wrong.
//  3. The same amount on near days with nothing else in common is only told of (`maybe`), and counted as two.
// A shared cost counts with the person's own part, however much of it they paid; settling up is therefore never a cost.
// All amounts are in the smallest parts of one currency. Another currency is worked out by itself and never added in. Pure.
import { type Entry, signed } from "./book";
import { dayCount, monthOf } from "./days";
import { asWholes } from "./split";

export interface BillPayment { id: string; name: string; date: string; day: string; amount: number; estimated: boolean; state: "paid" | "waiting" | "coming" }
export interface SharedLine { id: string; group: string; kind: "cost" | "payment"; date: string; what: string; paid: number; part: number; person?: string }
export interface Given { month: string; today: string; entries: readonly Entry[]; bills: readonly BillPayment[]; shared: readonly SharedLine[] }

export interface Item { what: string; amount: number; estimated?: boolean }
/** Something that stood in two places. `amount` is what was taken off for it, 0 when it had not been added yet. */
export interface Once { what: string; also: string; amount: number; why: "bill" | "part" | "twice" | "settled" }
/** Two that may be the same, counted as two. `amount` is what is counted too much if they are. */
export interface Maybe { what: string; where: "Bills" | "Shared costs"; entry: string; amount: number }
export interface Joined {
  /** The entries of the month as Spending adds them up. */
  written: number; count: number;
  bills: Item[]; parts: Item[]; once: Once[]; maybe: Maybe[]; toCome: Item[];
  spent: number; coming: number;
}

export const BILLS_APP = "dev.mini.bills", SHARED_APP = "dev.mini.sharedcosts";
/** Days between two records of one payment: a bank writes it a few days later, a person marks it when they think of it. */
const NEAR = 5;
/** A bill that still waits may have been paid, and written down here, well after its day. */
const NEAR_WAITING = 10;
/** With nothing but the amount in common. */
const NEAR_MAYBE = 3;
/** How far around a month the records are read, so one that fell on the other side of its edge is still found. */
export const AROUND = 10;

// ---------------------------------------------------------------- likeness

const SAY_NOTHING = new Set("the and for with from paid pay payment bill bills share part cost costs split money month monthly".split(" "));
/** A month with many bills and shared costs compares the same few names and days again and again. */
function keeping<T>(make: (text: string) => T): (text: string) => T {
  const kept = new Map<string, T>();
  return (text) => {
    let made = kept.get(text);
    if (made === undefined) { if (kept.size > 5000) kept.clear(); made = make(text); kept.set(text, made); }
    return made;
  };
}
const wordsOf = keeping((text) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !SAY_NOTHING.has(w)));
/** Whether two names have a word in common: the same one, or one that starts the other, like "electric" and "electricity". */
export function alike(a: string, b: string): boolean {
  const one = wordsOf(a), two = wordsOf(b);
  if (!one.length || !two.length) return a.trim().toLowerCase() === b.trim().toLowerCase() && !!a.trim();
  return one.some((x) => two.some((y) => x === y || (Math.min(x.length, y.length) > 3 && (x.startsWith(y) || y.startsWith(x)))));
}
const countOf = keeping(dayCount);
const apart = (a: string, b: string): number => Math.abs(countOf(a) - countOf(b));

/** Pairs the two lists one to one, the best fit first. `gap` answers how far apart two are, lower is better, or null. */
function pair<A, B>(as: readonly A[], bs: readonly B[], gap: (a: A, b: B) => number | null): Map<A, B> {
  const all = as.flatMap((a) => bs.flatMap((b) => { const n = gap(a, b); return n === null ? [] : [{ a, b, n }]; })).sort((x, y) => x.n - y.n);
  const out = new Map<A, B>(), taken = new Set<B>();
  for (const { a, b } of all) if (!out.has(a) && !taken.has(b)) { out.set(a, b); taken.add(b); }
  return out;
}

// ---------------------------------------------------------------- joining

/** Money that left the person: an entry, a bill's payment, or both when they are the same. */
interface Outlay { entry?: Entry; bill?: BillPayment }
const nameOf = (o: Outlay): string => o.entry?.what || o.bill?.name || "";
const textOf = (e: Entry): string => `${e.what} ${e.note ?? ""}`;

export function join({ month, today, entries: kept, bills, shared }: Given): Joined {
  // A bill or a shared cost was paid as one amount, however the person split it over categories since.
  const entries = asWholes(kept);
  const inMonth = (day: string): boolean => monthOf(day) === month;
  const byKey = (app: string) => new Map(entries.flatMap((e) => (e.by?.app === app ? [[e.by.key, e] as const] : [])));
  const fromBills = byKey(BILLS_APP), fromShared = byKey(SHARED_APP);
  const typed = entries.filter((e) => e.by?.app !== BILLS_APP && e.by?.app !== SHARED_APP), spentOnes = typed.filter((e) => !e.back);
  const once: Once[] = [], maybe: Maybe[] = [];

  // Bills beside entries.
  const linked = (p: BillPayment): Entry | undefined => fromBills.get(`${p.id}:${p.date}`);
  const billDays = (p: BillPayment, e: Entry): number => Math.min(apart(p.day, e.date), apart(p.date, e.date));
  const loose = bills.filter((p) => !linked(p));
  const billOf = pair(loose, spentOnes, (p, e) => {
    const days = billDays(p, e), same = e.amount === p.amount;
    if (days > (p.state === "paid" ? NEAR : NEAR_WAITING) || (p.state !== "paid" && e.date > today)) return null;
    if (!same && !p.estimated) return null;
    const words = alike(textOf(e), p.name);
    // An estimate is not what was paid: then the words decide, with an amount that could be it.
    if (!(same && (words || e.cat === "bills")) && !(p.estimated && words && e.amount < p.amount * 2 && e.amount * 2 > p.amount)) return null;
    return days + (words ? 0 : 20) + (same ? 0 : 40);
  });
  const billFor = new Map<Entry, BillPayment>([...billOf].map(([p, e]) => [e, p]));
  for (const p of bills) { const e = linked(p); if (e) billFor.set(e, p); }
  const withEntry = new Set(billFor.values());
  const outlays: Outlay[] = [
    ...[...spentOnes, ...fromBills.values()].map((entry) => { const bill = billFor.get(entry); return bill ? { entry, bill } : { entry }; }),
    ...bills.filter((p) => !withEntry.has(p)).map((bill) => ({ bill })),
  ];

  // Shared costs beside both. One the person paid is the whole amount there; their part is what it costs them.
  const costs = shared.filter((c) => c.kind === "cost"), amountOf = (o: Outlay): number => o.entry?.amount ?? o.bill?.amount ?? 0;
  const outlayDays = (o: Outlay, day: string): number => Math.min(...[o.entry?.date, o.bill?.day, o.bill?.date].flatMap((d) => (d ? [apart(d, day)] : [])));
  const textIn = (o: Outlay): string => `${o.entry ? textOf(o.entry) : ""} ${o.bill?.name ?? ""}`;
  const wholeOf = pair(costs.filter((c) => c.paid > 0), outlays, (c, o) => {
    if (amountOf(o) !== c.paid) return null;
    const days = outlayDays(o, c.date);
    return days <= NEAR && alike(textIn(o), c.what) ? days : null;
  });
  const whole = new Set(wholeOf.values());
  // Someone else paid, or the person wrote down only their part by hand.
  const partOf = pair(costs.filter((c) => !fromShared.has(c.id) && !wholeOf.has(c)), outlays.filter((o) => o.entry && !o.bill && !whole.has(o)), (c, o) => {
    if (amountOf(o) !== c.part) return null;
    const days = outlayDays(o, c.date);
    return days <= NEAR && alike(textIn(o), c.what) ? days : null;
  });
  const used = new Set<Entry>([...billFor.keys(), ...[...wholeOf.values(), ...partOf.values()].flatMap((o) => (o.entry ? [o.entry] : []))]);

  // Settling up, written down as spending or as money back.
  const settled = pair(shared.filter((c) => c.kind === "payment"), typed.filter((e) => !used.has(e)), (c, e) => {
    const days = apart(c.date, e.date);
    return !!e.back === !c.paid && e.amount === (c.paid || c.part) && days <= NEAR && (alike(textOf(e), c.person ?? "") || /\bsettl/i.test(textOf(e))) ? days : null;
  });
  for (const e of settled.values()) used.add(e);

  // What the month comes to.
  const here = entries.filter((e) => inMonth(e.date)), written = here.reduce((n, e) => n + signed(e), 0);
  const billItems: Item[] = [], partItems: Item[] = [], toCome: Item[] = [], running = month >= monthOf(today);
  let taken = 0;
  const takeOff = (o: Once): void => { taken += o.amount; once.push(o); };
  const costFor = new Map([...wholeOf].map(([c, o]) => [o, c]));
  for (const o of outlays) {
    const { entry, bill } = o;
    if (costFor.has(o) || !bill) continue;
    if (entry) { if (inMonth(entry.date) && !linked(bill)) once.push({ what: bill.name, also: entry.what, amount: 0, why: "bill" }); }
    else if (bill.state === "paid") { if (inMonth(bill.day)) billItems.push({ what: bill.name, amount: bill.amount, ...(bill.estimated ? { estimated: true } : {}) }); }
    else if (running && (month === monthOf(today) ? bill.date.slice(0, 7) <= month : inMonth(bill.date))) toCome.push({ what: bill.name, amount: bill.amount, ...(bill.estimated ? { estimated: true } : {}) });
  }
  for (const c of costs) {
    const mine = fromShared.get(c.id), o = wholeOf.get(c), entry = o?.entry;
    if (partOf.has(c)) { const e = partOf.get(c)?.entry; if (e && inMonth(e.date)) once.push({ what: c.what, also: e.what, amount: 0, why: "part" }); continue; }
    // The whole of it is in Spending: only the person's part stays, or nothing when that part is written there as well.
    if (entry) {
      if (!inMonth(entry.date)) continue;
      const rest = entry.amount - (mine ? 0 : c.part);
      if (rest) takeOff({ what: c.what, also: nameOf(o ?? {}), amount: rest, why: mine ? "twice" : "part" });
      continue;
    }
    if (o?.bill && inMonth(c.date)) once.push({ what: c.what, also: o.bill.name, amount: 0, why: "bill" });
    if (!mine && c.part && inMonth(c.date)) partItems.push({ what: c.what, amount: c.part });
  }
  for (const [c, e] of settled) if (inMonth(e.date)) takeOff({ what: c.what, also: e.what, amount: signed(e), why: "settled" });

  // What only looks alike by its amount.
  const free = here.filter((e) => !used.has(e) && e.by === undefined && !e.back);
  for (const e of free) {
    const p = loose.find((b) => !billOf.has(b) && b.state !== "coming" && b.amount === e.amount && billDays(b, e) <= NEAR_MAYBE && !costFor.has(outlays.find((o) => o.bill === b) ?? {}));
    const c = p ? undefined : costs.find((x) => !wholeOf.has(x) && !partOf.has(x) && (x.paid === e.amount || (x.part === e.amount && !fromShared.has(x.id))) && apart(x.date, e.date) <= NEAR_MAYBE);
    if (p) maybe.push({ what: p.name, where: "Bills", entry: e.what, amount: e.amount });
    else if (c) maybe.push({ what: c.what, where: "Shared costs", entry: e.what, amount: e.amount });
  }

  const sum = (items: readonly Item[]): number => items.reduce((n, i) => n + i.amount, 0);
  return { written, count: kept.filter((e) => inMonth(e.date)).length, bills: billItems, parts: partItems, once, maybe, toCome, spent: written + sum(billItems) + sum(partItems) - taken, coming: sum(toCome) };
}
