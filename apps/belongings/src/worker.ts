import { type DatesInput, type DatesList, datesInRange, datesRefused, mayReadDates, parseDatesInput } from "@mini/sdk/dates";
import { isNotesActor, type KeptList, type KeptListInput } from "@mini/sdk/kept";
import { linkedItems, mineKey, whoAsksLinked, type LinkedItem } from "@mini/sdk/linked";
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { isStill, leftAs } from "@mini/sdk/undo";
import { currencyOf, guessCurrency, isCurrency } from "@mini/types/currencies";
import { dateText, daysBetween, isDay, localDay } from "./days";
import { entryProblem, morningOf as teamMorning, ROOM, type Value } from "./equipment";
import { thingDates } from "./forSchedule";
import { comingWidget, findScreen } from "./glances";
import { addPart, addPhoto, imports, PART_MAX, takeBackImport } from "./importRun";
import { insuranceList, type InsuranceList } from "./insurance";
import { FINEST } from "./money";
import type { GivenThing } from "./listFile";
import { keptList, NOTHING_KEPT } from "./kept";
import { type Bin, binKey, COVER, type Cover, type Cut, CUT, cutKey, isPhoto, type Photo, photoKey, THUMB_MAX, URL_MAX } from "./photos";
import { answerText, coming, countsOf, FILTERS, linkedFacts, placesOf, rowOf, search, summaryText, type Coming, type Counts, type Filter, type ThingRow } from "./rows";
import { keepMorning, morningOf, readReminded, reminder } from "./reminder";
import { readCopies, readHere } from "@mini/sdk/teamCopy";
import { type SharedList, sharedList, type TeamCopy, teamLinks } from "./teamGlance";
import {
  borrowersOf, compareNames, findByName, giveBack, lend, newThing, parsePast, PHOTOS_MAX, problem, readThing, THINGS_MAX, withFields, type LendFields, type PastLoan, type Thing, type ThingFields,
} from "./thing";

/** How to take a change back: one of these actions with its input (CONTRACT, "Undo from the bar"). The view's toast runs it too. */
export interface Undo { action: string; input: Record<string, unknown>; title: string }
export interface Changed { thing: ThingRow; undo?: Undo }
export interface ThingList { today: string; summary: string; currency: string; /** False while the currency is only a guess. */ decided: boolean; counts: Counts; things: ThingRow[]; places: string[]; /** Who something was lent to, whoever had something last first. */ people: string[]; deleted: number }
export interface Deleted { id: string; kind: "thing" | "photo"; name: string; when: string }
interface Which { id?: string; name?: string }
interface PhotoOf { id: string; photo: string }

