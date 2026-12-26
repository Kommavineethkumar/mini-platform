// Make a table from these files (Labs): what the files say of each other. One file alone cannot tell whether 03/04/2026 is in March or in
// April, or whether a name at the top is who sent it; the others of the same folder can. Then what the person put right goes over it. Pure.
import { dayNumber } from "./days";
import { FIELDS, type Fact, type Field, type Option, type Reading, type Why } from "./find";
import { nameKey } from "./parties";

export type ColumnId = Field | `own:${string}`;
/** A cell as it stands in the table. `v` is "" for one with nothing in it. */
export interface Value { v: string; sure: boolean; why?: Why; at?: Option["at"]; line?: string; alts?: Option[]; /** The person typed it, said it is right, or the Agent gave it. */ by?: "typed" | "checked" | "agent" }
export type RowValues = Partial<Record<ColumnId, Value>>;
export interface Read { path: string; reading: Reading }

/** Where dates are never written with the month first. */
const DAY_FIRST = new Set(["EUR", "GBP", "INR", "CHF", "AUD", "NZD", "PLN", "CZK", "SEK", "NOK", "DKK", "kr", "BRL"]);
/** Between an invoice and the day it is due. */
const TERMS = 100;

function orderIn({ facts, order }: Reading): "day" | "month" | undefined {
  if (order) return order;
  const { day, due } = facts;
  if (!day?.swap && !due?.swap) return undefined;
  if (day && due) {
    const fits = (a: string, b: string) => { const n = dayNumber(b) - dayNumber(a); return n >= 0 && n <= TERMS; };
    const asDay = fits(day.v, due.v), asMonth = fits(day.swap ?? day.v, due.swap ?? due.v);
    if (asDay !== asMonth) return asDay ? "day" : "month";
  }
  return facts.currency?.sure && DAY_FIRST.has(facts.currency.v) ? "day" : undefined;
}

/** `monthFirst`: how this person's computer writes a date, used last and never as certain. */
export function settle(rows: readonly Read[], monthFirst: boolean): Map<string, RowValues> {
  // Who the papers are to: a name that is "Bill to" in one of them, and is found in most.
  const count = new Map<string, number>(), toKeys = new Set<string>(), sureFrom = new Map<string, Map<string, number>>();
  for (const { reading: { facts } } of rows) {
    for (const key of new Set([facts.from, ...(facts.from?.alts ?? []), facts.to].flatMap((o) => (o?.v ? [nameKey(o.v)] : [])))) count.set(key, (count.get(key) ?? 0) + 1);
    if (facts.to?.v) toKeys.add(nameKey(facts.to.v));
    if (facts.from?.sure && facts.from.v) { const key = nameKey(facts.from.v), names = sureFrom.get(key) ?? new Map<string, number>(); names.set(facts.from.v, (names.get(facts.from.v) ?? 0) + 1); sureFrom.set(key, names); }
  }
  const isReceiver = (name: string) => { const key = nameKey(name); return toKeys.has(key) && rows.length > 3 && (count.get(key) ?? 0) >= rows.length * 0.5; };
  const written = (name: string) => [...(sureFrom.get(nameKey(name)) ?? [])].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0]?.[0] ?? name;

  const senders = new Map<string, Fact | undefined>();
  for (const { path, reading: { facts: { from } } } of rows) {
    if (!from) { senders.set(path, undefined); continue; }
    const all = [from, ...(from.alts ?? [])].filter((o) => !isReceiver(o.v)), known = from.sure ? undefined : all.find((o) => sureFrom.has(nameKey(o.v)) && (o.s ?? 0) >= 2), best = known ?? all[0];
    if (!best) { senders.set(path, undefined); continue; }
    const second = all.find((o) => nameKey(o.v) !== nameKey(best.v)), sure = !!known || (best === from && from.sure) || ((best.s ?? 0) >= 4.5 && (best.s ?? 0) - (second?.s ?? 0) >= 2);
    const alts = all.filter((o) => o !== best);
    senders.set(path, { v: written(best.v), at: best.at, line: best.line, sure, ...(sure ? {} : { why: from.why ?? "weak" }), ...(alts.length ? { alts } : {}) });
  }

  // How each sender writes a date, and how all of them do.
  const orders = new Map<string, Set<string>>(), every = new Set<string>();
  let told = 0;
  for (const { path, reading } of rows) {
    const order = orderIn(reading), sender = senders.get(path)?.v;
    if (!order) continue;
    every.add(order); told++;
    if (sender) { const key = nameKey(sender); orders.set(key, (orders.get(key) ?? new Set()).add(order)); }
  }

  const out = new Map<string, RowValues>();
  for (const { path, reading } of rows) {
    const row: RowValues = {}, sender = senders.get(path), own = orderIn(reading), theirs = sender && orders.get(nameKey(sender.v)), [only] = theirs?.size === 1 ? theirs : [];
    // Several other files that all agree count as knowing; one does not.
    const [shared] = every.size === 1 ? every : [], order = own ?? only ?? shared, certain = !!own || !!only || (!!shared && told >= 3);
    for (const id of FIELDS) {
      const fact = id === "from" ? sender : reading.facts[id];
      if (!fact) continue;
      const { v, swap, ...rest } = fact;
      const alts = fact.alts?.map((o) => (o.swap && (order ?? (monthFirst ? "month" : "day")) === "month" ? { ...o, v: o.swap, swap: o.v } : o));
      if (!swap) { row[id] = { v, ...rest, ...(alts ? { alts } : {}) }; continue; }
      const month = (order ?? (monthFirst ? "month" : "day")) === "month", sure = fact.sure && certain, other: Option = { v: month ? v : swap, at: fact.at, line: fact.line };
      row[id] = { ...rest, v: month ? swap : v, sure, ...(sure ? {} : { why: fact.why ?? "order", alts: [...(certain ? [] : [other]), ...(alts ?? [])] }) };
    }
    out.set(path, row);
  }
  return out;
}
