// Bills as files: a CSV that a spreadsheet opens and Bills reads back exactly, a calendar file that repeats as each bill does, and
// lists from elsewhere (a name, an amount, a day, how often) read into bills. Pure: worker.ts writes what comes out of here.
//
// What a file from elsewhere looks like is from memory of the lists people keep and of common subscription trackers' exports: the
// columns are guessed by name and the person can change them.
import { chosenColumns, guessColumns, moneySaid, otherMoney } from "@mini/bring/columns";
import { type CsvTable, readTable, toCsv, unguard } from "@mini/bring/csv";
import { readDays } from "@mini/bring/days";
import type { IcsEvent } from "@mini/bring/ics";
import { readOften } from "@mini/bring/often";
import {
  type Bill, BILLS_MAX, cancelBill, firstWhere, hasCardNumber, isCancelled, nameTaken, newBill, NOTE_MAX, parseRhythm, type Payment, readBill, TELL_DAYS_MAX, type Term, termNow,
} from "./core";
import { currencyOf, isCurrency } from "@mini/types/currencies";
import { addDays, compareDays, dayOfMonth, daysBetween, isDay, lastDayOf, monthOf, monthsOn, rhythmText, type Unit } from "./days";
import { KINDS } from "./kinds";
import { type Cash, readMoney, toDecimal } from "@mini/sdk/money";
import { billOut } from "./outlook";

export const CSV_CHARS_MAX = 1_000_000;
export const ROWS_MAX = 2000;
const NAME_MAX = 60;

// ------------------------------------------------------------------ out

const KEPT = "Kept by Mini";
const HEADER = ["Name", "Amount", "Currency", "How often", "Next payment", "Last day of month", "Kind", "Changes each time", "I pay it myself", "Free trial", "Paid with", "Cancel days before", "Tell days before", "Ends", "Cancelled on", "Note", KEPT];
const yes = (on: boolean): string => (on ? "Yes" : "");

/** Everything a person reads of a bill, and one last column with what only Bills needs: earlier prices and marked payments. That its
 *  payments go into Spending stays behind: a copy of the bill would write them there a second time. */
export function billsCsv(bills: readonly Bill[], cash: Cash, today: string): string {
  const rows = bills.map((b) => {
    const o = billOut(b, cash, today);
    const { scale, terms, log, varies, trial, manual, kept } = b;
    return [
      b.name, o.amount, cash.code, o.howOften, o.next ?? "", yes(o.lastDayOfMonth), b.kind, yes(o.changesEachTime), yes(o.payMyself), yes(o.freeTrial),
      b.paidWith ?? "", b.cancelDays ?? "", b.tell ?? "", b.ends ?? "", o.cancelledOn ?? "", b.note ?? "",
      JSON.stringify({ on: today, scale, terms, ...(Object.keys(log).length ? { log } : {}), varies, trial, manual, kept }),
    ];
  });
  return toCsv([HEADER, ...rows]);
}

/** The rule after "RRULE:" for the payments of a term. A month without its day has the payment on its last day. */
function ruleOf(t: Term, until: string | undefined): string {
  const day = t.day ?? dayOfMonth(t.start), month = Number(t.start.slice(5, 7));
  const freq: Record<Unit, string> = { day: "DAILY", week: "WEEKLY", month: "MONTHLY", year: "YEARLY" };
  const days = Array.from({ length: day - 27 }, (_, i) => 28 + i).join(",");
  const onDay = day > 28 && (t.unit === "month" || (t.unit === "year" && month === 2));
  return [
    `FREQ=${freq[t.unit]}`, ...(t.every > 1 ? [`INTERVAL=${t.every}`] : []), ...(onDay && t.unit === "year" ? [`BYMONTH=${month}`] : []),
    ...(onDay ? [`BYMONTHDAY=${days}`, "BYSETPOS=-1"] : []), ...(until ? [`UNTIL=${until.replaceAll("-", "")}`] : []),
  ].join(";");
}