export type Actions = {
  "belongings.search.v1": { input: { query?: string; place?: string; filter?: Filter; limit?: number }; output: { summary: string; currency: string; things: ThingRow[]; count: number; places: string[] } };
  "belongings.get.v1": { input: Which; output: { thing: ThingRow; answer: string; currency: string; pastLoans: PastLoan[] } };
  "belongings.coming.v1": { input: Record<string, never>; output: { today: string; coming: Coming[] } };
  "belongings.add.v1": { input: ThingFields; output: Changed };
  "belongings.update.v1": { input: ThingFields & { id: string; expected?: Record<string, unknown> }; output: Changed };
  "belongings.lend.v1": { input: Which & LendFields & { change?: boolean; expected?: Record<string, unknown> }; output: Changed };
  "belongings.returned.v1": { input: Which & { on?: string; mistake?: boolean; /** For a widget's button: the loan its row showed. */ loan?: { to: string; since: string } }; output: Changed };
  "belongings.gone.v1": { input: Which & { gone?: boolean; /** The undo's: since when it was gone. */ on?: string }; output: Changed };
  "belongings.delete.v1": { input: Which; output: { name: string; undo: Undo } };
  "belongings.insurance.v1": { input: Record<string, never>; output: InsuranceList & { currency: string } };
  "belongings.list.v1": { input: Record<string, never>; output: ThingList };
  "belongings.photo.add.v1": { input: { id: string; photo: string; thumb: string }; output: Changed & { photo: string } };
  "belongings.photo.first.v1": { input: PhotoOf & { /** The undo's: where it stood, counted from 0. */ at?: number }; output: Changed };
  "belongings.photo.remove.v1": { input: PhotoOf; output: Changed };
  "belongings.deleted.v1": { input: Record<string, never>; output: { deleted: Deleted[] } };
  "belongings.restore.v1": { input: { id: string }; output: { name: string; undo: Undo } };
  "belongings.deleted.clear.v1": { input: Record<string, never>; output: { cleared: number } };
  "belongings.import.v1": { input: { import?: string; name?: string; things: GivenThing[] }; output: { import?: string; /** The id each thing got, in the order given, or null for one that is there already. */ ids: (string | null)[]; undo?: Undo } };
  "belongings.import.photo.v1": { input: { import: string; id: string; photo: string; thumb: string }; output: { added: boolean } };
  "belongings.import.last.v1": { input: Record<string, never>; output: { last: { id: string; name: string; at: number; things: number } | null } };
  "belongings.import.undo.v1": { input: { import: string }; output: { removed: number; message: string } };
  "belongings.currency.set.v1": { input: { currency: string; expected?: Record<string, unknown> }; output: { currency: string; undo: Undo } };
  "belongings.kept.list.v1": { input: KeptListInput; output: KeptList };
  "belongings.dates.list.v1": { input: DatesInput; output: DatesList };
  "belongings.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "belongings.remind.v1": { input: Record<string, never>; output: { sent: boolean; text?: string } };
  "belongings.shared.v1": { input: { query?: string }; output: SharedList };
  "belongings.widget.coming.v1": { input: Record<string, never>; output: WidgetData };
  "belongings.launcher.find.v1": { input: { query?: string }; output: LauncherAnswer };
};

const THING = "thing:";
const MONEY = "money";
/** What the morning reminder said last (reminder.ts). */
const REMINDED = "reminded";
const APP = "dev.mini.belongings";
const BIN_DAYS = 30;
/** Keys in one step: under the host's limit of 500. */
const BATCH_KEYS = 400;
const TRIES = 5;

const today = () => localDay(Date.now());
const notThere = () => problem("That is not in the list any more.", "not_found");
const busy = () => problem("This is being changed somewhere else. Try again in a moment.", "conflict");
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const quoted = (name: string) => `“${name}”`;

const get = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key })).value;
async function prefix(ctx: WorkerCtx, at: string): Promise<{ key: string; value: unknown }[]> {
  return (await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: at, limit: 2000 })).entries;
}
const readAll = async (ctx: WorkerCtx): Promise<Thing[]> => (await prefix(ctx, THING)).flatMap((e) => readThing(e.value) ?? []);

/** The things that have a date or are lent, and how many there are in all. Most have neither, so a refresh costs next to nothing. */
/** What the team in front shares, as this device last read it. */
const sharedHere = (ctx: WorkerCtx, day: string) => readHere<Value>(ctx, ROOM, entryProblem, day);
/** Beside the person's own things. A copy that can not be read must not take those away. */
const besides = async (ctx: WorkerCtx, day: string): Promise<TeamCopy | null> => { const c = await sharedHere(ctx, day).catch(() => null); return c === "none" ? null : c; };
async function dated(ctx: WorkerCtx, day: string): Promise<{ rows: ThingRow[]; have: number }> {
  const all = await prefix(ctx, THING);
  return { rows: all.flatMap(({ value }) => { const v = value as Partial<Thing> | null; return v && (v.loan || v.returns || v.warranty) ? readThing(v) ?? [] : []; }).map((t) => rowOf(t, day)), have: all.length };
}

