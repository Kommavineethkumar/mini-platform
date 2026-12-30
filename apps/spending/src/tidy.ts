// Several entries at once, and one entry in parts: each is one change with one way back. The rules of a split are in split.ts.
import { isStill, leftAs } from "@mini/sdk/undo";
import type { WorkerCtx } from "@mini/sdk/worker";
import { type EntryOut, entryOut, nameOf } from "./answers";
import { type Entry, NOTE_MAX, sum } from "./book";
import { dayInWords, monthOf } from "./days";
import { WHAT_MAX } from "./entryText";
import { amountOf, categoryOf, needId, newId, textOf } from "./fields";
import { entriesWord } from "./importPlan";
import { plainMoney, toDecimal } from "./money";
import { fits, intact, leftIn, PARTS_MAX, partsOf, partsWith, wholeOf } from "./split";
import { bytesOf } from "./parts";
import { change, type Draft, eachMonth, look, lookFor, refuse, STEP_BYTES } from "./store";
import type { Saved, Undo } from "./worker";

/** The most entries one change takes: a full month of them. */
export const SOME_MAX = 2500;
/** The most months in one write: storage takes 500 keys, and each is named twice. */
export const MONTHS_MAX = 100;
/** An undo longer than this is left out of the Agent's answer anyway (sdk/js/src/undo.ts). */
const REDO_MAX = 300;

export interface PartIn { amount: number; category: string; what?: string; note?: string }

/** The ids an action was given, each once. */
export function idsOf(v: unknown): string[] {
  if (!Array.isArray(v) || !v.length) throw refuse("ids must be a list of entries' ids. spending.search.v1 and spending.month.v1 give each entry's id.");
  if (v.length > SOME_MAX) throw refuse(`Up to ${SOME_MAX} entries can be given at once.`);
  return [...new Set(v.map(needId))];
}

/**
 * Changes the entries that `has` says: in one write, or in as few as storage takes. `work` gets those of its write, and leaves none
 * of them as `has` wants them. `whole`: only if one write is enough.
 */
export async function changeAll<T>(ctx: WorkerCtx, has: (e: Entry) => boolean, work: (d: Draft, some: Entry[]) => T, whole = false): Promise<T[]> {
  const steps: string[][] = [], many = (): Error => refuse("These are spread over too many full months to change at once. Choose fewer.");
  let room = 0;
  await eachMonth(ctx, (month, entries) => {
    if (!entries.some(has)) return;
    const size = bytesOf(entries), last = steps[steps.length - 1];
    if (last && size <= room && last.length < MONTHS_MAX) { last.push(month); room -= size; } else { steps.push([month]); room = STEP_BYTES - size; }
  });
  if (whole && steps.length > 1) throw many();
  const out: T[] = [];
  for (const months of steps) {
    for (let more = true; more;) {
      const done = await change(ctx, months, (d) => {
        const { some, rest } = d.pick(has);
        if (whole && rest) throw many();
        return { out: work(d, some), rest };
      });
      out.push(done.out);
      more = done.rest;
    }
  }
  return out;
}

// ------------------------------------------------------------------ several

export async function deleteMany(ctx: WorkerCtx, given: unknown): Promise<{ deleted: number; total: number; currency: string; message: string; undo: Undo }> {
  const wanted = new Set(idsOf(given)), set = newId("d");
  const [done] = await changeAll(ctx, (e) => wanted.has(e.id), (d, gone) => {
    for (const e of gone) d.take(e);
    if (gone.length) d.binAll(gone, set);
    return { gone, cash: d.book.cash };
  }, true);
  if (!done?.gone.length) throw refuse("Those entries are not here any more.", "not_found");
  const { gone: { length }, cash } = done, total = sum(done.gone);
  return {
    deleted: length, total: toDecimal(total, cash), currency: cash.code, message: `Deleted ${entriesWord(length)}, ${plainMoney(total, cash)} in all.`,
    undo: { action: "spending.restore.v1", input: { together: set }, title: `Bring back ${entriesWord(length)}` },
  };
}

/** Brings back what was deleted together, but for what is here again by now: an app may have written its entry once more. */
export async function restoreMany(ctx: WorkerCtx, set: string): Promise<{ entry: EntryOut; message: string; restored: number; undo?: Undo }> {
  const gone = refuse("Those entries can no longer be brought back.", "not_found");
  const months = await look(ctx, (d) => d.trash.flatMap((t) => (t.set === set ? [monthOf(t.entry.date)] : [])));
  if (!months.length) throw gone;
  const link = (e: Entry): string => (e.by ? `${e.by.app} ${e.by.key}` : ""), here = new Set<string>(), ids = new Set<string>();
  await eachMonth(ctx, (_m, entries) => { for (const e of entries) { ids.add(e.id); if (e.by && !e.part) here.add(link(e)); } });
  return change(ctx, months, (d) => {
    const all = d.inTrash(set).flatMap((id) => d.fromTrash(id) ?? []), [first] = all;
    if (!first) throw gone;
    const back = all.filter((e) => !ids.has(e.id) && !(e.by && here.has(link(e))));
    for (const e of back) d.put(e);
    const entry = entryOut(back[0] ?? first, d.book), left = all.length - back.length;
    return {
      entry, restored: back.length, message: `${back.length ? `Brought back ${entriesWord(back.length)}.` : ""}${left ? `${back.length ? " " : ""}${left === 1 ? "1 was" : `${left} were`} in Spending already.` : ""}`,
      ...(back.length && back.length <= REDO_MAX ? { undo: { action: "spending.delete.many.v1", input: { ids: back.map((e) => e.id) }, title: `Delete ${entriesWord(back.length)} again` } } : {}),
    };
  });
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
