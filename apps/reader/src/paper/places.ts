// "Put a PDF where it belongs" (Labs, `labsPaperTag`): where each kind of paper can go, what the back of its tag asks, and the
// exact words that are sent. Nothing else of the PDF is ever in here: no file, no path, no address, no card or account number.
// What another app answers is checked before it is used, its way back included. Pure: no DOM, no SDK calls.
import { figure } from "../labs/facts";
import { line, rec } from "../neighbours/client";
import { canBe, oneCode } from "./look";
import type { BookingType, Found, Paper, Rhythm, Spot } from "./kinds";

export type PlaceId = "bills" | "belongings" | "spending" | "trips" | "cookbook";
interface Place { app: string; name: string; add: string; undo: string;
  /** The least it can be asked that says which currency it keeps, and where in the answer that stands. */
  currency?: { action: string; input: Record<string, unknown>; code(answer: unknown): unknown } }
export const PLACES: Record<PlaceId, Place> = {
  bills: { app: "dev.mini.bills", name: "Bills", add: "bills.add.v1", undo: "bills.restore.v1", currency: { action: "bills.upcoming.v1", input: { days: 1 }, code: (a) => rec(a).currency } },
  belongings: { app: "dev.mini.belongings", name: "Belongings", add: "belongings.add.v1", undo: "belongings.delete.v1", currency: { action: "belongings.search.v1", input: { limit: 1 }, code: (a) => rec(a).currency } },
  spending: { app: "dev.mini.spending", name: "Spending", add: "spending.add.v1", undo: "spending.delete.v1", currency: { action: "spending.setup.v1", input: {}, code: (a) => rec(rec(a).currency).code } },
  trips: { app: "dev.mini.trips", name: "Trips", add: "trips.booking.add.v1", undo: "trips.remove.v1" },
  cookbook: { app: "dev.mini.cookbook", name: "Cookbook", add: "cookbook.dish.add.v1", undo: "cookbook.undo.v1" },
};
export const TRIPS_LIST = "trips.list.v1";
/** Every action of another app this feature may ask for: each is named in the manifest. */
export const ACTIONS: readonly string[] = [...Object.values(PLACES).flatMap((p) => [p.add, p.undo, ...(p.currency ? [p.currency.action] : [])]), TRIPS_LIST];

/** Where `paper` can go, the better place first, of those that are here. */
export function placesFor(paper: Paper, here: ReadonlySet<string>, trips: readonly Trip[]): PlaceId[] {
  const all: PlaceId[] = paper.kind === "travel" ? (trips.length ? ["trips"] : [])
    : paper.kind === "recipe" ? ["cookbook"]
    // Bills holds what comes again. A payment that may come only once can go to Spending, once it is paid.
    : paper.kind === "bill" ? (paper.rhythm ? ["bills"] : ["bills", "spending"])
    : paper.warranty || paper.serial || (paper.back && paper.item) ? ["belongings", "spending"] : paper.back ? ["spending", "belongings"] : ["spending"];
  const found = all.filter((p) => here.has(PLACES[p].add));
  // A bill is a tag for Bills: without that app there is none.
  return paper.kind === "bill" && !found.includes("bills") ? [] : found;
}

/** One line of a PDF's words: no control characters, none that turn the direction of what stands after them. */
export const tidy = (v: unknown, max: number): string => (typeof v === "string" ? line(v.replace(/\p{Cc}+/gu, " ").replace(/\p{Cf}+/gu, ""), max) : "");

// ---------------------------------------------------------------- days

const DAY_MS = 86_400_000;
export const isoOf = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);
export function dayOf(iso: string): number | null {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? Date.parse(`${iso}T00:00:00Z`) : NaN;
  return Number.isFinite(at) && isoOf(at / DAY_MS) === iso ? at / DAY_MS : null;
}
/** "3 Jan", with the year when it is not about now. */
export function dayWords(day: number, today: number): string {
  const far = Math.abs(day - today) > 300;
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", ...(far ? { year: "numeric" } : {}), timeZone: "UTC" }).format(day * DAY_MS);
}

// ---------------------------------------------------------------- the front