/** The worker's `Intl` speaks English only, so without a kept currency its time zone is the best hint it has. */
async function currencyIn(ctx: WorkerCtx): Promise<{ code: string; decided: boolean }> {
  const kept = (await get(ctx, MONEY)) as { currency?: unknown } | null;
  if (isCurrency(kept?.currency)) return { code: kept.currency, decided: true };
  try { return { code: guessCurrency([], new Intl.DateTimeFormat().resolvedOptions().timeZone), decided: false }; } catch { return { code: guessCurrency([], undefined), decided: false }; }
}

/** What changes together with a thing: its pictures, and what waits in the bin. */
interface Beside { entries?: Record<string, unknown>; deleteKeys?: string[] }

/** The one field of a stored thing, read by itself. */
const readField = (k: string, v: unknown): unknown => (readThing({ id: "x", name: "x", [k]: v }) as unknown as Record<string, unknown> | null)?.[k];
/** A changed thing as it is written over `kept`. What the change left alone stays as it stands there, whether or not it can be read,
 *  and so does one photo or loan that cannot be. When none of them can be, they are left as they are, and the person is told. */
function toStore(kept: unknown, before: Thing, after: Thing): Record<string, unknown> {
  const out: Record<string, unknown> = { ...after }, was = before as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(kept as Record<string, unknown>)) {
    if (v === undefined || v === null) continue;
    if (JSON.stringify(was[k]) === JSON.stringify(out[k])) out[k] = v;
    else if (k === "photos" || k === "past") {
      if (!Array.isArray(v)) throw problem(`${k === "photos" ? `The photos of ${quoted(before.name)}` : `Who had ${quoted(before.name)} before`} could not be read. Nothing was changed, and what was kept is still there. An update of Belongings, or a backup, may bring it back.`, "conflict");
      out[k] = [...after[k], ...v.filter((x) => !(readField(k, [x]) as unknown[]).length)];
    }
  }
  return out;
}

/** Changes one record as it is now. Someone else changing it in the same moment means reading it again, never overwriting them. */
async function change(ctx: WorkerCtx, id: unknown, make: (t: Thing) => Thing | Promise<[Thing, Beside]>): Promise<{ before: Thing; after: Thing }> {
  const key = THING + String(id);
  for (let i = 0; i < TRIES; i++) {
    const value = await get(ctx, key), before = readThing(value);
    if (!before) throw notThere();
    const made = await make(before);
    const [after, beside] = Array.isArray(made) ? made : [made, {}];
    const r = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks: { [key]: { present: true, value } }, entries: { ...beside.entries, [key]: toStore(value, before, after) }, deleteKeys: beside.deleteKeys ?? [] });
    if (r.swapped) return { before, after };
  }
  throw busy();
}

async function idOf(ctx: WorkerCtx, i: Which | undefined): Promise<string> {
  return typeof i?.id === "string" && i.id ? i.id : findByName(await readAll(ctx), i?.name).id;
}

// ---------------------------------------------------------------- pictures

/** The small picture of the list goes with the first photo. */
async function coverFor(ctx: WorkerCtx, before: Thing, photos: readonly string[], fresh?: { id: string; photo: Photo }): Promise<Beside> {
  const [first] = photos;
  if (first === before.photos[0]) return {};
  if (!first) return { deleteKeys: [COVER + before.id] };
  const photo = fresh?.id === first ? fresh.photo : ((await get(ctx, photoKey(before.id, first))) as Photo | null);
  return photo ? { entries: { [COVER + before.id]: { v: 1, photo: first, url: photo.thumb } satisfies Cover } } : {};
}

// ---------------------------------------------------------------- the bin

/** Deleted things and removed photos wait 30 days. A photo's own data stays under its key the whole time; only the note of it is here. */
async function readBin(ctx: WorkerCtx): Promise<{ things: Bin[]; cuts: Cut[] }> {
  const [things, cuts] = await Promise.all([prefix(ctx, binKey("")), prefix(ctx, CUT)]);
  return {
    things: things.flatMap((e) => { const v = e.value as Partial<Bin> | null, thing = readThing(v?.thing); return thing && isDay(v?.on) ? [{ v: 1, on: v.on, thing }] : []; }),
    cuts: cuts.flatMap((e) => { const v = e.value as Partial<Cut> | null; return v && isDay(v.on) && typeof v.thing === "string" && typeof v.photo === "string" ? [{ v: 1, on: v.on, thing: v.thing, photo: v.photo, name: String(v.name ?? ""), first: v.first === true, ...(Number.isInteger(v.at) && (v.at as number) >= 0 ? { at: v.at } : {}) }] : []; }),
  };
}

