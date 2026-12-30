// Several entries at once, and one entry in parts: each is one change with one way back. The rules of a split are in split.ts.
import { isStill, leftAs } from "@mini/sdk/undo";
import type { WorkerCtx } from "@mini/sdk/worker";
import { type EntryOut, entryOut, nameOf } from "./answers";
import { type Entry, NOTE_MAX, sum } from "./book";
import { allEntries, isHere } from "./copies";
import { dayInWords, monthOf } from "./days";
import { WHAT_MAX } from "./entryText";
import { amountOf, categoryOf, needId, newId, textOf } from "./fields";
import { entriesWord } from "./importPlan";
import { BIN_BYTES, STEP_BYTES } from "./limits";
import { type Cash, plainMoney, toDecimal } from "./money";
import { fits, intact, leftIn, PARTS_MAX, partsOf, partsWith, wholeOf } from "./split";
import { bytesOf } from "./parts";
import { binKey, change, type Draft, eachMonth, fullWords, isTooMuch, look, lookFor, read, refuse, tooMuch } from "./store";
import type { Saved, Undo } from "./worker";

/** The most entries one change takes: a full month of them. */
export const SOME_MAX = 2500;
/** The most that are deleted at once. */
const DELETE_MAX = 10_000;
/** The most months in one write: storage takes 500 keys, and each is named twice, with what goes beside them. */
export const MONTHS_MAX = 100;
/** An undo longer than this is left out of the Agent's answer anyway (sdk/js/src/undo.ts). */
const REDO_MAX = 300;

export interface PartIn { amount: number; category: string; what?: string; note?: string }

/** The ids an action was given, each once. */
export function idsOf(v: unknown, most = SOME_MAX): string[] {
  if (!Array.isArray(v) || !v.length) throw refuse("ids must be a list of entries' ids. spending.search.v1 and spending.month.v1 give each entry's id.");
  if (v.length > most) throw refuse(`Up to ${most} entries can be given at once.`);
  return [...new Set(v.map(needId))];
}

/** The months that hold them, in as few steps as storage takes. A month that is more than one step has one of its own. */
async function stepsFor(ctx: WorkerCtx, has: (e: Entry) => boolean): Promise<{ steps: string[][]; count: number }> {
  const steps: string[][] = [];
  let room = 0, count = 0;
  await eachMonth(ctx, (month, entries) => {
    const hits = entries.filter(has).length;
    if (!hits) return;
    count += hits;
    const size = bytesOf(entries), last = steps[steps.length - 1];
    if (last && size <= room && last.length < MONTHS_MAX) { last.push(month); room -= size; } else { steps.push([month]); room = STEP_BYTES - size; }
  });
  return { steps, count };
}

/** Why a later step stopped, for the person. The ones before it are done, so it was not nothing. */
export const whyOf = (e: unknown): string => (isTooMuch(e) ? "The rest is too much to change in one go." : (e as { message?: string } | null)?.message || "That did not work. Try again.");

/**
 * Changes the entries that `has` says: in one write, or in as few as storage takes. `work` gets those of its write, and leaves none
 * of them as `has` wants them. `most`: how many bytes of them one write may have. What stops the first write is thrown; what stops a
 * later one is `stopped`, as those before it are done.
 */
export async function changeAll<T>(ctx: WorkerCtx, has: (e: Entry) => boolean, work: (d: Draft, some: Entry[]) => T, most = Number.POSITIVE_INFINITY, given?: string[][]): Promise<{ out: T[]; stopped?: string }> {
  const out: T[] = [], todo = [...(given ?? (await stepsFor(ctx, has)).steps)];
  let part = 1;
  for (let months = todo.shift(); months; months = todo.shift()) {
    try {
      const done = await change(ctx, months, (d) => { const { some, rest } = d.pick(has, STEP_BYTES * part, most * part); return { out: work(d, some), rest }; });
      out.push(done.out);
      if (done.rest) todo.unshift(months);
    } catch (e) {
      // More than storage takes after all: the same in smaller steps.
      if (isTooMuch(e) && months.length > 1) { const half = Math.ceil(months.length / 2); todo.unshift(months.slice(0, half), months.slice(half)); continue; }
      if (isTooMuch(e) && part > 0.1) { part /= 2; todo.unshift(months); continue; }
      if (!out.length) throw e;
      return { out, stopped: whyOf(e) };
    }
  }
  return { out };
}

// ------------------------------------------------------------------ several