const TYPE_WORD: Record<BookingType, string> = { flight: "Flight", train: "Train", bus: "Bus", car: "Car hire", stay: "Stay", ticket: "Ticket" };
export interface Front { word: string; facts: string[] }
/** What the paper is, and the one or two facts that matter. */
export function frontOf(p: Paper, today: number): Front {
  const cut = (t: string) => tidy(t, 40);
  switch (p.kind) {
    case "bill": return { word: "Bill", facts: [cut(p.amount.raw), `due ${dayWords(p.due.value, today)}`] };
    case "receipt": return { word: "Receipt", facts: [cut(p.total.raw), dayWords(p.date.value, today)] };
    case "travel": return { word: TYPE_WORD[p.type], facts: [...(p.title ? [cut(p.title.value.replace(/^(?:Flight|Train|Bus) (?=to )/, ""))] : []), dayWords(p.from.value, today)] };
    case "recipe": return { word: "Recipe", facts: [cut(p.name.value), ...(p.serves ? [`serves ${p.serves.value}`] : [])] };
  }
}

// ---------------------------------------------------------------- trips

export interface Trip { id: string; name: string; dates: string; from: number | null; to: number | null;
  /** Whom it is shared with, when it is: they see a booking on it. */
  shared: string }
const ID = /^[\w-]{1,100}$/;
/** The person's own trips that are on or to come, as Trips says them. */
export function readTrips(answer: unknown): Trip[] {
  const { trips } = rec(answer);
  return (Array.isArray(trips) ? trips : []).slice(0, 200).map(rec).flatMap((t): Trip[] => {
    const id = typeof t.id === "string" && ID.test(t.id) ? t.id : "", name = line(t.name, 80), shared = t.shared === undefined ? null : rec(t.shared);
    if (!id || !name || t.status === "past" || (shared && shared.iGo !== true)) return [];
    const from = dayOf(line(t.from, 10));
    return [{ id, name, dates: line(t.dates, 60), from, to: dayOf(line(t.to, 10)) ?? from, shared: shared ? line(shared.with, 80) || "others" : "" }];
  }).slice(0, 40);
}
/** The one trip whose days hold the booking. People leave the evening before and come home the morning after. */
export function tripFor(from: number, to: number, trips: readonly Trip[]): Trip | null {
  const hold = (slack: number) => trips.filter((t) => t.from !== null && t.to !== null && from >= t.from - slack && to <= t.to + slack);
  const exact = hold(0), near = exact.length ? exact : hold(1);
  return near.length === 1 ? (near[0] as Trip) : null;
}

// ---------------------------------------------------------------- the back

export type FieldKind = "text" | "money" | "date" | "time" | "number" | "choice" | "switch" | "lines";
export interface Field { id: string; label: string; kind: FieldKind; value: string; required: boolean;
  /** Where it was read; null for one the paper did not say. */
  at: Spot | null; options?: { value: string; label: string }[]; max?: number }
export interface Around { today: number; trips: readonly Trip[];
  /** The currency the app keeps: its code, or null when it did not say. */
  currency: string | null;
  /** Spending's own name for this entry, so that it is written once. */
  key: string }

export const ONCE = "once";
const RHYTHMS: { value: Rhythm; label: string }[] = [{ value: "1 week", label: "Every week" }, { value: "2 weeks", label: "Every 2 weeks" }, { value: "1 month", label: "Every month" }, { value: "2 months", label: "Every 2 months" }, { value: "3 months", label: "Every 3 months" }, { value: "6 months", label: "Every 6 months" }, { value: "1 year", label: "Every year" }];
const TITLE_MAX = 80;

/** 1234.5 as it is typed: "1234.50". */
const typed = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(2));
/** An amount as a person types it, or null when it is not one, or could be two. */
export function readAmount(text: string): number | null {
  const t = text.trim();
  if (!/^(?:\d+(?:[.,]\d{1,2})?|\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d{1,3}(?:[ \u00a0.]\d{3})+(?:,\d{1,2})?)$/.test(t) || /^\d{1,3}\.\d{3}$/.test(t)) return null;
  const n = figure(t);
  return Number.isFinite(n) && n > 0 && n <= 1e9 ? n : null;
}

/** What `paper` costs, when it costs something. */
export const priceOf = (p: Paper) => (p.kind === "bill" ? p.amount : p.kind === "receipt" ? p.total : null);
/** The paper is in one currency and the app keeps another: its number would be wrong there. */
export const otherMoney = (p: Paper, currency: string | null): boolean => { const m = priceOf(p); return !!m && currency !== null && !canBe(m.value.currency, currency); };

