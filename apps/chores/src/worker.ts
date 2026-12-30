import { type DatesInput, type DatesList, datesInRange, datesRefused, mayReadDates, parseDatesInput } from "@mini/sdk/dates";
import { linkedItems, mineKey, whoAsksLinked, type LinkedItem } from "@mini/sdk/linked";
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { isStill, leftAs } from "@mini/sdk/undo";
import {
  changeEntry, CHORES_MAX, compareRows, findByName, lastSentence, markDone, nameTaken, newChore, parseLater, parseNote, parsePast, problem, putOffTo, readChore, reminderText, removeEntry, rowOf, summaryText, withFields,
  type Chore, type ChoreFields, type ChoreRow, type PutOff, type PutOffBy,
} from "./core";
import { capital, dateText, daysBetween, isDay, localDay, rhythmText } from "./days";
import { type FileActions, fileActions } from "./fileActions";
import { doneScreen, dueWidget, findScreen } from "./glances";
import { choreDates } from "./forSchedule";
import { type Year, yearOf } from "./year";
import { remind } from "./remind";
import { entryProblem, MOVED, ROOM, type SharedValue, waitingFor } from "./shared";
import { readCopies, readHere } from "@mini/sdk/teamCopy";
import { type TeamChores, type TeamCopy, teamDates, teamLinks, teamList } from "./teamGlance";

/** How to take a change back: one of these actions with its input (CONTRACT, "Undo from the bar"). The view's toast runs it too. */
export interface Undo { action: string; input: Record<string, unknown>; title: string }
export interface Entry { date: string; note?: string }
export interface Changed { chore: ChoreRow; undo?: Undo }
/** `undo: null`: it was so already, and there is nothing to take back (a second press on a widget's button). */
export interface MayChange { chore: ChoreRow; undo: Undo | null }
export interface ChoreList { today: string; summary: string; due: number; soon: number; chores: ChoreRow[]; places: string[]; deleted: number }
interface Which { id?: string; name?: string }
type AddInput = ChoreFields & { lastDone?: string };

export type Actions = FileActions & {
  "chores.list.v1": { input: { filter?: "due" | "soon" | "all"; place?: string }; output: ChoreList };
  "chores.team.v1": { input: Record<string, never>; output: TeamChores };
  "chores.last.v1": { input: Which & { limit?: number }; output: { chore: ChoreRow; answer: string; history: Entry[]; total: number } };
  "chores.year.v1": { input: Which & { year?: number }; output: Year };
  "chores.done.v1": { input: Which & { date?: string; note?: string }; output: MayChange & { date: string; already: boolean } };
  "chores.add.v1": { input: AddInput; output: Changed };
  "chores.addmany.v1": { input: { chores: AddInput[] }; output: { added: ChoreRow[]; skipped: string[]; undo?: Undo } };
  "chores.update.v1": { input: ChoreFields & { id: string; paused?: boolean; expected?: Record<string, unknown> }; output: Changed };
  "chores.putoff.v1": { input: Which & { by?: PutOffBy; to?: string; clear?: boolean; /** The undo's: what it was put off to before, and what it is put off to now. */ back?: { was: PutOff | null; now: string | null } }; output: MayChange };
  "chores.entry.update.v1": { input: { id: string; date: string; to?: string; note?: string; expected?: Record<string, unknown>; /** The undo's: the day the putting off counted from before, and the one it counts from now. */ back?: { from: string | null; now: string | null } }; output: Changed };
  "chores.entry.remove.v1": { input: { id: string; date: string }; output: Changed };
  "chores.delete.v1": { input: Which & { ids?: string[] }; output: { deleted: { id: string; name: string }[]; undo: Undo } };
  "chores.restore.v1": { input: Which & { ids?: string[] }; output: { restored: { id: string; name: string }[]; undo: Undo } };
  "chores.deleted.v1": { input: Record<string, never>; output: { chores: { id: string; name: string; when: string }[] } };
  "chores.dates.list.v1": { input: DatesInput; output: DatesList };
  "chores.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "chores.remind.v1": { input: Record<string, never>; output: { sent: boolean } };
  "chores.widget.due.v1": { input: Record<string, never>; output: WidgetData };
  "chores.launcher.done.v1": { input: { query?: string }; output: LauncherAnswer };
  "chores.launcher.find.v1": { input: { query?: string }; output: LauncherAnswer };
};

