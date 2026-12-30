// What a thing is, as it is kept, and what may be put in it. Pure: the worker, the view, the launcher and the widget go by it.
//
// One record per thing under `thing:<id>`. It holds the ids of its pictures, never the pictures: each of those has a key of its own
// (worker.ts), so opening the list reads none of them. How long something can be returned, or is under warranty, is kept the way it
// was given: "24 months" is counted from the day it was bought and follows when that day is corrected; a date stays that date.
import { addDays, addMonths, isDay } from "./days";
import { fromDecimal, MAX_WHOLE, SCALE } from "./money";

export const THINGS_MAX = 1000;
export const PHOTOS_MAX = 4;
export const NAME_MAX = 80;
export const LINE_MAX = 80;
export const PLACE_MAX = 40;
export const NOTES_MAX = 2000;
const PAST_MAX = 100;
const DAYS_MAX = 1000;
const MONTHS_MAX = 600;

export interface Loan { to: string; since: string; back?: string }
export interface PastLoan extends Loan { returned: string }
export type Until<K extends string> = { on: string } | Record<K, number>;

export interface Thing {
  v: 1; id: string; name: string;
  place?: string; maker?: string; model?: string; serial?: string; notes?: string;
  bought?: string; from?: string;
  /** In thousandths of the currency (money.ts). */
  price?: number;
  returns?: Until<"days">; warranty?: Until<"months">;
  photos: string[];
  loan?: Loan; past: PastLoan[];
  /** The day it was marked sold or gone. */
  gone?: string;
}

/** A sentence for the person; the worker's errors are all of these. */
export const problem = (message: string, code: "invalid_input" | "not_found" | "conflict" | "forbidden" = "invalid_input"): Error => Object.assign(new Error(message), { code });

// ---------------------------------------------------------------- what is stored

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const TEXTS = ["place", "maker", "model", "serial", "notes", "from"] as const;
const upTo = (v: unknown, max: number): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max;

function readUntil<K extends "days" | "months">(v: unknown, unit: K, max: number): Until<K> | undefined {
  if (!isObj(v)) return undefined;
  if (isDay(v.on)) return { on: v.on };
  return upTo(v[unit], max) ? ({ [unit]: v[unit] } as Record<K, number>) : undefined;
}
function readLoan(v: unknown): Loan | undefined {
  return isObj(v) && typeof v.to === "string" && v.to && isDay(v.since) ? { to: v.to, since: v.since, ...(isDay(v.back) ? { back: v.back } : {}) } : undefined;
}

/** A stored value as a thing, or null when it is not one. Anything odd in it is left out. */
export function readThing(v: unknown): Thing | null {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || typeof v.name !== "string" || !v.name.trim()) return null;
  const t: Thing = {
    v: 1, id: v.id, name: v.name,
    photos: (Array.isArray(v.photos) ? v.photos : []).filter((p): p is string => typeof p === "string" && !!p).slice(0, PHOTOS_MAX),
    past: (Array.isArray(v.past) ? v.past : []).flatMap((p) => { const l = readLoan(p); return l && isDay(p.returned) ? [{ ...l, returned: p.returned as string }] : []; }),
  };
  for (const k of TEXTS) { const s = v[k]; if (typeof s === "string" && s.trim()) t[k] = s; }
  if (isDay(v.bought)) t.bought = v.bought;
  if (upTo(v.price, MAX_WHOLE * 10 ** SCALE)) t.price = v.price;
  const returns = readUntil(v.returns, "days", DAYS_MAX), warranty = readUntil(v.warranty, "months", MONTHS_MAX), loan = readLoan(v.loan);
  if (returns) t.returns = returns;
  if (warranty) t.warranty = warranty;
  if (loan) t.loan = loan;
  if (isDay(v.gone)) t.gone = v.gone;
  return t;
}

/** The last day it can be returned. */
export const returnDay = (t: Pick<Thing, "returns" | "bought">): string | undefined =>
  !t.returns ? undefined : "on" in t.returns ? t.returns.on : t.bought && addDays(t.bought, t.returns.days);
/** The last day of its warranty. */
export const warrantyDay = (t: Pick<Thing, "warranty" | "bought">): string | undefined =>
  !t.warranty ? undefined : "on" in t.warranty ? t.warranty.on : t.bought && addMonths(t.bought, t.warranty.months);

// ---------------------------------------------------------------- what a person or the Agent gives