/** The fields on the back of the tag, in the order they are read. What the paper did not say is only there when it is needed. */
export function fieldsFor(p: Paper, place: PlaceId, around: Around): Field[] {
  const out: Field[] = [];
  const add = <T>(id: string, label: string, kind: FieldKind, f: Found<T> | null, value: (v: T) => string, more: Partial<Field> = {}) => {
    if (f || more.required) out.push({ id, label, kind, value: f ? value(f.value) : "", required: false, at: f?.at ?? null, ...more });
  };
  const text = (v: string) => tidy(v, TITLE_MAX), num = (v: number) => String(v), must = { required: true };
  const price = priceOf(p), known = price && !otherMoney(p, around.currency) ? price : null;
  const money = (required: boolean) => { if (known || required) add("amount", place === "belongings" ? "Price" : "Amount", "money", price && { ...price, at: price.at }, (m) => (known ? typed(m.amount) : ""), { required }); };
  if (place === "bills" && p.kind === "bill") {
    add("name", "Name", "text", p.name, text, { ...must, max: 60 });
    money(true);
    add("often", "How often", "choice", p.rhythm, String, { ...must, options: [{ value: "", label: "Choose…" }, ...RHYTHMS, ...(p.rhythm ? [] : [{ value: ONCE, label: "Only this once" }])] });
    add("next", "Due", "date", p.due, isoOf, must);
    out.push({ id: "byHand", label: "I pay it by hand", kind: "switch", value: p.auto ? "" : "yes", required: false, at: null });
  } else if (place === "spending" && (p.kind === "bill" || p.kind === "receipt")) {
    add("what", "What for", "text", p.kind === "bill" ? p.name : p.shop ?? p.item, text, { ...must, max: 80 });
    money(true);
    // A bill is spent on the day it is paid, which the bill does not know.
    add("date", "Paid on", "date", p.kind === "bill" ? null : p.date, isoOf, must);
  } else if (place === "belongings" && p.kind === "receipt") {
    add("name", "What it is", "text", p.item, text, { ...must, max: 80 });
    add("bought", "Bought", "date", p.date, isoOf, must);
    add("from", "From", "text", p.shop, text, { max: 80 });
    money(false);
    const w = p.warranty, b = p.back;
    if (w) "months" in w.value ? add("warrantyMonths", "Warranty, months", "number", { ...w, value: w.value.months }, num) : add("warrantyUntil", "Warranty until", "date", { ...w, value: w.value.until }, isoOf);
    if (b) "days" in b.value ? add("returnDays", "Return within, days", "number", { ...b, value: b.value.days }, num) : add("returnUntil", "Return by", "date", { ...b, value: b.value.until }, isoOf);
    add("model", "Model", "text", p.model, text, { max: 80 });
    add("serial", "Serial number", "text", p.serial, text, { max: 80 });
  } else if (place === "trips" && p.kind === "travel") {
    const mine = tripFor(p.from.value, p.to?.value ?? p.from.value, around.trips), stay = p.type === "stay", car = p.type === "car";
    out.push({ id: "trip", label: "Trip", kind: "choice", value: mine?.id ?? "", required: true, at: null, options: [...(mine ? [] : [{ value: "", label: "Choose…" }]), ...around.trips.map((t) => ({ value: t.id, label: t.dates ? `${t.name}, ${t.dates}` : t.name }))] });
    add("title", "Title", "text", p.title, text, { ...must, max: 80 });
    add("from", stay ? "Check in" : car ? "Pick up" : "Day", "date", p.from, isoOf, must);
    add("fromTime", stay || car ? "From" : p.type === "ticket" ? "Starts" : "Leaves", "time", p.fromTime, String);
    add("to", stay ? "Check out" : car ? "Drop off" : "Arrives on", "date", p.to, isoOf);
    add("toTime", stay || car ? "Until" : "Arrives", "time", p.toTime, String);
    add("code", "Booking code", "text", p.code, text, { max: 80 });
  } else if (place === "cookbook" && p.kind === "recipe") {
    add("name", "Name", "text", p.name, text, { ...must, max: 120 });
    add("serves", "Serves", "number", p.serves, num);
    add("minutes", "Minutes", "number", p.minutes, num);
    add("ingredients", "Ingredients", "lines", p.ingredients, (v) => v.map((l) => tidy(l, 200)).join("\n"), must);
    add("steps", "Method", "lines", p.steps, (v) => v.map((l) => tidy(l, 2000)).join("\n"), must);
  }
  return out;
}

/** What is wrong with a field as it stands, in words, or "". */
export function problemOf(f: Field, value: string): string {
  const v = value.trim(), what = f.label.toLowerCase();
  if (!v) return !f.required ? "" : f.kind === "choice" ? (f.id === "trip" ? "Choose the trip." : "Choose how often.") : `Fill in “${f.label}”.`;
  if (f.kind === "money" && readAmount(v) === null) return "Write the amount like 1234.50.";
  if (f.kind === "date" && dayOf(v) === null) return `Choose a day for “${f.label}”.`;
  if (f.kind === "time" && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)) return `Write a time for “${f.label}”, like 09:30.`;
  if (f.kind === "number" && !/^[1-9]\d{0,3}$/.test(v)) return `Write a whole number for ${what}.`;
  return "";
}