/** One repeating event for each running bill, from its next payment on; a price already known for later gets its own. */
export function billEvents(bills: readonly Bill[], cash: Cash, today: string, say: (amount: number, estimated: boolean) => string): IcsEvent[] {
  return bills.flatMap((b) => {
    if (isCancelled(b)) return [];
    return b.terms.flatMap((t, i): IcsEvent[] => {
      const next = b.terms[i + 1]?.from, stop = [next === undefined ? undefined : addDays(next, -1), b.ends].filter((d) => d !== undefined).sort()[0];
      const from = t.from > today ? t.from : today;
      if (t.off || (stop !== undefined && stop < from)) return [];
      const alone: Bill = { ...b, terms: [t] };
      if (stop !== undefined) alone.ends = stop;
      const open = (day: string) => firstWhere(alone, day, (p) => !b.log[p.date]?.paid), first = open(from);
      if (!first) return [];
      const event = (p: Payment, minor: number, uid: string, repeats: boolean, more = repeats): IcsEvent => {
        const amount = say(toDecimal(minor, cash), !!b.varies), often = more ? rhythmText(t.every, t.unit) : "once";
        const note = [`${more && !repeats ? `${amount} this time, then ${say(toDecimal(t.amount, cash), false)}` : amount} ${often}.`, b.paidWith && `Paid with: ${b.paidWith}.`, b.cancelDays !== undefined && `The last day to cancel is ${b.cancelDays} ${b.cancelDays === 1 ? "day" : "days"} before.`, b.note].filter(Boolean).join("\n");
        return { uid: `${uid}@bills.mini`, title: `${b.name}, ${amount}`, start: p.date, note, ...(repeats ? { repeat: ruleOf(t, stop) } : {}) };
      };
      const uid = `${b.id}-${t.from}`;
      if (t.once || b.varies || first.amount === t.amount) return [event(first, first.amount, uid, !t.once)];
      // This one comes to something else, just once: it stands alone, and those after it repeat at the price.
      const then = open(addDays(first.date, 1));
      return [event(first, first.amount, `${uid}-first`, false, !!then), ...(then ? [event(then, t.amount, uid, true)] : [])];
    });
  }).sort((a, b) => compareDays(a.start, b.start) || a.title.localeCompare(b.title));
}

// ------------------------------------------------------------------ in: columns

export const FIELDS = ["name", "amount", "due", "often"] as const;
export type Field = (typeof FIELDS)[number];
const NAMES: Record<Field, readonly string[]> = {
  name: ["name", "bill", "bill name", "subscription", "subscription name", "service", "payee", "merchant", "vendor", "provider", "company", "title", "item", "description", "what"],
  amount: ["amount", "price", "cost", "amount due", "monthly cost", "payment amount", "charge", "fee", "payment", "value", "total"],
  due: ["next payment", "next payment date", "next billing date", "next bill date", "next bill", "next due date", "next due", "due date", "due day", "due", "renewal date", "next renewal", "renews on", "renewal", "billing date", "billing day", "payment date", "payment day", "day of month", "date", "day", "first payment", "start date"],
  often: ["how often", "often", "frequency", "billing cycle", "billing frequency", "payment frequency", "billing period", "cycle", "recurrence", "repeats", "repeat", "interval", "period", "schedule", "every"],
};
const MORE = {
  currency: ["currency", "currency code", "ccy"], last: ["last day of month"], kind: ["kind", "category", "type"], varies: ["changes each time"], manual: ["i pay it myself"],
  trial: ["free trial"], paidWith: ["paid with", "payment method", "paid by"], cancelDays: ["cancel days before"], tell: ["tell days before"], ends: ["ends"], cancelled: ["cancelled on"], status: ["status", "state", "active"], note: ["note", "notes", "comment"], kept: [KEPT],
} as const;

export interface FileChoices { columns?: Partial<Record<Field, number>>; dayFirst?: boolean }

export type LeftReason = "name" | "amount" | "zero" | "currency" | "date" | "often" | "once" | "over" | "card" | "full";
export const REASONS: Record<LeftReason, readonly [string, string]> = {
  name: ["has no name", "have no name"],
  amount: ["has an amount that was not understood", "have an amount that was not understood"],
  zero: ["has an amount of 0", "have an amount of 0"],
  currency: ["is in another currency", "are in another currency"],
  date: ["has a day that was not understood", "have a day that was not understood"],
  often: ["does not say how often in words Bills knows", "do not say how often in words Bills knows"],
  once: ["is paid only once, and has no day to come", "are paid only once, and have no day to come"],
  over: ["is marked as not running", "are marked as not running"],
  card: ["holds what looks like a whole card number", "hold what looks like a whole card number"],
  full: [`does not fit: Bills holds at most ${BILLS_MAX}`, `do not fit: Bills holds at most ${BILLS_MAX}`],
};
export interface Left { line: number; text: string; reason: LeftReason }

