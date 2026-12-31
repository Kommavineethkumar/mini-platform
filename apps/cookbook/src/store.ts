// Storage. One key per dish (`dish:<id>`), `shelf` with one short row per dish (so the list and the search open one key, not
// hundreds), `photo:<id>` and `thumb:<id>` with the pictures (photos.ts), one key per month of planned meals (`plan:2026-12`), `shopping`, `basics`, `avoid` with the foods to leave out, `pantry` with what is at home, `cooked` with the days each dish was made, `spent` with the ticked things whose total went into Spending (spending.ts), and `undo` with what the last changes
// replaced. Every change reads what it touches, works on it, and is written in one step only if nothing else changed it
// meanwhile; otherwise it starts again. What a change replaced is worked out from the difference, so every change can be undone.
import type { WorkerCtx } from "@mini/sdk/worker";
import { COOKED_MAX, type Cooked, newestFirst, readOne } from "./cooked";
import { isKnown } from "./costs";
import { monthOf } from "./days";
import { type Dish, type DishRow, flat, LIMITS, readDish, readRow, rowOf } from "./dish";
import { WORDS_MAX as AVOID_MAX } from "./notEaten";
import { PANTRY_MAX, readPantry, readThing, type Thing } from "./pantry";
import { looseKeys, newPhotoId, PHOTO, type Photo, photoKey, THUMB, thumbKey } from "./photos";
import { beside, over, rowsOver } from "./over";
import { inOrder, type Meal, readMeals } from "./plan";
import { lineBack, listBack, valueBack } from "./putBack";
import { BASICS_MAX, LINES_MAX, linesOf, readBasics, readShopping, type Shopping } from "./shopping";

const SHELF = "shelf", SHOPPING = "shopping", BASICS = "basics", AVOID = "avoid", PANTRY = "pantry", COOKED = "cooked", UNDO = "undo", DISH = "dish:", PLAN = "plan:";
const TRIES = 5;
const UNDO_MAX = 30;
const UNDO_MS = 7 * 86_400_000;
const UNDO_BYTES = 500_000;
/** Dinners this old are forgotten by the shopping list. */
const SHOPPED_DAYS = 60;

export const refuse = (message: string, code = "invalid_input"): Error => Object.assign(new Error(message), { code });

type Values = Record<string, unknown>;
type Records = Record<string, unknown>;
const isObj = (v: unknown): v is Records => typeof v === "object" && v !== null && !Array.isArray(v);

/** What a change works on. Only the parts asked for are there; the rest is empty and is not written. */
export interface State {
  rows: Map<string, DishRow>;
  /** The dishes asked for, by id. Set one to write it, delete it to take it off the shelf. */
  dishes: Record<string, Dish>;
  /** The planned meals of the months asked for. */
  meals: Record<string, Meal>;
  shopping: Shopping;
  basics: string[];
  /** Foods the person said to leave out, in their own words. */
  avoid: string[];
  /** What is at home now. */
  pantry: Thing[];
  /** The days dishes were cooked, by id, when they were asked for. */
  cooked: Record<string, Cooked>;
  /** Other values that were asked for, by key. Set one to write it, to undefined to delete it. */
  beside: Values;
}
export interface Want { beside?: readonly string[]; dishes?: readonly string[]; days?: readonly string[]; shopping?: boolean; cooked?: boolean }

const keysFor = (w: Want): string[] => [SHELF, BASICS, AVOID, PANTRY, ...(w.shopping ? [SHOPPING] : []), ...(w.cooked ? [COOKED] : []), ...new Set((w.days ?? []).map((d) => PLAN + monthOf(d))), ...new Set((w.dishes ?? []).map((id) => DISH + id)), ...(w.beside ?? [])];

async function getMany(ctx: WorkerCtx, keys: string[]): Promise<Values> {
  return (await ctx.cap<{ values?: Values }>("storage.kv", "getMany", { keys })).values ?? {};
}

function stateOf(values: Values): State {
  const shelf = isObj(values[SHELF]) && Array.isArray(values[SHELF].rows) ? values[SHELF].rows : [];
  const dishes: State["dishes"] = {}, meals: State["meals"] = {};
  for (const [key, v] of Object.entries(values)) {
    if (key.startsWith(DISH)) { const d = readDish(v); if (d) dishes[d.id] = d; }
    if (key.startsWith(PLAN)) for (const m of readMeals(v)) if (PLAN + monthOf(m.date) === key) meals[m.id] = m;
  }
  return { rows: new Map(shelf.flatMap((r) => { const row = readRow(r); return row ? [[row.id, row]] : []; })), dishes, meals, shopping: readShopping(values[SHOPPING]), basics: readBasics(values[BASICS]), avoid: readAvoid(values[AVOID]), pantry: readPantry(values[PANTRY]), cooked: readCooked(values[COOKED]), beside: {} };
}