function line(v: unknown, max: number, what: string): string {
  if (v !== undefined && typeof v !== "string") throw problem(`${what} must be text.`);
  const s = (v ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (s.length > max) throw problem(`${what} can be at most ${max} characters. This one is ${s.length}.`);
  return s;
}
function lines(v: unknown, max: number, what: string): string {
  if (v !== undefined && typeof v !== "string") throw problem(`${what} must be text.`);
  const s = (v ?? "").replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "").trim();
  if (s.length > max) throw problem(`${what} can be at most ${max} characters. This is ${s.length}.`);
  return s;
}

function parseDay(v: unknown, today: string, what: string): string {
  const s = v === "today" ? today : v === "yesterday" ? addDays(today, -1) : v;
  if (!isDay(s)) throw problem(`Give ${what} as a date, like 2026-11-02, or “today” or “yesterday”.`);
  return s;
}
/** A day that has come. */
export function parsePast(v: unknown, today: string, what: string): string {
  const s = parseDay(v, today, what);
  if (s > today) throw problem(`Give ${what} as today or a day before it. That day has not come yet.`);
  return s;
}

export interface ThingFields {
  name?: unknown; place?: unknown; maker?: unknown; model?: unknown; serial?: unknown; notes?: unknown; bought?: unknown; from?: unknown;
  /** In the app's currency; 0 takes it away. */
  price?: unknown;
  returnDays?: unknown; returnUntil?: unknown; warrantyMonths?: unknown; warrantyUntil?: unknown;
}

const LINES = [["place", PLACE_MAX, "The place"], ["maker", LINE_MAX, "The maker"], ["model", LINE_MAX, "The model"], ["serial", LINE_MAX, "The serial number"], ["from", LINE_MAX, "The shop"]] as const;

/** A length of time or a date; 0 or an empty date takes it away, and one replaces the other. */
function parseUntil<K extends "days" | "months">(count: unknown, on: unknown, unit: K, max: number, what: string): Until<K> | undefined {
  if (count && on) throw problem(`Give ${what} as a number of ${unit} or as a date, not both.`);
  if (on) return { on: parseDay(on, "", what) };
  if (!count) return undefined;
  if (!upTo(count, max)) throw problem(`Give ${what} as a whole number of ${unit}, up to ${max}.`);
  return { [unit]: count } as Record<K, number>;
}

/** The fields given in `f`, checked, over `base`. A field left out keeps what it was; an empty one is taken away. */
export function withFields(base: Thing, f: ThingFields, today: string, currency: string): Thing {
  const next: Thing = { ...base };
  const set = <K extends keyof Thing>(k: K, v: Thing[K] | undefined | "") => { if (v) next[k] = v as Thing[K]; else delete next[k]; };
  if (f.name !== undefined) {
    next.name = line(f.name, NAME_MAX, "The name");
    if (!next.name) throw problem("Give it a name, like “Washing machine”.");
  }
  for (const [k, max, what] of LINES) if (f[k] !== undefined) set(k, line(f[k], max, what));
  if (f.notes !== undefined) set("notes", lines(f.notes, NOTES_MAX, "The notes"));
  if (f.bought !== undefined) set("bought", f.bought === "" ? "" : parsePast(f.bought, today, "the day it was bought"));
  if (f.price !== undefined) {
    const price = typeof f.price === "number" ? fromDecimal(f.price, currency) : null;
    if (price === null) throw problem("Give the price as a number, like 249.50, without a currency sign.");
    set("price", price);
  }
  if (f.returnDays !== undefined || f.returnUntil !== undefined) set("returns", parseUntil(f.returnDays, f.returnUntil, "days", DAYS_MAX, "how long it can be returned"));
  if (f.warrantyMonths !== undefined || f.warrantyUntil !== undefined) set("warranty", parseUntil(f.warrantyMonths, f.warrantyUntil, "months", MONTHS_MAX, "the warranty"));
  for (const [until, what, end] of [[next.returns, "the last day to return it", "It cannot be returned"], [next.warranty, "the end of the warranty", "The warranty cannot end"]] as const) {
    if (!until) continue;
    if (!("on" in until)) { if (!next.bought) throw problem(`Say when it was bought, so ${what} can be counted. Or give that day itself.`); }
    else if (next.bought && until.on < next.bought) throw problem(`${end} before the day it was bought. Check the two dates.`);
  }
  return next;
}

export const newThing = (id: string, f: ThingFields, today: string, currency: string): Thing =>
  withFields({ v: 1, id, name: "", photos: [], past: [] }, { ...f, name: f.name ?? "" }, today, currency);

// ---------------------------------------------------------------- lending

export interface LendFields { to?: unknown; since?: unknown; back?: unknown }