export interface FileRead {
  columns: string[];
  /** The columns that were used, -1 for none. */
  used: Record<Field, number>;
  /** The amounts of `bills` are in this. */
  cash: Cash;
  /** `more`: a name was cut to the length Bills keeps. */
  bills: { line: number; bill: Bill; cut: boolean }[];
  left: Left[];
  /** Rows with no day: counted from today. */
  undated: number;
  /** Rows that do not say how often: taken as every month. */
  unsaid: number;
  /** Names of columns nothing is taken from. */
  unused: string[];
  dayFirst: boolean;
  dayUnclear?: { text: string; date: string };
  /** The line of a quotation mark that never closes. Nothing from there on could be read. */
  unclosedAt?: number;
}

/** The first `max` letters, never half an emoji. */
const cutAt = (s: string, max: number): string => s.slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trim();
const oneLine = (s: string): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim();
const low = (s: string): string => oneLine(s).toLowerCase();

/** How often as Bills counts it: "every 40 years" is more than it holds. */
function rhythmOf(cell: string): { every: number; unit: Unit; once?: true } | null {
  const r = readOften(cell);
  if (r === null) return r;
  if (r === "once") return parseRhythm(r);
  try { return parseRhythm(`${r.every} ${r.unit}`); } catch { return null; }
}

/** The number in "15", "15th", "the 15th of each month" or "last day of the month" (31). */
function readMonthDay(cell: string): number | null {
  const w = low(cell).slice(0, 40);
  if (/^(?:the )?last(?: day)?(?: of (?:the|each|every) month)?$/.test(w)) return 31;
  const n = Number(/^(?:on )?(?:the )?(\d{1,2})(?:st|nd|rd|th)?(?: (?:of )?(?:the|each|every) month)?$/.exec(w)?.[1] ?? 0);
  return n >= 1 && n <= 31 ? n : null;
}
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
function readWeekday(cell: string): number | null {
  const w = low(cell).replace(/s$/, ""), at = w.length < 3 ? -1 : WEEKDAYS.findIndex((d) => d === w || d.slice(0, 3) === w);
  return at < 0 ? null : at;
}

type Due = { next: string; /** The day of the month that is meant, when `next` falls in a month too short for it. */ day?: number };
/** The next day a cell means that has no year in it: "15", "Friday", "24 Dec". */
function readLoose(cell: string, unit: Unit, today: string): Due | null {
  const n = readMonthDay(cell);
  if (n !== null) {
    if (unit !== "month") return null;
    const here = monthsOn(today, 0, n), next = here >= today ? here : monthsOn(today, 1, n);
    return { next, ...(dayOfMonth(next) < n ? { day: n } : {}) };
  }
  const w = readWeekday(cell);
  if (w !== null) return unit === "week" ? { next: addDays(today, (w - new Date(`${today}T00:00:00Z`).getUTCDay() + 7) % 7) } : null;
  if (cell.length > 30) return null;
  const year = Number(today.slice(0, 4)), inYear = (y: number) => readDays([`${cell.trim()} ${y}`]).days[0];
  // What comes round within the year and was paid a few weeks ago goes on from there: "20 Dec" on the 24th is the 20th of January next.
  const last = unit === "year" ? undefined : [inYear(year), inYear(year - 1)].find((d) => d && d < today), coming = [inYear(year), inYear(year + 1)].find((d) => d && d >= today);
  if (last && (!coming || daysBetween(last, today) < daysBetween(today, coming))) return { next: last };
  for (const y of [year, year + 1, year + 2, year + 3]) {
    const day = inYear(y);
    if (day && day >= today) return { next: day };
  }
  return null;
}

const digitsOf = (code: string): Cash => ({ code, scale: currencyOf(code).digits });
const SIGNS: Record<string, string> = { "€": "EUR", "£": "GBP", "₹": "INR" };

/** The one currency a file is in, when it says so in every row that has one. "$" alone could be many. */
function currencyIn(table: CsvTable, currency: number, amount: number): string | null {
  const said = new Set(table.rows.map(({ cells }) => {
    const code = (cells[currency] ?? "").trim().toUpperCase(), cell = cells[amount] ?? "";
    return isCurrency(code) ? code : SIGNS[/\p{Sc}/u.exec(cell)?.[0] ?? ""] ?? "";
  }).filter(Boolean)), head = moneySaid(table.columns[amount] ?? "", isCurrency) ?? "";
  if (!said.size && head) said.add(SIGNS[head] ?? (isCurrency(head) ? head : ""));
  const [only] = said;
  return only && said.size === 1 ? only : null;
}