/** Deletes for good what `old` says is over, with every picture that belonged to it. */
async function empty(ctx: WorkerCtx, old: (on: string) => boolean): Promise<number> {
  const { things, cuts } = await readBin(ctx);
  const dead = things.filter((b) => old(b.on)), gone = new Set(dead.map((b) => b.thing.id));
  const over = cuts.filter((c) => old(c.on) || gone.has(c.thing));
  const keys = [
    ...dead.flatMap(({ thing }) => [binKey(thing.id), COVER + thing.id, ...thing.photos.map((p) => photoKey(thing.id, p))]),
    ...over.flatMap((c) => [cutKey(c.photo), photoKey(c.thing, c.photo)]),
  ];
  for (let i = 0; i < keys.length; i += BATCH_KEYS) await ctx.cap("storage.kv", "deleteMany", { keys: keys.slice(i, i + BATCH_KEYS) });
  return dead.length + over.length;
}
const sweep = (ctx: WorkerCtx) => { const day = today(); return empty(ctx, (on) => daysBetween(on, day) > BIN_DAYS); };

// ---------------------------------------------------------------- undo

/** The fields a change named, as they were. */
function fieldsBefore(before: Thing, input: ThingFields, day: string): ThingFields {
  const r = rowOf(before, day), returns = before.returns ?? {}, warranty = before.warranty ?? {};
  const was: Record<string, unknown> = {};
  for (const k of ["name", "place", "maker", "model", "serial", "notes", "bought", "from"] as const) if (input[k] !== undefined) was[k] = r[k] ?? "";
  if (input.price !== undefined) was.price = r.price ?? 0;
  if (input.returnDays !== undefined || input.returnUntil !== undefined) Object.assign(was, "on" in returns ? { returnUntil: returns.on } : { returnDays: r.returnDays ?? 0 });
  if (input.warrantyMonths !== undefined || input.warrantyUntil !== undefined) Object.assign(was, "on" in warranty ? { warrantyUntil: warranty.on } : { warrantyMonths: r.warrantyMonths ?? 0 });
  return was;
}

/** An undo leaves alone what was changed again since. */
function asLeft(t: Thing, expected: unknown, now: object): void {
  if (!isStill(expected, now)) throw problem(`${quoted(t.name)} was changed again since, so it was left as it is.`, "conflict");
}