const KEY = "chore:";
/** A deleted chore waits here, history and all, so it can come back. */
const GONE = "gone:";
const GONE_DAYS = 30;
const GONE_MAX = 50;
const BATCH_MAX = 50;
/** `kept`: the chore as it is stored. */
const CHORE_STATE = { due: { label: "Due", tone: "warn" }, soon: { label: "Soon", tone: "progress" }, later: { label: "Later" }, paused: { label: "Paused" } } as const;
interface Gone { on: string; chore: Chore; kept: unknown }

const today = () => localDay(Date.now());
const notThere = () => problem("That chore is not there any more.", "not_found");
const newId = (n = 0) => `${Date.now().toString(36)}${n.toString(36).padStart(2, "0")}${Math.random().toString(36).slice(2, 6)}`;

async function prefix(ctx: WorkerCtx, at: string): Promise<{ key: string; value: unknown }[]> {
  return (await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: at, limit: 2000 })).entries;
}
const readAll = async (ctx: WorkerCtx): Promise<Chore[]> => (await prefix(ctx, KEY)).flatMap((e) => readChore(e.value) ?? []);
/** A changed chore as it is written over `kept`. What the change left alone stays as it stands there, whether or not it can be read,
 *  and so does a day or a note that cannot be. When none of the days can be, they are left as they are, and the person is told. */
function toStore(kept: unknown, before: Chore, after: Chore): Record<string, unknown> {
  const out: Record<string, unknown> = { ...after }, was = before as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(kept as Record<string, unknown>)) {
    if (v === undefined || v === null) continue;
    if (JSON.stringify(was[k]) === JSON.stringify(out[k])) out[k] = v;
    else if (k === "log" && Array.isArray(v)) out.log = [...v.filter((d) => !before.log.includes(d)), ...after.log];
    else if (k === "logNotes" && typeof v === "object" && !Array.isArray(v)) out.logNotes = { ...Object.fromEntries(Object.entries(v).filter(([, n]) => typeof n !== "string")), ...after.logNotes };
    else if (k === "log" || k === "logNotes") throw problem(`When you did “${before.name}” could not be read. Nothing was changed, and what was kept is still there. An update of Chores, or a backup, may bring it back.`, "conflict");
  }
  return out;
}
async function readGone(ctx: WorkerCtx): Promise<Gone[]> {
  return (await prefix(ctx, GONE)).flatMap((e) => {
    const v = e.value as Partial<Gone> | null, chore = readChore(v?.chore);
    return chore && isDay(v?.on) ? [{ on: v.on, chore, kept: v?.chore }] : [];
  });
}

/** The shared chores of the team in front, as this device last read them. */
const teamHere = (ctx: WorkerCtx, day: string) => readHere<SharedValue>(ctx, ROOM, entryProblem, day);
/** The same for the widget and the launcher, where nothing said of the team may keep the person from their own chores. */
const besides = async (ctx: WorkerCtx, day: string): Promise<TeamCopy | null> => { const c = await teamHere(ctx, day).catch(() => null); return c === "none" ? null : c; };

async function idOf(ctx: WorkerCtx, i: Which): Promise<string> {
  if (typeof i.id === "string" && i.id) return i.id;
  if (typeof i.name !== "string") throw problem("Say which chore, by its name.");
  return findByName(await readAll(ctx), i.name).id;
}

/** Changes one record as it is now. Someone else changing it in the same moment means reading it again, never overwriting them. */
async function change(ctx: WorkerCtx, id: string, make: (c: Chore) => Chore): Promise<{ before: Chore; after: Chore }> {
  const key = KEY + id;
  for (let i = 0; i < 5; i++) {
    const { value } = await ctx.cap<{ value: unknown }>("storage.kv", "get", { key });
    const before = readChore(value);
    if (!before) throw notThere();
    const after = make(before);
    if (after === before) return { before, after };
    const r = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchange", { key, expected: { present: true, value }, replacement: { present: true, value: toStore(value, before, after) } });
    if (r.swapped) return { before, after };
  }
  throw problem("This chore is being changed somewhere else. Try again in a moment.", "conflict");
}