/**
 * Lends it, or corrects who has it and since when. With `change` false, someone else having it is refused, so a second loan never
 * hides the first. Lending again to the person who gave it back, from the same day, goes on with that loan: this is how "It's back"
 * is taken back. `again`: a loan that was taken off is put back, whatever was marked before.
 */
export function lend(t: Thing, f: LendFields, change: boolean, today: string, again = false): Thing {
  const to = line(f.to, LINE_MAX, "The name");
  if (!to) throw problem("Say who has it, like “Ana”.");
  const same = t.loan && fold(t.loan.to) === fold(to);
  if (t.loan && !same && !change) throw problem(`“${t.name}” is lent to ${t.loan.to}. Say it is back first.`, "conflict");
  const since = f.since === undefined || f.since === "" ? (t.loan?.since ?? today) : parsePast(f.since, today, "the day you lent it");
  const last = t.past[t.past.length - 1], goesOn = !t.loan && last?.since === since && fold(last.to) === fold(to);
  // What was lent when it was marked sold or gone can be back by mistake, too: only a new loan is refused.
  if (t.gone && !goesOn && !again) throw problem(`“${t.name}” is marked sold or gone. Say you have it again first.`, "conflict");
  const back = f.back === undefined ? (goesOn ? last : t.loan)?.back : f.back === "" ? undefined : parseDay(f.back, today, "the day it should be back");
  if (back && back < since) throw problem("It cannot be back before the day you lent it. Check the two dates.");
  return { ...t, loan: { to, since, ...(back ? { back } : {}) }, past: goesOn ? t.past.slice(0, -1) : t.past };
}

/** It is back. `mistake`: it was never lent, so nothing is kept of it. */
export function giveBack(t: Thing, on: unknown, mistake: boolean, today: string): Thing {
  const { loan, ...rest } = t;
  if (!loan) throw problem(`“${t.name}” is not lent to anyone.`, "conflict");
  if (mistake) return rest;
  const returned = on === undefined || on === "" ? today : parsePast(on, today, "the day it came back");
  if (returned < loan.since) throw problem("It cannot be back before the day you lent it. Check the two dates.");
  return { ...rest, past: [...t.past, { ...loan, returned }].slice(-PAST_MAX) };
}

const PEOPLE_MAX = 12;
/** Everyone something was lent to, once, whoever borrowed last first. */
export function borrowersOf(things: readonly Thing[]): string[] {
  const loans = things.flatMap((t) => [...t.past, ...(t.loan ? [t.loan] : [])]).sort((a, b) => (a.since < b.since ? 1 : a.since > b.since ? -1 : 0));
  const seen = new Map<string, string>();
  for (const { to } of loans) if (!seen.has(fold(to))) seen.set(fold(to), to);
  return [...seen.values()].slice(0, PEOPLE_MAX);
}

// ---------------------------------------------------------------- finding

/** Letters without case or accents, so “kuhlschrank” finds “Kühlschrank”. */
export const fold = (s: string): string => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
/** With its numbers padded, so “Box 2” stands before “Box 10”. */
const inOrder = (name: string): string => fold(name).replace(/\d+/g, (n) => n.padStart(12, "0"));
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
export const compareNames = (a: { name: string; id: string }, b: { name: string; id: string }): number => byText(inOrder(a.name), inOrder(b.name)) || byText(a.id, b.id);

/** The thing a person means by `name`: the exact name, else the only one whose name, maker and model hold every word of it. */
export function findByName(things: readonly Thing[], name: unknown): Thing {
  const q = typeof name === "string" ? fold(name.trim()) : "";
  if (!q) throw problem("Say which thing, by its name.");
  const words = q.split(/\s+/);
  const fits = (list: readonly Thing[]) => {
    const exact = list.filter((t) => fold(t.name) === q);
    return exact.length ? exact : list.filter((t) => { const s = fold(`${t.name} ${t.maker ?? ""} ${t.model ?? ""}`); return words.every((w) => s.includes(w)); });
  };
  // What the person still has comes first; something sold is found when nothing else fits.
  const here = fits(things.filter((t) => !t.gone)), hits = here.length ? here : fits(things);
  const [only] = hits;
  if (only && hits.length === 1) return only;
  const asked = (name as string).trim();
  if (!only) throw problem(things.length ? `There is nothing called “${asked}”.` : "Nothing is written down yet. Add the first thing.", "not_found");
  const names = hits.slice(0, 5).map((t) => `“${t.name}”${t.place ? ` (${t.place})` : ""}`);
  throw problem(`Several things fit “${asked}”: ${names.join(", ")}${hits.length > 5 ? ` and ${hits.length - 5} more` : ""}. Say which one.`, "conflict");
}