/** What fits the trash goes there in one write, as one delete does. More goes in steps that each keep their own part beside it, under one id. */
export async function deleteMany(ctx: WorkerCtx, given: unknown): Promise<{ deleted: number; total: number; currency: string; message: string; stopped?: string; undo: Undo }> {
  const wanted = new Set(idsOf(given, DELETE_MAX)), set = newId("d"), has = (e: Entry): boolean => wanted.has(e.id);
  type Gone = { n: number; total: number; cash: Cash };
  const take = (keep: (d: Draft, gone: Entry[]) => void) => (d: Draft, gone: Entry[]): Gone => { if (gone.length) { keep(d, gone); d.takeAll(gone); } return { n: gone.length, total: sum(gone), cash: d.book.cash }; };
  const { steps, count } = await stepsFor(ctx, has), [only] = steps;
  let done: { out: Gone[]; stopped?: string } | undefined;
  if (only && steps.length === 1) try {
    done = { out: [await change(ctx, only, (d) => { const { some, rest } = d.pick(has); if (rest) throw tooMuch(); return take((x, gone) => x.binAll(gone, set))(d, some); })] };
  } catch (e) { if (!isTooMuch(e)) throw e; }
  done ??= await changeAll(ctx, has, take((d, gone) => d.binStep(gone, set)), BIN_BYTES, steps);
  const length = done.out.reduce((n, x) => n + x.n, 0), total = done.out.reduce((n, x) => n + x.total, 0), cash = done.out[done.out.length - 1]?.cash, { stopped } = done;
  if (!length || !cash) throw refuse("Those entries are not here any more.", "not_found");
  return {
    deleted: length, total: toDecimal(total, cash), currency: cash.code,
    message: `Deleted ${stopped ? `${length} of ${entriesWord(count)}` : entriesWord(length)}, ${plainMoney(total, cash)} in all${stopped ? `, then it stopped. ${stopped}` : "."}`, ...(stopped ? { stopped } : {}),
    undo: { action: "spending.restore.v1", input: { together: set }, title: `Bring back ${entriesWord(length)}` },
  };
}

/** The large delete that still has this entry. */
export async function largeWith(ctx: WorkerCtx, id: string): Promise<string | undefined> {
  for (const { set, steps } of await look(ctx, (d) => d.bins)) for (const { n } of steps) if (await look(ctx, (d) => d.keptIn(set, n).some((x) => x.e.id === id), [binKey(set, n)])) return set;
  return undefined;
}

/**
 * Brings back what was deleted together, or `only` one of them, but for what is here again by now: an app may have written its entry
 * once more. It goes in steps where it has to, and each takes what came back out of what is kept. So whatever stops it, the rest is
 * still kept, and the same again goes on where it was.
 */
export async function restoreMany(ctx: WorkerCtx, set: string, only?: string): Promise<{ entry: EntryOut; message: string; restored: number; undo?: Undo }> {
  const gone = refuse("Those entries can no longer be brought back.", "not_found"), kept = await look(ctx, (d) => d.whereIs(set));
  if (!kept.length) throw gone;
  const here = await allEntries(ctx, (await read(ctx)).book.cash), all = kept.reduce((n, k) => n + k.count, 0), back: string[] = [];
  let known = 0, first: EntryOut | undefined, full: string | undefined, noRoom = 0;
  for (const { n, months: inAll, count } of kept) {
    const todo: { months: string[]; most: number }[] = [{ months: inAll, most: count }];
    for (let step = todo.shift(); step; step = todo.shift()) {
      const { months, most } = step;
      try {
        const done = await change(ctx, months, (d) => {
          const there = new Set([...d.months.values()].flatMap((list) => list.map((e) => e.id))), left: { e: Entry; part: number }[] = [], put: Entry[] = [], again: Entry[] = [], out: string[] = [];
          let more = false;
          for (const x of d.keptIn(set, n)) {
            const month = monthOf(x.e.date);
            if (!d.months.has(month) || (only !== undefined && x.e.id !== only)) left.push(x);
            else if (there.has(x.e.id) || isHere(x.e, here)) again.push(x.e);
            else if (!d.roomIn(month)) { left.push(x); out.push(month); }
            else if (put.length >= most) { left.push(x); more = true; }
            else { d.put(x.e, x.part); put.push(x.e); }
          }
          if (put.length || again.length) d.leave(set, n, left);
          const [e] = [...put, ...again];
          return { ids: put.map((x) => x.id), known: again.length, out, more, entry: e && entryOut(e, d.book) };
        }, n === undefined ? [] : [binKey(set, n)]);
        back.push(...done.ids);
        known += done.known;
        first = back.length === done.ids.length && done.ids.length ? done.entry : first ?? done.entry;
        if (done.more) todo.unshift(step); else { noRoom += done.out.length; full ??= done.out[0]; }
      } catch (e) {
        // More than storage takes in one write: the same in smaller steps.
        if (isTooMuch(e) && months.length > 1) { const half = Math.ceil(months.length / 2); todo.unshift({ months: months.slice(0, half), most }, { months: months.slice(half), most }); continue; }
        if (isTooMuch(e) && most > 1) { todo.unshift({ months, most: Math.floor(most / 2) }); continue; }
        if (!back.length) throw e;
        throw refuse(`Brought back ${back.length} of ${entriesWord(all)}, then it stopped. ${whyOf(e)} Undo again brings back the rest.`, "conflict");
      }
    }
  }
  if (full) throw refuse(`${back.length ? `Brought back ${entriesWord(back.length)}. ` : ""}${fullWords(full)} ${noRoom} more ${noRoom === 1 ? "has" : "have"} no room yet. Delete some there, then undo again.`, "conflict");
  if (!first) throw gone;
  return {
    entry: first, restored: back.length, message: `${back.length ? `Brought back ${entriesWord(back.length)}.` : ""}${known ? `${back.length ? " " : ""}${known === 1 ? "1 was" : `${known} were`} in Spending already.` : ""}`,
    ...(back.length && back.length <= REDO_MAX ? { undo: { action: "spending.delete.many.v1", input: { ids: back }, title: `Delete ${entriesWord(back.length)} again` } } : {}),
  };
}