/** Writes and removals that happen together or not at all: a chore is never in neither place. */
const batch = async (ctx: WorkerCtx, entries: Record<string, unknown>, deleteKeys: string[] = [], checks: Record<string, unknown> = {}): Promise<boolean> =>
  (await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks, entries, deleteKeys })).swapped;
/** Moves chores as they are now. One that was marked done in the same moment is read again, so that is not lost. */
async function moving<T>(work: () => Promise<T | null>): Promise<T> {
  for (let i = 0; i < 5; i++) { const out = await work(); if (out) return out; }
  throw problem("Your chores are being changed somewhere else. Try again in a moment.", "conflict");
}

const undoAdd = (added: readonly Chore[]): Undo => ({
  action: "chores.delete.v1", input: { ids: added.map((c) => c.id) }, title: added.length === 1 && added[0] ? `Remove “${added[0].name}” again` : `Remove these ${added.length} chores again`,
});

/** The chores an input names: by `ids`, else one by `id` or `name`. */
function pick(all: readonly Chore[], i: Which & { ids?: string[] }): Chore[] {
  if (i.ids === undefined && i.id === undefined) return [findByName(all, i.name ?? "")];
  const ids = i.ids ?? [i.id];
  if (!Array.isArray(ids) || !ids.length || ids.length > BATCH_MAX) throw problem(`Give from 1 to ${BATCH_MAX} chores at a time.`);
  const found = all.filter((c) => ids.includes(c.id));
  if (!found.length) throw notThere();
  return found;
}
const named = (chores: readonly Chore[]) => chores.map((c) => ({ id: c.id, name: c.name }));
const nameList = (chores: readonly Chore[]) => (chores.length === 1 && chores[0] ? `“${chores[0].name}”` : `${chores.length} chores`);

function full(have: number, adding: number): void {
  if (have + adding > CHORES_MAX) throw problem(`Chores holds at most ${CHORES_MAX}. Delete some you no longer need first.`, "conflict");
}