/** "12.99/mo", "$14 per year": how often it is paid stands beside the amount. */
const BESIDE = /\s*(?:\/|per |an? )\s*(day|wk|week|mo|mth|month|quarter|yr|year|annum)\.?$/i;
const oftenBeside = (cell: string): string => BESIDE.exec(oneLine(cell).slice(0, 60))?.[1]?.replace(/annum/i, "year") ?? "";
function readAmount(cell: string, cash: Cash, plain = false): number | "amount" | "zero" | "currency" {
  // In a file Bills wrote a point is always the decimals: 1.234 is not a thousand.
  if (plain && /^\d{1,11}\.\d{1,3}$/.test(cell)) {
    const n = Number(cell) * 10 ** cash.scale;
    if (n > 0) return Math.abs(n - Math.round(n)) < 1e-4 ? Math.round(n) : "amount";
  }
  // A bank writes money that goes out with a minus or in brackets; a list may say "12.99/mo".
  const text = oneLine(cell).slice(0, 60).replace(BESIDE, "").replace(/^\((.+)\)$/, "$1").replace(/^[-−+]\s*/, "").replace(/^(\p{Sc})\s*[-−]/u, "$1");
  if (/^[^1-9]*0[^1-9]*$/.test(text)) return "zero";
  const r = readMoney(text, cash);
  if ("minor" in r) return r.minor;
  return /\p{Sc}|\b[A-Z]{3}\b/u.test(text) ? "currency" : "amount";
}

const isYes = (cell: string): boolean => /^(?:yes|y|true|1|x)$/i.test(cell.trim());

/** A header-less list: its first row is already a bill. */
function named(text: string): CsvTable {
  const t = readTable(text), first = t.columns;
  const guess = guessColumns(first, NAMES);
  if (guess.name >= 0 || guess.amount >= 0 || !first.some((c) => typeof readAmount(c, { code: "USD", scale: 3 }) === "number")) return t;
  const columns = first.map((_, i) => `Column ${i + 1}`);
  return { ...t, columns, rows: [{ line: 1, cells: first }, ...t.rows], find: () => -1 };
}
function byContent(cells: readonly string[], guess: Record<Field, number>): Record<Field, number> {
  const out = { ...guess }, open = (i: number): boolean => !Object.values(out).includes(i);
  const find = (fits: (c: string) => boolean): number => cells.findIndex((c, i) => open(i) && fits(c));
  if (out.due < 0) out.due = find((c) => readDays([c]).days[0] !== null);
  if (out.often < 0) out.often = find((c) => /\p{L}/u.test(c) && readOften(c) !== null);
  if (out.amount < 0) out.amount = find((c) => typeof readAmount(c, { code: "USD", scale: 3 }) === "number");
  if (out.name < 0) out.name = find((c) => /\p{L}{2}/u.test(c));
  return out;
}

/** What only Bills needs of a bill it wrote, or null when the cell is not that. */
function readKept(cell: string): { on: string; rest: Record<string, unknown> } | null {
  if (!cell.startsWith("{")) return null;
  try {
    const v: unknown = JSON.parse(cell);
    if (typeof v !== "object" || v === null || !("on" in v) || !isDay(v.on)) return null;
    const { on, ...rest } = v;
    return { on, rest };
  } catch { return null; }
}