export default defineWorker<Actions>({
  async "belongings.search.v1"(input, ctx) {
    // An agent may write null for what it leaves out, and that reaches here.
    const query = input?.query ?? undefined, place = input?.place ?? undefined, filter = input?.filter ?? undefined, limit = input?.limit ?? 50;
    if (filter !== undefined && !FILTERS.includes(filter)) throw problem("“filter” is warranty, lent, returnable or gone.");
    const day = today(), [all, { code }] = await Promise.all([readAll(ctx), currencyIn(ctx)]);
    const rows = all.map((t) => rowOf(t, day)).sort(compareNames), found = search(rows, { query, place, filter });
    return { summary: summaryText(countsOf(rows)), currency: code, things: found.slice(0, Math.min(200, Math.max(1, Math.floor(limit)))), count: found.length, places: placesOf(rows) };
  },

  async "belongings.get.v1"(input, ctx) {
    const day = today(), { code } = await currencyIn(ctx);
    const thing = input?.id ? readThing(await get(ctx, THING + input.id)) : findByName(await readAll(ctx), input?.name);
    if (!thing) throw notThere();
    const row = rowOf(thing, day);
    return { thing: row, answer: answerText(row, thing.past, day, code), currency: code, pastLoans: [...thing.past].reverse() };
  },

  async "belongings.coming.v1"(_input, ctx) {
    const day = today();
    return { today: day, coming: coming((await readAll(ctx)).map((t) => rowOf(t, day)), day) };
  },

  async "belongings.add.v1"(input, ctx) {
    const day = today(), { code } = await currencyIn(ctx);
    const thing = newThing(newId(), input ?? {}, day, code);
    const { keys } = await ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix: THING });
    if (keys.length >= THINGS_MAX) throw problem(`Belongings holds up to ${THINGS_MAX} things. Delete some you no longer need first.`, "conflict");
    await ctx.cap("storage.kv", "set", { key: THING + thing.id, value: thing });
    await sweep(ctx);
    return { thing: rowOf(thing, day), undo: { action: "belongings.delete.v1", input: { id: thing.id }, title: `Remove ${quoted(thing.name)} again` } };
  },

  async "belongings.update.v1"(input, ctx) {
    const day = today(), { id, expected, ...fields } = input ?? {}, { code } = await currencyIn(ctx);
    const { before, after } = await change(ctx, id, (t) => { asLeft(t, expected, fieldsBefore(t, fields, day)); return withFields(t, fields, day, expected === undefined ? code : FINEST); });
    return { thing: rowOf(after, day), undo: { action: "belongings.update.v1", input: { id, ...fieldsBefore(before, fields, day), expected: leftAs(fieldsBefore(after, fields, day)) }, title: `Change ${quoted(before.name)} back` } };
  },

  async "belongings.lend.v1"(input, ctx) {
    const day = today();
    const { before, after } = await change(ctx, await idOf(ctx, input), (t) => { asLeft(t, input.expected, t.loan ?? {}); return lend(t, input, input.change === true, day, input.expected !== undefined && !t.loan); });
    const { id, name, loan } = after;
    return {
      thing: rowOf(after, day),
      undo: before.loan ? { action: "belongings.lend.v1", input: { id, back: "", ...before.loan, change: true, expected: { ...loan } }, title: `Change the loan of ${quoted(name)} back` }
        // Going on with the last loan is taken back by saying again when it ended.
        : after.past.length < before.past.length ? { action: "belongings.returned.v1", input: { id, on: before.past[before.past.length - 1]?.returned }, title: `${quoted(name)} is back after all` }
        : { action: "belongings.returned.v1", input: { id, mistake: true, ...(loan ? { loan: { to: loan.to, since: loan.since } } : {}) }, title: `${quoted(name)} was not lent to ${loan?.to}` },
    };
  },

  async "belongings.returned.v1"(input, ctx) {
    const day = today();
    const { before, after } = await change(ctx, await idOf(ctx, input), (t) => {
      const shown = input.loan;
      if (shown && t.loan && (t.loan.to !== shown.to || t.loan.since !== shown.since)) throw problem(`${quoted(t.name)} was lent out again since, so it stays lent.`, "conflict");
      return giveBack(t, input.on, input.mistake === true, day);
    });
    return { thing: rowOf(after, day), undo: { action: "belongings.lend.v1", input: { id: after.id, ...before.loan, expected: { to: null } }, title: `${quoted(after.name)} is still lent to ${before.loan?.to}` } };
  },

  async "belongings.gone.v1"(input, ctx) {
    const day = today(), gone = input?.gone !== false, on = input?.on === undefined ? day : parsePast(input.on, day, "the day it went");
    const { before, after } = await change(ctx, await idOf(ctx, input), (t) => { const { gone: was, ...rest } = t; return gone ? { ...rest, gone: was ?? on } : rest; });
    return {
      thing: rowOf(after, day),
      ...(!!before.gone === gone ? {} : { undo: { action: "belongings.gone.v1", input: { id: after.id, gone: !gone, ...(gone ? {} : { on: before.gone }) }, title: gone ? `You still have ${quoted(after.name)}` : `${quoted(after.name)} is sold or gone` } }),
    };
  },

  async "belongings.delete.v1"(input, ctx) {
    const id = await idOf(ctx, input), value = await get(ctx, THING + id), thing = readThing(value);
    if (!thing) throw notThere();
    await sweep(ctx);
    // In one step: a thing is never in neither place. Its pictures stay where they are until the bin is emptied.
    const { swapped } = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks: { [THING + id]: { present: true, value } }, entries: { [binKey(id)]: { v: 1, on: today(), thing: value } }, deleteKeys: [THING + id] });
    if (!swapped) throw busy();
    return { name: thing.name, undo: { action: "belongings.restore.v1", input: { id }, title: `Bring back ${quoted(thing.name)}` } };
  },

  async "belongings.insurance.v1"(_input, ctx) {
    const [all, { code }] = await Promise.all([readAll(ctx), currencyIn(ctx)]);
    return { currency: code, ...insuranceList(all, code, today()) };
  },

  async "belongings.list.v1"(_input, ctx) {
    const day = today();
    const [all, money, ...bins] = await Promise.all([readAll(ctx), currencyIn(ctx), ...[binKey(""), CUT].map((p) => ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix: p }))]);
    const things = all.map((t) => rowOf(t, day)).sort(compareNames), counts = countsOf(things);
    return { today: day, summary: summaryText(counts), currency: money.code, decided: money.decided, counts, things, places: placesOf(things), people: borrowersOf(all), deleted: bins.reduce((n, b) => n + b.keys.length, 0) };
  },

  async "belongings.photo.add.v1"(input, ctx) {
    const { photo: url, thumb } = input ?? {}, day = today();
    if (!isPhoto(url, URL_MAX)) throw problem("Give the photo as a JPEG picture under 350 KB.");
    if (!isPhoto(thumb, THUMB_MAX)) throw problem("Give the small picture as a JPEG under 8 KB.");
    const id = newId(), photo: Photo = { v: 1, url, thumb };
    const { after } = await change(ctx, input.id, async (t) => {
      if (t.photos.length >= PHOTOS_MAX) throw problem(`${quoted(t.name)} has ${PHOTOS_MAX} photos, the most it can hold. Remove one first.`, "conflict");
      const photos = [...t.photos, id], cover = await coverFor(ctx, t, photos, { id, photo });
      return [{ ...t, photos }, { entries: { ...cover.entries, [photoKey(t.id, id)]: photo } }];
    });
    return { thing: rowOf(after, day), photo: id, undo: { action: "belongings.photo.remove.v1", input: { id: after.id, photo: id }, title: `Remove the photo of ${quoted(after.name)}` } };
  },

  async "belongings.photo.first.v1"(input, ctx) {
    const { before, after } = await change(ctx, input?.id, async (t) => {
      if (!t.photos.includes(input.photo)) throw problem("That photo is not there any more.", "not_found");
      const others = t.photos.filter((p) => p !== input.photo), at = Number.isInteger(input.at) && Number(input.at) > 0 ? Number(input.at) : 0, photos = [...others.slice(0, at), input.photo, ...others.slice(at)];
      return [{ ...t, photos }, await coverFor(ctx, t, photos)];
    });
    return { thing: rowOf(after, today()), undo: { action: "belongings.photo.first.v1", input: { id: after.id, photo: input.photo, at: before.photos.indexOf(input.photo) }, title: `Show the photo of ${quoted(after.name)} from before` } };
  },

  async "belongings.photo.remove.v1"(input, ctx) {
    const day = today();
    await sweep(ctx);
    const { after } = await change(ctx, input?.id, async (t) => {
      const at = t.photos.indexOf(input.photo);
      if (at < 0) throw problem("That photo is not there any more.", "not_found");
      const photos = t.photos.filter((p) => p !== input.photo), cover = await coverFor(ctx, t, photos);
      return [{ ...t, photos }, { ...cover, entries: { ...cover.entries, [cutKey(input.photo)]: { v: 1, on: day, thing: t.id, photo: input.photo, name: t.name, first: at === 0, at } satisfies Cut } }];
    });
    return { thing: rowOf(after, day), undo: { action: "belongings.restore.v1", input: { id: input.photo }, title: `Bring back the photo of ${quoted(after.name)}` } };
  },

  async "belongings.deleted.v1"(_input, ctx) {
    const day = today(), { things, cuts } = await readBin(ctx);
    const when = (on: string) => (on === day ? "Deleted today" : `Deleted ${dateText(on, day)}`);
    const all = [
      ...things.map((b) => ({ on: b.on, id: b.thing.id, kind: "thing" as const, name: b.thing.name })),
      ...cuts.map((c) => ({ on: c.on, id: c.photo, kind: "photo" as const, name: c.name })),
    ].sort((a, b) => (a.on === b.on ? compareNames(a, b) : a.on < b.on ? 1 : -1));
    return { deleted: all.map(({ on, ...d }) => ({ ...d, when: when(on) })) };
  },

  async "belongings.restore.v1"(input, ctx) {
    const { things, cuts } = await readBin(ctx);
    const thing = things.find((b) => b.thing.id === input?.id)?.thing, cut = cuts.find((c) => c.photo === input?.id);
    if (thing) {
      const kept = (await get(ctx, binKey(thing.id))) as Bin | null;
      await ctx.cap("storage.kv", "compareExchangeMany", { checks: {}, entries: { [THING + thing.id]: kept?.thing ?? thing }, deleteKeys: [binKey(thing.id)] });
      return { name: thing.name, undo: { action: "belongings.delete.v1", input: { id: thing.id }, title: `Delete ${quoted(thing.name)} again` } };
    }
    if (!cut) throw problem("That was deleted for good, or is already back.", "not_found");
    if (things.some((b) => b.thing.id === cut.thing)) throw problem(`Bring back ${quoted(cut.name)} first, then its photo.`, "conflict");
    const { after } = await change(ctx, cut.thing, async (t) => {
      if (t.photos.length >= PHOTOS_MAX) throw problem(`${quoted(t.name)} has ${PHOTOS_MAX} photos, the most it can hold. Remove one first.`, "conflict");
      const at = cut.first ? 0 : cut.at ?? t.photos.length, photos = [...t.photos.slice(0, at), cut.photo, ...t.photos.slice(at)];
      return [{ ...t, photos }, { ...await coverFor(ctx, t, photos), deleteKeys: [cutKey(cut.photo)] }];
    });
    return { name: after.name, undo: { action: "belongings.photo.remove.v1", input: { id: after.id, photo: cut.photo }, title: `Remove the photo of ${quoted(after.name)} again` } };
  },

  async "belongings.deleted.clear.v1"(_input, ctx) {
    return { cleared: await empty(ctx, () => true) };
  },

  async "belongings.import.v1"(input, ctx) {
    const things: unknown = input?.things;
    if (!Array.isArray(things) || !things.length || things.length > PART_MAX) throw problem(`Import 1 to ${PART_MAX} things at a time.`);
    const name = (typeof input.name === "string" ? input.name.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, 120) : "") || "a file";
    const [all, { code }] = await Promise.all([readAll(ctx), currencyIn(ctx)]);
    const { id, ids } = await addPart(ctx, { import: input.import, name, things, all, day: today(), currency: code, newId });
    return { ids, ...(id ? { import: id, undo: { action: "belongings.import.undo.v1", input: { import: id }, title: `Take back the things from ${name}`.slice(0, 80) } } : {}) };
  },

  async "belongings.import.photo.v1"(input, ctx) {
    await addPhoto(ctx, input ?? {}, newId());
    return { added: true };
  },

  async "belongings.import.last.v1"(_input, ctx) {
    const [last] = await imports(ctx);
    return { last: last ? { id: last.id, name: last.name, at: last.at, things: last.things.length } : null };
  },

  async "belongings.import.undo.v1"(input, ctx) { return takeBackImport(ctx, input?.import); },

  async "belongings.currency.set.v1"(input, ctx) {
    const code = typeof input?.currency === "string" ? input.currency.trim().toUpperCase() : "";
    if (!isCurrency(code)) throw problem("Give the currency as its three letters, like INR, EUR or USD.");
    const was = await currencyIn(ctx);
    if (!isStill(input?.expected, { currency: was.code })) throw problem("The currency was changed again since, so it was left as it is.", "conflict");
    await ctx.cap("storage.kv", "set", { key: MONEY, value: { v: 1, currency: code } });
    return { currency: code, undo: { action: "belongings.currency.set.v1", input: { currency: was.code, expected: { currency: code } }, title: `Use ${currencyOf(was.code).name} again` } };
  },

  async "belongings.kept.list.v1"(input, ctx) {
    if (!isNotesActor(ctx.actor, ctx.task)) return NOTHING_KEPT;
    const day = today();
    return keptList((await readAll(ctx)).map((t) => rowOf(t, day)), input ?? {}, day);
  },

  // The person's own things alone, never what a team shares: those days are the team's.
  async "belongings.dates.list.v1"(input, ctx) {
    if (!mayReadDates(ctx.actor, ctx.task)) throw datesRefused();
    const range = parseDatesInput(input), day = today();
    return { icon: "box", dates: datesInRange(thingDates((await readAll(ctx)).map((t) => rowOf(t, day)), day), range) };
  },

  // By name and place, never a price or a serial number: the list it is shown in may be on a shared screen.
  async "belongings.linked.items.v1"(input, ctx) {
    whoAsksLinked(ctx.actor, ctx.task);
    const day = today(), [all, team] = await Promise.all([readAll(ctx), besides(ctx, day)]);
    const own = all.sort(compareNames).map((t) => ({ key: mineKey(t.id), title: t.name, kind: "Belonging", ...(t.place ? { detail: t.place } : {}), ...linkedFacts(rowOf(t, day), day) }));
    return linkedItems(input, [...own, ...(team ? teamLinks(team, day) : [])]);
  },

  async "belongings.remind.v1"(_input, ctx) {
    if (ctx.actor.kind !== "app" || ctx.actor.appId !== APP || ctx.task) throw problem("Only Belongings itself can send its morning reminder.", "forbidden");
    const m = morningOf(ctx.settings), now = new Date();
    await keepMorning(ctx.cap, m);
    // A run missed yesterday and caught up in the small hours, or one set before a clock change, waits for its own time today.
    if (!m.on || `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}` < m.at) return { sent: false };
    // What the team's list says must not keep the person from hearing about their own things.
    const day = today(), [was, { rows }, teams] = await Promise.all([get(ctx, REMINDED), dated(ctx, day), readCopies<Value>(ctx, ROOM, entryProblem, day).catch(() => [])]);
    const due = reminder(rows, readReminded(was), day, teams.map((t) => teamMorning(t.entries, t.me, day)));
    if (!due) return { sent: false };
    await ctx.cap("storage.kv", "set", { key: REMINDED, value: due.told });
    // A notice that could not be shown was not said: the next run may.
    try { await ctx.cap("notify", "toast", { text: due.text, deliver: true, view: { viewId: "main" } }); } catch (e) { await ctx.cap("storage.kv", "set", { key: REMINDED, value: was ?? null }); throw e; }
    return { sent: true, text: due.text };
  },

  async "belongings.shared.v1"(input, ctx) {
    const day = today();
    return sharedList(await sharedHere(ctx, day), typeof input?.query === "string" ? input.query : "", day);
  },

  async "belongings.widget.coming.v1"(_input, ctx) {
    const day = today(), [{ rows, have }, team] = await Promise.all([dated(ctx, day), besides(ctx, day)]);
    return comingWidget(rows, have, day, team);
  },

  async "belongings.launcher.find.v1"(input, ctx) {
    const day = today(), [all, { code }, team] = await Promise.all([readAll(ctx), currencyIn(ctx), besides(ctx, day)]);
    return findScreen(all.map((t) => rowOf(t, day)), input?.query ?? "", day, code, team);
  },
});