/** The list inside a stored value, or null when the value is there and has none: then it cannot be read. */
const listIn = (v: unknown, field: string): unknown[] | null => (v === undefined || v === null ? [] : isObj(v) && Array.isArray(v[field]) ? v[field] : null);
const unreadable = (what: string): Error => refuse(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Cookbook, or a backup, may bring it back.`, "conflict");
/** What is about to be written over must have been read: what was not is left as it is, and the person is told. Answers with the
 *  rows in it that cannot be read, which go along as they are. */
function odd(v: unknown, field: string, what: string, reads: (row: unknown) => boolean): unknown[] {
  const list = listIn(v, field);
  if (!list) throw unreadable(what);
  return list.filter((row) => !reads(row));
}
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (month: string): string => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;

/** Where things are bought and what they cost, with what is there and cannot be read. Without any the list is as it was before there were costs. */
const knownKept = (v: unknown, known: Shopping["known"]): { known?: unknown[] } => { const all = [...(isObj(v) && Array.isArray(v.known) ? v.known.filter((k) => !isKnown(k)) : []), ...Object.values(known)]; return all.length ? { known: all } : {}; };

const readAvoid = (v: unknown): string[] => (isObj(v) && Array.isArray(v.items) ? v.items.filter((w): w is string => typeof w === "string" && !!w.trim()).slice(0, AVOID_MAX) : []);

const readCooked = (v: unknown): State["cooked"] => Object.fromEntries((isObj(v) && Array.isArray(v.items) ? v.items : []).flatMap((c) => { const one = readOne(c); return one ? [[one.id, one]] : []; }));

export const read = async (ctx: WorkerCtx, want: Want = {}): Promise<State> => stateOf(await getMany(ctx, keysFor(want)));

/** The dishes planned for this day or later, whatever the month. */
export async function plannedFrom(ctx: WorkerCtx, day: string): Promise<Set<string>> {
  const { entries } = await ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: PLAN, limit: 1000 });
  return new Set(entries.flatMap((e) => readMeals(e.value)).flatMap((m) => (m.dish && m.date >= day ? [m.dish] : [])));
}

// ------------------------------------------------------------------ photos

/** Keeps a picture and answers with its id. It belongs to no dish yet: a dish that names it is saved like any other change, so Undo
 *  brings the photo back with it. */
export async function keepPhoto(ctx: WorkerCtx, url: string, thumb: string): Promise<string> {
  const id = newPhotoId(Date.now(), crypto.randomUUID());
  await ctx.cap("storage.kv", "setMany", { entries: { [photoKey(id)]: { v: 1, url } satisfies Photo, [thumbKey(id)]: { v: 1, url: thumb } satisfies Photo } });
  // Best done now and then, and never a reason to refuse the new one.
  await letGo(ctx).catch(() => {});
  return id;
}
/** Which of these photos are not kept here. */
export async function noPhoto(ctx: WorkerCtx, ids: readonly string[]): Promise<string[]> {
  const there = ids.length ? await getMany(ctx, ids.map(thumbKey)) : {};
  return ids.filter((id) => !isObj(there[thumbKey(id)]));
}
/** Photos of no dish, that no undo and no half written dish could ask for any more. */
async function letGo(ctx: WorkerCtx): Promise<void> {
  const keysAt = async (prefix: string): Promise<string[]> => (await ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix })).keys;
  const keys = [...await keysAt(PHOTO), ...await keysAt(THUMB)];
  if (!looseKeys(keys, "", Date.now()).length) return;
  const { entries } = await ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: "open:", limit: 1000 });
  const loose = looseKeys(keys, JSON.stringify([await getMany(ctx, [SHELF, UNDO]), entries]), Date.now()).slice(0, 400);
  if (loose.length) await ctx.cap("storage.kv", "deleteMany", { keys: loose });
}

// ------------------------------------------------------------------ undo

/** Records as they were before a change: `null` for one that was not there. */
interface Before { dishes: Records; meals: Records; lines: Records; shopped: Records; groups: Records; known?: Records; basics?: string[]; avoid?: string[]; pantry?: Thing[]; cooked?: Records }
/** The same after the change: only what of it still stands so is put back (putBack.ts). Not there in what was kept before version 0.48. */
type Made = Pick<Before, "lines" | "shopped" | "groups" | "known" | "basics" | "avoid" | "pantry">;
interface Kept { id: string; at: number; before: Before; made?: Made; /** What the change left, as short marks: undone only while dishes and meals are still so. */ after: Record<string, string>; days: string[]; /** It was undone: `before` is what the undo replaced, so the change can be made again. */ undone?: true }

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
export function mark(v: unknown): string {
  const s = JSON.stringify(isObj(v) ? Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)) : null);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) | 0;
  return `${s.length}.${h}`;
}
function replaced(was: Records, now: Records): Records {
  const out: Records = {};
  for (const id of new Set([...Object.keys(was), ...Object.keys(now)])) if (!same(was[id], now[id])) out[id] = was[id] ?? null;
  return out;
}

function keep(id: string, at: number, was: State, now: State): Kept {
  const before: Before = {
    dishes: replaced(was.dishes, now.dishes), meals: replaced(was.meals, now.meals), lines: replaced(was.shopping.lines, now.shopping.lines), shopped: replaced(was.shopping.meals, now.shopping.meals),
    groups: replaced(was.shopping.groups, now.shopping.groups), ...(same(was.shopping.known, now.shopping.known) ? {} : { known: replaced(was.shopping.known, now.shopping.known) }), ...(same(was.basics, now.basics) ? {} : { basics: was.basics }), ...(same(was.avoid, now.avoid) ? {} : { avoid: was.avoid }), ...(same(was.pantry, now.pantry) ? {} : { pantry: was.pantry }), ...(same(was.cooked, now.cooked) ? {} : { cooked: replaced(was.cooked, now.cooked) }),
  };
  const left = (of: Records, now: Records): Records => Object.fromEntries(Object.keys(of).map((k) => [k, now[k] ?? null]));
  const made: Made = {
    lines: left(before.lines, now.shopping.lines), shopped: left(before.shopped, now.shopping.meals), groups: left(before.groups, now.shopping.groups), ...(before.known ? { known: left(before.known, now.shopping.known) } : {}),
    ...(before.basics ? { basics: now.basics } : {}), ...(before.avoid ? { avoid: now.avoid } : {}), ...(before.pantry ? { pantry: now.pantry } : {}),
  };
  const after: Kept["after"] = {}, days = new Set<string>();
  for (const d of Object.keys(before.dishes)) after[d] = mark(now.dishes[d]);
  for (const m of Object.keys(before.meals)) { after[m] = mark(now.meals[m]); for (const x of [was.meals[m], now.meals[m]]) if (x) days.add(x.date); }
  return { id, at, before, made, after, days: [...days] };
}
const readKept = (v: unknown): Kept[] => (isObj(v) && Array.isArray(v.items) ? v.items.filter((k): k is Kept => isObj(k) && typeof k.id === "string" && typeof k.at === "number" && isObj(k.before) && isObj(k.after) && Array.isArray(k.days)) : []);

/** The newest changes, as many as fit. */
function trimmed(list: readonly Kept[], now: number): Kept[] {
  let room = UNDO_BYTES;
  return list.slice(0, UNDO_MAX).filter((k, i) => { room -= JSON.stringify(k).length; return i === 0 || (room > 0 && k.at > now - UNDO_MS); });
}

/** Puts back what a change replaced, unless a dish or a planned meal was changed again since. With `again`, makes a change again that was undone. */
export async function takeBack(ctx: WorkerCtx, id: string, again = false): Promise<void> {
  const gone = refuse(again ? "That change can no longer be made again." : "That can no longer be undone.", "not_found"), is = (k: Kept): boolean => k.id === id && !!k.undone === again;
  const kept = readKept((await getMany(ctx, [UNDO]))[UNDO]).find(is);
  if (!kept) throw gone;
  await write(ctx, { dishes: Object.keys(kept.before.dishes), days: kept.days, shopping: true, cooked: !!kept.before.cooked }, (s, all) => {
    const k = all.find(is);
    if (!k) throw gone;
    const was = copyOf(s), b = k.before, m = k.made;
    /** Without `made` a record goes back as it was, whatever became of it since. */
    const put = <T>(to: Record<string, T>, from: Records | undefined, left?: Records, one: (was: T | undefined, made: T | undefined, now: T | undefined) => T | undefined = valueBack): void => {
      for (const [key, v] of Object.entries(from ?? {})) { const next = left ? one((v ?? undefined) as T | undefined, (left[key] ?? undefined) as T | undefined, to[key]) : (v as T | null) ?? undefined; if (next === undefined) delete to[key]; else to[key] = next; }
    };
    const whole = <T>(old: T[], left: T[] | undefined, now: T[], max: number, key: (t: T) => string, name = key): T[] => {
      const all = left ? listBack(old, left, now, key, name) : old;
      if (all.length > max && all.length > now.length) throw refuse("There is no room to put it back. Take something off first.", "conflict");
      return all;
    };
    for (const [key, was] of Object.entries(k.after)) if (mark(s.dishes[key] ?? s.meals[key]) !== was) throw refuse("It was changed again since, so it was left as it is.", "conflict");
    put(s.dishes, b.dishes); put(s.meals, b.meals); put(s.shopping.lines, b.lines, m?.lines, lineBack); put(s.shopping.meals, b.shopped, m?.shopped); put(s.shopping.groups, b.groups, m?.groups); put(s.shopping.known, b.known, m?.known); put(s.cooked, b.cooked);
    if (b.basics) s.basics = whole(b.basics, m?.basics, s.basics, BASICS_MAX, flat);
    if (b.avoid) s.avoid = whole(b.avoid, m?.avoid, s.avoid, AVOID_MAX, flat);
    if (b.pantry) s.pantry = whole(b.pantry, m?.pantry, s.pantry, PANTRY_MAX, (t) => t.id, (t) => flat(t.name));
    return { undo: all.map((x) => (x === k ? { ...keep(id, k.at, was, s), ...(again ? {} : { undone: true as const }) } : x)) };
  });
}

// ------------------------------------------------------------------ writing

function check(s: State, was: State): void {
  if (s.rows.size > LIMITS.dishes && s.rows.size > was.rows.size) throw refuse(`A cookbook holds up to ${LIMITS.dishes} dishes. Delete one you do not cook any more.`, "conflict");
  if (linesOf(s.shopping).length > LINES_MAX && linesOf(s.shopping).length > linesOf(was.shopping).length) throw refuse(`The shopping list holds up to ${LINES_MAX} things. Clear what is ticked first.`, "conflict");
}

/** Reads, works, and writes in one step. `work` may run again, so it must not keep anything outside. */
async function write<T>(ctx: WorkerCtx, want: Want, work: (s: State, kept: Kept[]) => T & { undo?: Kept[] }): Promise<T> {
  const keys = [...keysFor(want), UNDO];
  for (let i = 0; i < TRIES; i++) {
    const values = await getMany(ctx, keys), was = stateOf(values), s = stateOf(values), kept = readKept(values[UNDO]);
    for (const key of want.beside ?? []) if (Object.hasOwn(values, key)) s.beside[key] = values[key];
    const out = work(s, kept);
    for (const [id, d] of Object.entries(s.dishes)) if (!same(d, was.dishes[id])) s.rows.set(id, rowOf(d));
    // A dish that is there and cannot be read was not taken off the shelf: it stays, and is not written over.
    const unread = new Set((want.dishes ?? []).filter((id) => values[DISH + id] !== undefined && values[DISH + id] !== null && !was.dishes[id]));
    for (const id of want.dishes ?? []) if (!s.dishes[id] && !unread.has(id)) s.rows.delete(id);
    check(s, was);

    const entries: Values = {}, deleteKeys: string[] = [];
    const set = (key: string, value: unknown): void => { if (!same(values[key], value)) entries[key] = value; };
    if (!same([...was.rows.values()], [...s.rows.values()])) set(SHELF, { v: 1, ...beside(values[SHELF], ["rows"]), rows: [...odd(values[SHELF], "rows", "Your list of dishes", (r) => readRow(r) !== null).filter((r) => !(isObj(r) && s.rows.has(String(r.id)))), ...rowsOver(listIn(values[SHELF], "rows") ?? [], (id) => was.rows.get(id), [...s.rows.values()])] });
    for (const id of new Set([...(want.dishes ?? []), ...Object.keys(s.dishes)])) { const d = s.dishes[id]; if (unread.has(id)) { if (d) throw unreadable(d.name); } else if (d) set(DISH + id, over(values[DISH + id], was.dishes[id], d)); else if (Object.hasOwn(values, DISH + id)) deleteKeys.push(DISH + id); }
    // Of every month read: a meal that goes to another month takes along what is not known here.
    const planned = Object.keys(values).filter((k) => k.startsWith(PLAN)).flatMap((k) => listIn(values[k], "meals") ?? []);
    for (const month of new Set((want.days ?? []).map(monthOf))) {
      const now = inOrder(Object.values(s.meals).filter((m) => monthOf(m.date) === month)), kept = values[PLAN + month];
      if (!now.length && !listIn(kept, "meals")) continue;
      const meals = [...odd(kept, "meals", `What you planned for ${monthName(month)}`, (m) => readMeals({ meals: [m] }).some((x) => monthOf(x.date) === month)), ...rowsOver(planned, (id) => was.meals[id], now)];
      if (meals.length) set(PLAN + month, { v: 1, ...beside(kept, ["meals"]), meals }); else if (Object.hasOwn(values, PLAN + month)) deleteKeys.push(PLAN + month);
    }
    if (want.shopping && !same(was.shopping, s.shopping)) set(SHOPPING, { v: 1, ...beside(values[SHOPPING], ["lines", "meals", "groups", "known"]), lines: [...odd(values[SHOPPING], "lines", "Your shopping list", (l) => linesOf(readShopping({ lines: [l] })).length > 0), ...rowsOver(listIn(values[SHOPPING], "lines") ?? [], (id) => was.shopping.lines[id], linesOf(s.shopping))], meals: s.shopping.meals, groups: s.shopping.groups, ...knownKept(values[SHOPPING], s.shopping.known) });
    if (!same(was.basics, s.basics) && odd(values[BASICS], "items", "What you always have at home", () => true)) set(BASICS, { v: 1, items: s.basics });
    if (!same(was.avoid, s.avoid) && odd(values[AVOID], "items", "The foods you leave out", () => true)) set(AVOID, { v: 1, items: s.avoid });
    if (!same(was.pantry, s.pantry)) set(PANTRY, { v: 1, ...beside(values[PANTRY], ["items"]), items: [...odd(values[PANTRY], "items", "What you have at home", (t) => readThing(t) !== null), ...rowsOver(listIn(values[PANTRY], "items") ?? [], (id) => was.pantry.find((t) => t.id === id), s.pantry)] });
    if (want.cooked && !same(was.cooked, s.cooked)) set(COOKED, { v: 1, ...beside(values[COOKED], ["items"]), items: [...odd(values[COOKED], "items", "The days you cooked", (c) => readOne(c) !== null), ...rowsOver(listIn(values[COOKED], "items") ?? [], (id) => was.cooked[id], newestFirst(Object.values(s.cooked)).slice(0, COOKED_MAX))] });
    for (const key of want.beside ?? []) if (s.beside[key] !== undefined) set(key, s.beside[key]); else if (Object.hasOwn(values, key)) deleteKeys.push(key);
    if (out.undo) set(UNDO, { v: 1, items: out.undo });
    // A new dish has a key that was not read: it must still be free.
    const checks = Object.fromEntries([...new Set([...keys, ...Object.keys(entries)])].map((key) => [key, Object.hasOwn(values, key) ? { present: true, value: values[key] } : { present: false }]));
    const r = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { checks, entries, deleteKeys });
    if (r.swapped) return out;
  }
  throw refuse("Your cookbook was changed from another place at the same moment. Try again.", "conflict");
}

/** Makes a change that can be undone. Answers with what `work` made of it and the change's id, or no id when nothing changed.
 *  A small change with a way back of its own (a tick) is not remembered, so it does not push out the ones that need it. */
export async function change<T>(ctx: WorkerCtx, want: Want, work: (s: State) => T, remember = true): Promise<{ out: T; undo: string | null }> {
  const now = Date.now(), id = `u_${crypto.randomUUID().replaceAll("-", "").slice(0, 14)}`;
  const r = await write(ctx, want, (s, kept) => {
    const was = copyOf(s), out = work(s);
    const old = Object.entries(s.shopping.meals).filter(([, m]) => Date.parse(m.date) < now - SHOPPED_DAYS * 86_400_000);
    for (const [meal] of old) delete s.shopping.meals[meal];
    const k = keep(id, now, was, s), changed = [k.before.dishes, k.before.meals, k.before.lines, k.before.shopped, k.before.groups].some((x) => Object.keys(x).length) || !!k.before.known || !!k.before.basics || !!k.before.avoid || !!k.before.pantry || !!k.before.cooked;
    return { out, changed, ...(changed && remember ? { undo: trimmed([k, ...kept], now) } : {}) };
  });
  return { out: r.out, undo: r.changed && remember ? id : null };
}
/** The records as they are now. The rows are not needed: they follow from the dishes. */
const copyOf = (s: State): State => ({ ...s, dishes: { ...s.dishes }, meals: { ...s.meals }, basics: [...s.basics], avoid: [...s.avoid], pantry: [...s.pantry], cooked: { ...s.cooked }, shopping: { lines: { ...s.shopping.lines }, meals: { ...s.shopping.meals }, groups: { ...s.shopping.groups }, known: { ...s.shopping.known } } });