/** Exactly what is sent, from the fields as the person left them. */
export function inputFor(p: Paper, place: PlaceId, fields: readonly Field[], values: Record<string, string>, around: Around): Record<string, unknown> {
  const raw = (id: string) => (fields.some((f) => f.id === id) ? (values[id] ?? "").trim() : "");
  const text = (id: string) => tidy(raw(id), fields.find((f) => f.id === id)?.max ?? TITLE_MAX) || undefined;
  const number = (id: string) => (raw(id) ? Number(raw(id)) : undefined), amount = readAmount(raw("amount")) ?? undefined;
  const lines = (id: string, many: number, long: number) => raw(id).split("\n").map((l) => tidy(l, long)).filter(Boolean).slice(0, many);
  const price = priceOf(p), sign = price ? oneCode(price.value.currency) : "";
  const out: Record<string, unknown> =
    place === "bills" ? { name: text("name"), amount, howOften: raw("often"), next: raw("next"), ...(raw("byHand") === "yes" ? { payMyself: true } : {}) }
    // Spending refuses an amount in another currency than its own, so it is told which one this is.
    : place === "spending" ? { what: text("what"), amount, date: raw("date"), currency: around.currency ?? (sign || undefined), key: around.key || undefined }
    : place === "belongings" ? { name: text("name"), bought: raw("bought"), from: text("from"), price: amount, warrantyMonths: number("warrantyMonths"), warrantyUntil: raw("warrantyUntil") || undefined, returnDays: number("returnDays"), returnUntil: raw("returnUntil") || undefined, model: text("model"), serial: text("serial") }
    : place === "trips" ? { trip: raw("trip"), type: p.kind === "travel" ? p.type : "other", title: text("title"), from: raw("from"), fromTime: raw("fromTime") || undefined, to: raw("to") || undefined, toTime: raw("toTime") || undefined, code: text("code") }
    : { name: text("name"), serves: number("serves"), minutes: number("minutes"), ingredients: lines("ingredients", 100, 200), steps: lines("steps", 80, 2000) };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

// ---------------------------------------------------------------- the answer

/** What is in the other app now, and how to take it back. */
export interface Added { thing: string;
  /** What else its page is found by: the trip, or the month in Spending. */
  within: string; title: string; undo: { action: string; input: Record<string, unknown> } | null; already: boolean }

/** The answer to an add, or null when it is not one that can be relied on. The way back is taken only as this app's own named
 *  action on the very thing that was just made. */
export function readAdded(place: PlaceId, input: Record<string, unknown>, answer: unknown): Added | null {
  const a = rec(answer), made = rec(place === "bills" ? a.bill : place === "belongings" ? a.thing : place === "spending" ? a.entry : place === "trips" ? a.booking : a.dish);
  const thing = typeof made.id === "string" && ID.test(made.id) ? made.id : "";
  if (!thing) return null;
  const said = rec(a.undo), back = rec(said.input), own = said.action === PLACES[place].undo;
  const trip = typeof input.trip === "string" ? input.trip : "";
  const undo = !own ? null
    : place === "bills" ? (back.id === thing && Number.isSafeInteger(back.change) ? { id: thing, change: back.change } : null)
    : place === "trips" ? (back.trip === trip && Array.isArray(back.items) && back.items.length === 1 && back.items[0] === thing ? { trip, items: [thing] } : null)
    // Cookbook names the change, not the dish.
    : place === "cookbook" ? (typeof back.id === "string" && ID.test(back.id) ? { id: back.id } : null)
    : back.id === thing ? { id: thing } : null;
  const date = typeof made.date === "string" && dayOf(made.date) !== null ? made.date : typeof input.date === "string" ? input.date : "";
  return { thing, within: place === "trips" ? trip : place === "spending" ? date.slice(0, 7) : "", title: tidy(input.name ?? input.title ?? input.what, TITLE_MAX), already: a.already === true,
    undo: undo && a.already !== true ? { action: PLACES[place].undo, input: undo } : null };
}

/** The view that shows it, in its own app. */
export function viewOfThing(place: PlaceId, thing: string, within: string): { app: string; view: string; params: Record<string, unknown> } {
  const params = place === "bills" ? { bill: thing } : place === "belongings" ? { thing } : place === "cookbook" ? { dish: thing }
    : place === "trips" ? { trip: within, tab: "bookings" } : { ...(within ? { month: within } : {}), entry: thing };
  return { app: PLACES[place].app, view: "main", params };
}