export default defineWorker<Actions>({
  async "chores.list.v1"(input, ctx) {
    const day = today();
    const [all, gone] = await Promise.all([readAll(ctx), ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix: GONE })]);
    const rows = all.map((c) => rowOf(c, day)).sort(compareRows);
    const { place } = input ?? {}, filter = input?.filter || "all";
    if (!["due", "soon", "all"].includes(filter)) throw problem("“filter” is due, soon or all.");
    const wanted = place?.trim().toLowerCase();
    return {
      today: day, summary: summaryText(rows, day),
      due: rows.filter((r) => r.status === "due").length, soon: rows.filter((r) => r.status === "soon").length,
      chores: rows.filter((r) => (filter === "all" || r.status === "due" || (filter === "soon" && r.status === "soon")) && (!wanted || r.place?.toLowerCase() === wanted)),
      places: [...new Map(rows.flatMap((r) => (r.place ? [[r.place.toLowerCase(), r.place] as const] : []))).values()].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1)),
      deleted: gone.keys.length,
    };
  },

  async "chores.team.v1"(_input, ctx) {
    const day = today();
    return teamList(await teamHere(ctx, day), day);
  },

  async "chores.last.v1"(input, ctx) {
    const day = today();
    const chore = input?.id ? readChore((await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: KEY + input.id })).value) : findByName(await readAll(ctx), input?.name ?? "");
    if (!chore) throw notThere();
    const row = rowOf(chore, day);
    const limit = Math.max(1, Math.floor(input.limit ?? 5));
    const history = chore.log.slice(-limit).reverse().map((date) => ({ date, ...(chore.logNotes[date] ? { note: chore.logNotes[date] } : {}) }));
    return { chore: row, answer: lastSentence(row, day), history, total: chore.log.length };
  },

  // One read for all of them, paused ones too: what was done stays done.
  async "chores.year.v1"(input, ctx) {
    const { id, name, year } = input ?? {};
    if (year !== undefined && !(Number.isInteger(year) && year >= 1900 && year < 2200)) throw problem("Give the year in four digits, like 2026.");
    const all = await readAll(ctx);
    return yearOf(id === undefined && name === undefined ? all : pick(all, { id, name }), today(), (c) => rhythmText(c.every, c.unit), year);
  },

  async "chores.done.v1"(input, ctx) {
    const day = today(), date = input?.date ? parsePast(input.date, day) : day, note = parseNote(input?.note);
    const { before, after } = await change(ctx, await idOf(ctx, input ?? {}), (c) => markDone(c, date, note).chore);
    const already = before.log.includes(date), noted = already && after !== before;
    return {
      chore: rowOf(after, day), date, already,
      undo: noted ? { action: "chores.entry.update.v1", input: { id: after.id, date, to: date, note: "", expected: leftAs({ note: after.logNotes[date] ?? "" }) }, title: `Take the note off “${after.name}” again` }
        : already ? null : { action: "chores.entry.remove.v1", input: { id: after.id, date }, title: `Take back “${after.name}” done ${date === day ? "today" : `on ${dateText(date, day)}`}` },
    };
  },

  async "chores.add.v1"(input, ctx) {
    const day = today(), all = await readAll(ctx);
    const chore = newChore(newId(), input ?? {}, day);
    if (nameTaken(all, chore.name)) throw problem(`You already have a chore called “${chore.name}”.`, "conflict");
    full(all.length, 1);
    await ctx.cap("storage.kv", "set", { key: KEY + chore.id, value: chore });
    return { chore: rowOf(chore, day), undo: undoAdd([chore]) };
  },

  async "chores.addmany.v1"(input, ctx) {
    const day = today(), all = await readAll(ctx), wanted = input?.chores;
    if (!Array.isArray(wanted) || !wanted.length || wanted.length > BATCH_MAX) throw problem(`Give from 1 to ${BATCH_MAX} chores at a time.`);
    const added: Chore[] = [], skipped: string[] = [];
    for (const [n, f] of wanted.entries()) {
      const chore = newChore(newId(n), f ?? {}, day);
      if (nameTaken([...all, ...added], chore.name)) skipped.push(chore.name); else added.push(chore);
    }
    full(all.length, added.length);
    if (added.length) await batch(ctx, Object.fromEntries(added.map((c) => [KEY + c.id, c])));
    return { added: added.map((c) => rowOf(c, day)), skipped, ...(added.length ? { undo: undoAdd(added) } : {}) };
  },

  async "chores.update.v1"(input, ctx) {
    const day = today(), { id, paused, expected, ...fields } = input ?? {};
    if (typeof id !== "string") throw problem("Say which chore to change.");
    if (paused !== undefined && typeof paused !== "boolean") throw problem("“paused” is true or false.");
    if (fields.name !== undefined) {
      const all = await readAll(ctx), chore = all.find((c) => c.id === id);
      if (!chore) throw notThere();
      const { name } = withFields(chore, { name: fields.name });
      if (nameTaken(all, name, id)) throw problem(`You already have a chore called “${name}”.`, "conflict");
    }
    /** What this changes, as it stands in `c`. */
    const held = (c: Chore) => Object.fromEntries(Object.entries({ name: c.name, rhythm: `${c.every} ${c.unit}`, place: c.place ?? "", notes: c.notes ?? "", months: c.months ?? [], paused: c.paused ?? false }).filter(([k]) => input[k as keyof typeof input] !== undefined));
    const { before, after } = await change(ctx, id, (c) => {
      if (!isStill(expected, held(c))) throw problem(`“${c.name}” was changed again since, so it was left as it is.`, "conflict");
      const next = withFields(c, fields);
      if (paused === true) next.paused = true; else if (paused === false) delete next.paused;
      return next;
    });
    return { chore: rowOf(after, day), undo: { action: "chores.update.v1", input: { id, ...held(before), expected: leftAs(held(after)) }, title: `Change “${before.name}” back` } };
  },

  async "chores.putoff.v1"(input, ctx) {
    const day = today(), { by, to, clear, back } = input ?? {};
    if (!clear && !back && to === undefined && !["few-days", "week", "month"].includes(by ?? "")) throw problem("Say how long to put it off: a few days, a week or a month, or give a date.");
    const { before, after } = await change(ctx, await idOf(ctx, input ?? {}), (c) => {
      const { putOff: _was, ...rest } = c;
      if (back) {
        if ((c.putOff?.to ?? null) !== back.now) throw problem(`“${c.name}” was changed since, so it was left as it is.`, "conflict");
        const was = back.was && isDay(back.was.to) ? { to: back.was.to, from: isDay(back.was.from) ? back.was.from : null } : null;
        return was ? { ...rest, putOff: was } : rest;
      }
      const next = clear ? null : { to: to !== undefined ? parseLater(c, to, day) : putOffTo(rowOf(c, day), by as PutOffBy, day), from: c.log[c.log.length - 1] ?? null };
      if ((c.putOff?.to ?? null) === (next?.to ?? null) && (c.putOff?.from ?? null) === (next?.from ?? null)) return c;
      return next ? { ...rest, putOff: next } : rest;
    });
    const undo = { action: "chores.putoff.v1", input: { id: after.id, back: { was: before.putOff ?? null, now: after.putOff?.to ?? null } }, title: `Bring “${after.name}” back to its date` };
    return { chore: rowOf(after, day), undo: before === after ? null : undo };
  },

  async "chores.entry.update.v1"(input, ctx) {
    const day = today(), date = input?.date, to = input?.to === undefined ? date : parsePast(input.to, day);
    let was = "";
    const { before, after } = await change(ctx, input?.id ?? "", (c) => {
      was = c.logNotes[date] ?? "";
      if (!isStill(input.expected, { note: was })) throw problem(`What you wrote for “${c.name}” was changed again since, so it was left as it is.`, "conflict");
      const next = changeEntry(c, date, to, input.note === undefined ? was : parseNote(input.note)), { back } = input;
      return back && next.putOff && c.putOff?.from === back.now && (back.from === null || isDay(back.from)) ? { ...next, putOff: { to: next.putOff.to, from: back.from } } : next;
    });
    // Whichever day was the last one meanwhile, the undo has the chore put off as it was.
    const off = before.putOff && after.putOff && to !== date ? { back: { from: before.putOff.from, now: after.putOff.from } } : {};
    // A note that this left alone is not put back: what was written there since stays.
    return { chore: rowOf(after, day), undo: { action: "chores.entry.update.v1", input: { id: after.id, date: to, to: date, ...(input.note === undefined ? {} : { note: was, expected: leftAs({ note: after.logNotes[to] ?? "" }) }), ...off }, title: "Change that date back" } };
  },

  async "chores.entry.remove.v1"(input, ctx) {
    const day = today(), date = input?.date;
    const { before, after } = await change(ctx, input?.id ?? "", (c) => removeEntry(c, date));
    const note = before.logNotes[date];
    return { chore: rowOf(after, day), undo: { action: "chores.done.v1", input: { id: after.id, date, ...(note ? { note } : {}) }, title: `Put back “${after.name}” done on ${dateText(date, day)}` } };
  },

  async "chores.delete.v1"(input, ctx) {
    const day = today();
    const chores = await moving(async () => {
      const [kept, gone] = await Promise.all([prefix(ctx, KEY), readGone(ctx)]);
      const some = pick(kept.flatMap((e) => readChore(e.value) ?? []), input ?? {}), stored = new Map(kept.map((e) => [e.key, e.value])), as = (c: Chore) => stored.get(KEY + c.id) ?? c;
      const old = gone.filter((g) => daysBetween(g.on, day) <= GONE_DAYS).sort((a, b) => (a.on < b.on ? 1 : -1)).slice(0, Math.max(0, GONE_MAX - some.length));
      const drop = gone.filter((g) => !old.includes(g)).map((g) => GONE + g.chore.id);
      const ok = await batch(ctx, Object.fromEntries(some.map((chore) => [GONE + chore.id, { on: day, chore: as(chore) }])), [...some.map((c) => KEY + c.id), ...drop], Object.fromEntries(some.map((c) => [KEY + c.id, { present: true, value: as(c) }])));
      return ok ? some : null;
    });
    return { deleted: named(chores), undo: { action: "chores.restore.v1", input: { ids: chores.map((c) => c.id) }, title: `Bring back ${nameList(chores)}` } };
  },

  async "chores.restore.v1"(input, ctx) {
    const chores = await moving(async () => {
      const [all, gone] = await Promise.all([readAll(ctx), readGone(ctx)]), some = pick(gone.map((g) => g.chore), input ?? {});
      full(all.length, some.length);
      // Never over one that came back a moment ago, and may have been done since.
      return await batch(ctx, Object.fromEntries(gone.filter((g) => some.includes(g.chore)).map((g) => [KEY + g.chore.id, g.kept])), some.map((c) => GONE + c.id), Object.fromEntries(some.map((c) => [KEY + c.id, { present: false }]))) ? some : null;
    });
    return { restored: named(chores), undo: undoAdd(chores) };
  },

  async "chores.deleted.v1"(_input, ctx) {
    const day = today();
    return { chores: (await readGone(ctx)).sort((a, b) => (a.on < b.on ? 1 : -1)).map((g) => ({ id: g.chore.id, name: g.chore.name, when: g.on === day ? "deleted today" : `deleted ${dateText(g.on, day)}` })) };
  },

  ...fileActions({ readAll, newId, key: KEY }),
  async "chores.dates.list.v1"(input, ctx) {
    if (!mayReadDates(ctx.actor, ctx.task)) throw datesRefused();
    const range = parseDatesInput(input), day = today();
    // What the shared chores say must not keep the person's own from showing.
    const [own, team] = await Promise.all([readAll(ctx), readHere<SharedValue>(ctx, ROOM, entryProblem, day).catch(() => null)]);
    return { icon: "check", dates: datesInRange([...choreDates(own.map((c) => rowOf(c, day)), day), ...(team && team !== "none" ? teamDates(team, day) : [])], range) };
  },

  // One's own that went to the team answers to its old key too, so that a link made before goes on leading to it.
  async "chores.linked.items.v1"(input, ctx) {
    whoAsksLinked(ctx.actor, ctx.task);
    const day = today(), [all, copy, moved] = await Promise.all([readAll(ctx), besides(ctx, day), input?.keys ? prefix(ctx, MOVED) : []]);
    const own = all.map((c) => rowOf(c, day)).sort(compareRows).map((r) => ({ key: mineKey(r.id), title: r.name, kind: "Chore", detail: capital(r.when),
      state: CHORE_STATE[r.status], facts: [{ label: "How often", value: capital(r.rhythm) }, ...(r.place ? [{ label: "Where", value: r.place }] : []), ...(r.season ? [{ label: "In season", value: r.season }] : [])] }));
    const team = copy ? teamLinks(copy, day) : [];
    const was = (key: string) => moved.flatMap((m) => { const id = m.key.slice(MOVED.length); return m.value === key && !all.some((c) => c.id === id) ? [mineKey(id)] : []; });
    return linkedItems(input, [...own, ...team.map((t) => ({ ...t, was: was(t.key) }))]);
  },

  async "chores.remind.v1"(_input, ctx) {
    return remind(ctx, async (day) => {
      // What the shared chores say must not keep the person from hearing about their own.
      const [all, teams] = await Promise.all([readAll(ctx), readCopies<SharedValue>(ctx, ROOM, entryProblem, day).catch(() => [])]);
      const rows = all.map((c) => rowOf(c, day)), text = reminderText(rows, teams.reduce((n, t) => n + waitingFor(t.entries, t.me, day), 0));
      return text ? { text, ...(reminderText(rows) ? {} : { open: { side: "shared" } }) } : null;
    });
  },

  async "chores.widget.due.v1"(_input, ctx) {
    const day = today(), [all, team] = await Promise.all([readAll(ctx), besides(ctx, day)]);
    return dueWidget(all.map((c) => rowOf(c, day)), day, team);
  },

  async "chores.launcher.done.v1"(_input, ctx) {
    const day = today(), [all, team] = await Promise.all([readAll(ctx), besides(ctx, day)]);
    return doneScreen(all.map((c) => rowOf(c, day)), day, team);
  },

  // Every chore, the team's too: Mini picks the ones that have the words.
  async "chores.launcher.find.v1"(_input, ctx) {
    const day = today(), [all, team] = await Promise.all([readAll(ctx), besides(ctx, day)]);
    return findScreen(all.map((c) => rowOf(c, day)), day, team);
  },
});