// ------------------------------------------------------------------ one in parts

const GONE = "That entry is not here any more.";

export async function splitEntry(ctx: WorkerCtx, input: { id: string; parts: PartIn[] }): Promise<{ entries: EntryOut[]; message: string; undo: Undo }> {
  const id = needId(input?.id), list: unknown = input?.parts;
  if (!Array.isArray(list) || list.length < 2) throw refuse("parts must be a list of at least two, each with an amount and a category.");
  if (list.length > PARTS_MAX) throw refuse(`An entry can have up to ${PARTS_MAX} parts.`);
  const found = await lookFor(ctx, (e) => e.id === id);
  if (!found) throw refuse(GONE, "not_found");
  return change(ctx, [monthOf(found.date)], (d) => {
    const e = d.find((x) => x.id === id), { cash } = d.book;
    if (!e) throw refuse(GONE, "not_found");
    if (e.part) throw refuse(`${nameOf(entryOut(e, d.book))} is a part of a split entry already. Put that back together first, or change this part.`, "conflict");
    const parts = (list as (Partial<PartIn> | null)[]).map((p) => ({
      amount: amountOf(p?.amount, cash), cat: categoryOf(p?.category, d.book, true), ...(p?.what === undefined ? {} : { what: textOf(p.what, "what", WHAT_MAX) }), ...(p?.note === undefined ? {} : { note: textOf(p.note, "note", NOTE_MAX) }),
    }));
    const left = e.amount - parts.reduce((n, p) => n + p.amount, 0), say = (n: number): string => plainMoney(n, cash);
    if (left) throw refuse(`The parts have to add up to ${say(e.amount)}: ${left > 0 ? `${say(left)} is left to give to one of them` : `they come to ${say(-left)} too much`}.`);
    const made = partsOf(e, parts, newId("s"), () => newId("e"), cash), was = entryOut(e, d.book);
    d.take(e);
    for (const p of made) d.put(p);
    const whole = intact(made), entries = made.map((p) => entryOut(p, d.book, whole));
    return {
      entries, message: `Split ${say(e.amount)}${was.what ? ` for ${was.what}` : ""}: ${made.map((p, i) => `${say(p.amount)} in ${entries[i]?.category}`).join(", ")}.`,
      undo: { action: "spending.split.undo.v1", input: { id, expected: leftAs(leftIn(made)) }, title: `Put ${nameOf(was)} back together` },
    };
  });
}

export async function joinParts(ctx: WorkerCtx, input: { id: string; expected?: Record<string, unknown> }, today: string): Promise<Saved> {
  const id = needId(input?.id), found = await lookFor(ctx, (e) => e.id === id);
  if (!found) throw refuse(GONE, "not_found");
  return change(ctx, [monthOf(found.date)], (d) => {
    const e = d.find((x) => x.id === id);
    if (!e) throw refuse(GONE, "not_found");
    const name = nameOf(entryOut(e, d.book));
    if (!e.part) throw refuse(`${name} is not a part of a split entry.`);
    const parts = partsWith([...d.months.values()].flat(), e.part.id), can = fits(parts), whole = wholeOf(parts), say = (n: number): string => plainMoney(n, d.book.cash);
    if (can === "missing") throw refuse("One of its parts was deleted or moved to another month, so they cannot be put back together.", "conflict");
    if (can === "apart") throw refuse("Its parts are not alike any more: one is on another day, or money back. Change that first.", "conflict");
    if (can === "sum" || !whole) throw refuse(`Its parts no longer add up to ${say(e.part.of)}. Change them first, or keep them as they are.`, "conflict");
    if (!isStill(input.expected, leftIn(parts))) throw refuse(`A part of ${name} was changed again since, so they were left as they are.`, "conflict");
    const before = parts.map((p) => { const o = entryOut(p, d.book); return { amount: o.amount, category: o.category, what: o.what, note: o.note ?? "" }; });
    for (const p of parts) d.take(p);
    d.put(whole);
    const entry = entryOut(whole, d.book), when = entry.date === today ? "" : `, ${dayInWords(entry.date, today)}`;
    return { entry, message: `Put back together: ${say(whole.amount)}${entry.what ? ` for ${entry.what}` : ""} in ${entry.category}${when}.`, undo: { action: "spending.split.v1", input: { id: whole.id, parts: before }, title: `Split ${nameOf(entry)} again` } };
  });
}