/** A file as bills in the currency of the app, or in its own when the app holds none yet. */
export function readBillsFile(text: string, choices: FileChoices, app: { cash: Cash; empty: boolean }, today: string, newId: () => string): FileRead {
  const table = named(text), headless = table.columns.every((c, i) => c === `Column ${i + 1}`);
  const guess = guessColumns(table.columns, NAMES);
  const used = chosenColumns(headless ? byContent(table.rows[0]?.cells ?? [], guess) : guess, choices.columns, table.columns.length);
  const extra = { ...guessColumns(table.columns, MORE) };
  for (const k of Object.keys(extra) as (keyof typeof extra)[]) if (Object.values(used).includes(extra[k])) extra[k] = -1;
  const own = app.empty ? currencyIn(table, extra.currency, used.amount) : null, cash = own && own !== app.cash.code ? digitsOf(own) : app.cash;
  const at = (cells: readonly string[], i: number): string => (i < 0 ? "" : unguard((cells[i] ?? "").trim()));
  // The last day of a bill is read with them: it can say for both columns which number is the month.
  const days = readDays([used.due, extra.ends].flatMap((c) => table.rows.map((r) => at(r.cells, c))), choices.dayFirst, !["USD", "PHP"].includes(cash.code));
  const out: FileRead = {
    columns: table.columns, used, cash, bills: [], left: [], undated: 0, unsaid: 0, dayFirst: days.dayFirst, ...(days.unclear ? { dayUnclear: days.unclear } : {}), ...(table.unclosedAt === undefined ? {} : { unclosedAt: table.unclosedAt }),
    unused: table.columns.filter((c, i) => c && !Object.values(used).includes(i) && !Object.values(extra).includes(i)),
  };
  if (used.name < 0 || used.amount < 0) return out;
  const otherHead = otherMoney(table.columns[used.amount] ?? "", cash.code, currencyOf(cash.code).symbol, isCurrency);

  for (const [i, { line, cells }] of table.rows.entries()) {
    const whole = oneLine(at(cells, used.name)), name = cutAt(whole, NAME_MAX);
    const leave = (reason: LeftReason): void => { out.left.push({ line, text: whole || cells.filter(Boolean).join(", "), reason }); };
    if (!cells.some((c) => c.trim())) continue;
    if (!name) { leave("name"); continue; }
    if (hasCardNumber(name)) { leave("card"); continue; }
    const code = at(cells, extra.currency).toUpperCase();
    if (isCurrency(code) ? code !== cash.code : otherHead) { leave("currency"); continue; }
    const amount = readAmount(at(cells, used.amount), cash, extra.kept >= 0);
    if (typeof amount !== "number") { leave(amount); continue; }
    const often = at(cells, used.often) || oftenBeside(at(cells, used.amount)), rhythm = often ? rhythmOf(often) : { every: 1, unit: "month" as const };
    if (rhythm === null) { leave("often"); continue; }
    const stopped = at(cells, extra.cancelled), status = low(at(cells, extra.status));
    if (!stopped && /^(?:cancell?ed|inactive|ended|stopped|expired|no|false)$/.test(status)) { leave("over"); continue; }
    const dueCell = at(cells, used.due), exact = days.days[i], due: Due | null = !dueCell ? null : exact ? { next: exact } : readLoose(dueCell, rhythm.unit, today);
    if (dueCell && !due) { leave("date"); continue; }

    const paidWith = cutAt(oneLine(at(cells, extra.paidWith)), NAME_MAX), note = cutAt(at(cells, extra.note).replace(/\r\n?/g, "\n"), NOTE_MAX);
    if (hasCardNumber(paidWith, true) || hasCardNumber(note)) { leave("card"); continue; }
    const kind = KINDS.find((k) => k.toLowerCase() === low(at(cells, extra.kind)));
    const cancelDays = /^\d{1,3}$/.test(at(cells, extra.cancelDays)) ? Math.min(365, Number(at(cells, extra.cancelDays))) : undefined;
    const tell = /^\d{1,2}$/.test(at(cells, extra.tell)) ? Math.min(TELL_DAYS_MAX, Number(at(cells, extra.tell))) : undefined;
    const ends = days.days[table.rows.length + i];
    const words = { ...(paidWith ? { paidWith } : {}), ...(note ? { note } : {}), ...(kind ? { kind } : {}) };
    const flags = { varies: isYes(at(cells, extra.varies)), manual: isYes(at(cells, extra.manual)), trial: isYes(at(cells, extra.trial)), last: isYes(at(cells, extra.last)) };

    // A row Bills wrote, with nothing in it changed since: the bill as it was, earlier prices and marked payments too.
    const kept = readKept(at(cells, extra.kept));
    const same = kept && readBill(rescaled({ ...kept.rest, page: undefined, from: undefined, ...words, id: newId(), name, cancelDays, tell, ends: ends ?? undefined, rev: 1 }, cash), cash);
    let meant: number | undefined;
    if (same) {
      const was = billOut(same, cash, kept.on);
      if (Math.round(was.amount * 10 ** cash.scale) === amount && was.every === rhythm.every && was.unit === rhythm.unit && (was.howOften === "once") === !!rhythm.once && (was.next ?? "") === (due?.next ?? "") && was.changesEachTime === flags.varies
        && was.payMyself === flags.manual && was.freeTrial === flags.trial && was.lastDayOfMonth === flags.last && was.cancelled === !!stopped) {
        out.bills.push({ line, bill: { ...same, rev: 1 }, cut: false });
        continue;
      }
      // Something in the row was changed, but not its day: one on the 30th that is next paid on 28 February is still on the 30th.
      const t = termNow(same, was.next ?? kept.on), on = t.day ?? dayOfMonth(t.start);
      if (was.next && was.next === due?.next && (t.unit === "month" || t.unit === "year") && on < 31) meant = on;
    }
    const next = due?.next;
    // One that was paid in the past is no bill any more.
    if (rhythm.once && !stopped && (!next || next < today)) { leave("once"); continue; }
    try {
      let bill = newBill(newId(), {
        ...words, name, amount: toDecimal(amount, cash), howOften: rhythm.once ? "once" : `${rhythm.every} ${rhythm.unit}`, ...(next ? { next } : {}), ...(flags.varies ? { changesEachTime: true } : {}), ...(flags.manual || (rhythm.once && extra.manual < 0) ? { payMyself: true } : {}),
        ...(flags.last && next === lastDayOf(monthOf(next ?? "")) ? { lastDayOfMonth: true } : {}), ...(meant ? { dayOfMonth: meant } : {}), ...(flags.trial && next && next > today ? { freeTrial: true } : {}), ...(cancelDays === undefined ? {} : { cancelDaysBefore: cancelDays }), ...(tell === undefined ? {} : { tellAhead: tell }), ...(ends ? { ends } : {}),
      }, cash, today);
      const day = due?.day;
      if (day) bill = { ...bill, terms: bill.terms.map((t) => ({ ...t, day })) };
      if (stopped) bill = cancelBill(bill, today);
      out.bills.push({ line, bill, cut: name !== whole });
      if (!next && !stopped) out.undated++;
      if (!often) out.unsaid++;
    } catch { leave("date"); }
  }
  return out;
}

