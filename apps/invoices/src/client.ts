// One client: which names are theirs, what they owe, how long they take to pay and what was invoiced. An invoice keeps the name it was
// written with, so a client who is called something else now is known by the names they had before (`Client.before`). Pure.
import { daysBetween, yearOf } from "./days";
import { byUrgency, type Client, lastPaid, matcher, type Party, type Row, stateOf } from "./invoice";
import { numberKey } from "./numbers";

/** The same client however the name is typed: "lindgren " is "Lindgren". */
export const nameKey = numberKey;

/** Where the kept client of this name stands in `clients`: the one who has it now, else the one who had it before. -1: nobody. */
export function keptAt(clients: readonly Pick<Client, "name" | "before">[], name: string): number {
  const key = nameKey(name), now = clients.findIndex((c) => nameKey(c.name) === key);
  return now >= 0 || !key ? now : clients.findIndex((c) => c.before?.some((b) => nameKey(b) === key));
}

export interface Who { name: string; kept?: Client; /** Is this name on an invoice, a quote or a repeating one theirs? */ has: (name: string) => boolean }
/** Whose name this is. `spelled`: the names on what was written, the latest first, for one who is not kept. */
export function whoIs(name: string, clients: readonly Client[], spelled: readonly string[] = []): Who {
  const kept = clients[keptAt(clients, name)], key = nameKey(name);
  // A name that somebody else has now is that client's, whoever had it before.
  if (kept) { const mine = clients.indexOf(kept); return { name: kept.name, kept, has: (n) => !!nameKey(n) && keptAt(clients, n) === mine }; }
  return { name: spelled.find((n) => nameKey(n) === key) ?? name.trim(), has: (n) => nameKey(n) === key };
}

/** As `matcher`, and an invoice is also found by the other names of its client: the one they have now and those they had before. */
export function finder(query: string, clients: readonly Client[]): ReturnType<typeof matcher> {
  const fits = matcher(query), known = new Map<string, string>();
  const names = (name: string): string => {
    const had = known.get(name);
    if (had !== undefined) return had;
    const at = nameKey(name) ? keptAt(clients, name) : -1, c = clients[at], all = c ? [name, ...[c.name, ...c.before ?? []].filter((n) => nameKey(n) !== nameKey(name) && keptAt(clients, n) === at)].join(" ") : name;
    known.set(name, all);
    return all;
  };
  return (r) => fits({ ...r, client: names(r.client) });
}

/** The kept client with other details. The name they had goes with them, so what was written before is still theirs. */
export function renamed(was: Client, to: Party): Client {
  const { before = [], ...rest } = was, key = nameKey(to.name), names = nameKey(was.name) === key ? before : [...before.filter((b) => nameKey(b) !== nameKey(was.name)), was.name].filter((b) => nameKey(b) !== key);
  return { ...rest, ...to, ...(names.length ? { before: names } : {}) };
}

/** Sent, and neither cancelled nor replaced: the only ones that anything is owed on. */
export const countsFor = (r: Pick<Row, "sent" | "over">): boolean => !!r.sent && !r.over;

/** One who was let go is kept again. Where they were written to since they are there already, and only get their earlier names back. */
export function keptAgain(clients: readonly Client[], old: Client): Client[] {
  const at = keptAt(clients, old.name), is = clients[at];
  if (!is) return [...clients, old];
  const names = [...new Map([...old.before ?? [], old.name, ...is.before ?? []].filter((n) => nameKey(n) !== nameKey(is.name)).map((n) => [nameKey(n), n])).values()];
  return clients.map((c, i) => (i === at && names.length ? { ...c, before: names } : c));
}

export interface Invoiced { currency: string; year: number; all: number; count: number }
/** What was invoiced this year and in all, tax included, for each currency by itself. */
export function invoicedOf(rows: readonly Row[], today: string): Invoiced[] {
  const all = new Map<string, Invoiced>();
  for (const r of rows.filter(countsFor)) {
    const s = all.get(r.currency) ?? { currency: r.currency, year: 0, all: 0, count: 0 };
    s.all += r.total; s.count++;
    if (yearOf(r.date) === yearOf(today)) s.year += r.total;
    for (const c of r.credited ?? []) { s.all -= c.total; if (yearOf(c.date) === yearOf(today)) s.year -= c.total; }
    all.set(r.currency, s);
  }
  return [...all.values()].sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency));
}

/** From this many paid invoices on it is a habit. */
export const HABIT_FROM = 3;
export interface Habit { /** After the day it was due: below 0 is early. */ days: number; count: number }
/** How long they usually take: the middle one of all paid invoices, so one that was forgotten for a year changes nothing. */
export function habitOf(rows: readonly Row[], today: string): Habit | null {
  const days = rows.filter((r) => stateOf(r, today) === "paid" && r.payments.length > 0 && r.total > 0).map((r) => daysBetween(r.due, lastPaid(r))).sort((a, b) => a - b);
  if (days.length < HABIT_FROM) return null;
  const half = days.length >> 1, middle = days.length % 2 ? days[half] ?? 0 : ((days[half - 1] ?? 0) + (days[half] ?? 0)) / 2;
  return { days: Math.round(middle) || 0, count: days.length };
}
/** "Usually pays 4 days late" */
export const habitText = (h: Habit): string => (h.days === 0 ? "Usually pays on the day it is due" : `Usually pays ${Math.abs(h.days)} day${Math.abs(h.days) === 1 ? "" : "s"} ${h.days > 0 ? "late" : "early"}`);

/** Of one client: what waits first, as in the list. */
export const theirs = (rows: readonly Row[], who: Who, today: string): Row[] => rows.filter((r) => who.has(r.client)).sort(byUrgency(today));