/** Amounts written with more decimals than this app keeps, brought down when nothing is lost. */
function rescaled(v: Record<string, unknown>, cash: Cash): Record<string, unknown> {
  const scale = typeof v.scale === "number" ? v.scale : cash.scale, by = 10 ** (scale - cash.scale);
  if (!(by > 1)) return v;
  let exact = true;
  const down = (n: unknown): unknown => { if (typeof n !== "number") return n; if (n % by) exact = false; return n / by; };
  const terms = Array.isArray(v.terms) ? v.terms.map((t: unknown) => (typeof t === "object" && t !== null && "amount" in t ? { ...t, amount: down(t.amount) } : t)) : [];
  const log = Object.fromEntries(Object.entries(typeof v.log === "object" && v.log !== null ? v.log : {}).map(([d, e]: [string, unknown]) => [d, typeof e === "object" && e !== null && "amount" in e ? { ...e, amount: down(e.amount) } : e]));
  return exact ? { ...v, scale: cash.scale, terms, log } : {};
}

// ------------------------------------------------------------------ in: what is new

export interface Plan { adds: Bill[]; known: number; /** Bills that got another name because theirs is taken: from and to. */ renamed: [string, string][]; cut: number; left: Left[] }

/**
 * A row is already here when a bill has its name and has had its amount. A name that is taken by a bill of another amount gets a
 * number, since two loans may well be called “Loan”.
 */
export function planBills(file: FileRead, here: readonly Bill[]): Plan {
  const plan: Plan = { adds: [], known: 0, renamed: [], cut: 0, left: [...file.left] };
  const had = (b: Bill): boolean => here.some((x) => {
    const base = b.name.toLowerCase(), name = x.name.toLowerCase();
    return (name === base || (name.startsWith(`${base} `) && /^\d+$/.test(name.slice(base.length + 1)))) && x.terms.some((t) => b.terms.some((u) => u.amount * 10 ** (x.scale - b.scale) === t.amount));
  });
  const seen = new Set<string>();
  for (const { line, bill, cut } of file.bills) {
    // The same row twice in one file is one bill.
    const mark = `${lastAmount(bill)} ${bill.name.toLowerCase()}`;
    if (had(bill) || seen.has(mark)) { plan.known++; continue; }
    seen.add(mark);
    if (here.length + plan.adds.length >= BILLS_MAX) { plan.left.push({ line, text: bill.name, reason: "full" }); continue; }
    const all = [...here, ...plan.adds];
    let name = bill.name;
    for (let n = 2; nameTaken(all, name); n++) name = `${cutAt(bill.name, NAME_MAX - String(n).length - 1)} ${n}`;
    if (name !== bill.name) plan.renamed.push([bill.name, name]);
    if (cut) plan.cut++;
    plan.adds.push({ ...bill, name });
  }
  return plan;
}
const lastAmount = (b: Bill): number | undefined => b.terms.filter((t) => !t.off).pop()?.amount;
