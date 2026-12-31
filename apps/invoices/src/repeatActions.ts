// The actions of repeating invoices. They make drafts, and nothing here marks one as sent or sends it. Drafts are made when
// Invoices is open and when an action asks for it: the app has no timer of its own.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type InvoiceOut, invoiceOut } from "./answers";
import { type Content, dayFrom, needsBeforeSending, withContent } from "./content";
import { addDays, dayOf, longDay, shortDay } from "./days";
import { DUE_DAYS_MAX, type Invoice, monthEndIn, type Row, type State, stateOf, termsOf } from "./invoice";
import { toDecimal } from "./money";
import { numberKey } from "./numbers";
import {
  AFTER_MAX, CATCH_UP, coming, contentOn, dateAt, dayIn, dueNow, endText, EVERY_MAX, filled, following, from, isLastDay, nextOf, type Period, periodIn, periodOf, type Repeat,
  type RepeatState, rhythmText, settled, skipped, stateOfRepeat, type Template, templateFrom, type Unit, UNITS,
} from "./repeat";
import { readRepeats, Repeats } from "./repeatStore";
import { change, type Draft, read, refuse } from "./store";
import type { Undo } from "./worker";

export interface MadeOut { on: string; id: string; number: string; state: State; total: number }
export interface RepeatOut extends Pick<InvoiceOut, "client" | "clientAddress" | "clientTaxNumber" | "currency" | "lines" | "discount" | "discountPercent" | "taxes" | "pricesIncludeTax" | "usualTaxes" | "note" | "total"> {
  id: string;
  state: RepeatState;
  /** "Monthly on the 1st" */
  when: string;
  every: number; unit: Unit; first: string; /** Of the month, that the dates fall on: the last day where a month is shorter. */ day: number;
  next: string | null;
  /** The next few dates, the first of them included. */
  coming: string[];
  /** Dates that went by while Invoices was closed, too many to make without asking. */
  missed: number;
  endOn: string | null; endAfter: number | null; /** "until 5 Mar", "12 invoices in all", or nothing. */ ends: string;
  dueDays: number; /** In place of the days. */ dueEndOfNextMonth?: true; period: Period;
  /** What the lines say on the next invoice. */
  says: string[];
  /** How many it made. `made` holds those that are still here, the newest first. */
  count: number;
  made: MadeOut[];
}
export interface RepeatWhich { id?: string; client?: string }
export interface RepeatInput extends Omit<Content, "date" | "due" | "number"> {
  id?: string; invoice?: string; followMonth?: boolean;
  every?: number; unit?: Unit; first?: string; lastDay?: boolean; endOn?: string | null; endAfter?: number | null; dueDays?: number; dueEndOfNextMonth?: boolean; period?: Period;
}
export interface DraftOut { id: string; number: string; client: string; date: string; repeat: string }
export interface AskOut { id: string; client: string; count: number; from: string; to: string }
export interface MakeOut { message: string; detail?: string; made: DraftOut[]; ask: AskOut[]; undo: Undo | null }
export interface RepeatDid { message: string; detail?: string; undo: Undo | null; repeat: RepeatOut; made: DraftOut[]; already?: true }
export type Step = "pause" | "resume" | "skip" | "end";

export type RepeatActions = {
  "invoices.repeat.list.v1": { input: { id?: string }; output: { today: string; repeats: RepeatOut[]; /** Drafts they made that were not sent yet, the oldest first. */ toCheck: DraftOut[]; /** That cannot be read. */ unread: number } };
  "invoices.repeat.save.v1": { input: RepeatInput; output: RepeatDid };
  "invoices.repeat.make.v1": { input: RepeatWhich & { next?: boolean; missed?: "all" | "latest" | "none" }; output: MakeOut };
  "invoices.repeat.step.v1": { input: RepeatWhich & { do: Step }; output: RepeatDid };
  "invoices.repeat.delete.v1": { input: RepeatWhich; output: { message: string; detail?: string; undo: Undo } };
};

/** What the worker's own actions do too. */
export interface Shared {
  blank: (d: Draft, now: string) => Invoice;
  count: (d: Draft, inv: Invoice) => void;
  keepClient: (d: Draft, inv: Invoice) => void;
  around: (d: Draft, id: string) => Parameters<typeof withContent>[2];
  pick: (rows: readonly Row[], which: { number: string }) => string;
  newId: (kind: string) => string;
  undoing: (token: string, title: string) => Undo;
  assists: (ctx: WorkerCtx) => boolean;
}

const COMING = 3, MADE_SHOWN = 60;
/** Drafts of one step. A longer run goes on in the next one. */
const AT_ONCE = 40;
const STEPS: readonly Step[] = ["pause", "resume", "skip", "end"];

const draftsWord = (n: number): string => `${n} draft${n === 1 ? "" : "s"}`;
const datesWord = (n: number): string => `${n} date${n === 1 ? "" : "s"}`;
/** The template as an invoice, for what is worked out for one. */
const asInvoice = (t: Template, date: string, rev: number): Invoice => ({ v: 1, id: "", number: "", ...t, date, due: date, payments: [], rev });
const templateOf = ({ client, currency, lines, discount, taxes, inclusive, note }: Invoice): Template => ({ client, currency, lines, ...(discount ? { discount } : {}), taxes, inclusive, note });

function wholeIn(v: unknown, field: string, least: number, most: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < least || v > most) throw refuse(`${field} must be a whole number from ${least} to ${most}.`);
  return v;
}

function repeatOut(r: Repeat, d: Pick<Draft, "rows" | "book">, today: string): RepeatOut {
  const next = nextOf(r), out = invoiceOut(asInvoice(r.template, r.first, 0), d.book.details, today), rows = new Map(d.rows().map((x) => [x.id, x])), due = dueNow(r, today).length;
  const { client, clientAddress, clientTaxNumber, currency, lines, discount, discountPercent, taxes, pricesIncludeTax, usualTaxes, note, total } = out;
  return {
    id: r.id, client, state: stateOfRepeat(r), when: rhythmText(r), next, total, currency, every: r.every, unit: r.unit, first: r.first, day: r.day, coming: coming(r, COMING), missed: due > CATCH_UP ? due : 0,
    endOn: r.endOn ?? null, endAfter: r.endAfter ?? null, ends: endText(r, today), dueDays: r.dueDays, ...monthEndIn({ ...r }), period: r.period,
    clientAddress, clientTaxNumber, lines, discount, discountPercent, taxes, pricesIncludeTax, ...(usualTaxes ? { usualTaxes } : {}), note, says: r.template.lines.map((l) => filled(l.what, r, next ?? r.first)),
    count: r.made.length,
    made: [...r.made].reverse().flatMap((m) => { const x = rows.get(m.id); return x ? [{ on: m.on, id: x.id, number: x.number, state: stateOf(x, today), total: toDecimal(x.total, x.currency) }] : []; }).slice(0, MADE_SHOWN),
  };
}

function pickRepeat(all: readonly Repeat[], which: RepeatWhich | undefined): Repeat {
  const { id, client } = which ?? {};
  if (typeof id === "string" && id) { const r = all.find((x) => x.id === id); if (r) return r; throw refuse("That repeating invoice is not here any more.", "not_found"); }
  if (typeof client !== "string" || !client.trim()) throw refuse("Say which repeating invoice: give its id or the client's name.");
  const named = numberKey(client), exact = all.filter((r) => numberKey(r.template.client.name) === named), found = exact.length ? exact : all.filter((r) => numberKey(r.template.client.name).includes(named)), [only, ...others] = found;
  if (!only) throw refuse(`No invoice repeats for ${client.trim()}.`, "not_found");
  if (others.length) throw refuse(`Several repeat for “${client.trim()}”. Give the id of one, from invoices.repeat.list.v1.`, "conflict");
  return only;
}

/** The rhythm and the end that were given, put on it. Every refusal says what to do. */
function withRhythm(was: Repeat, input: RepeatInput, today: string, isNew: boolean): Repeat {
  const r = { ...was }, wasOver = !isNew && stateOfRepeat(was) === "ended", wasNext = isNew ? null : nextOf(was), rhythm = (x: Repeat): string => JSON.stringify([x.every, x.unit, x.first, x.day, x.at]);
  if (input.every !== undefined) r.every = wholeIn(input.every, "every", 1, EVERY_MAX);
  if (input.unit !== undefined) { if (!UNITS.includes(input.unit)) throw refuse(`unit must be one of ${UNITS.join(", ")}.`); r.unit = input.unit; }
  // The date that comes next anyway is no new first one: the 31st stays the 31st though February has none.
  const first = input.first === undefined || dayFrom(input.first, "first") === wasNext ? undefined : input.first;
  if (!isNew && first !== undefined && first < today) throw refuse("Choose today or a later day for the next one.");
  if (isNew || r.every !== was.every || r.unit !== was.unit || first !== undefined || input.lastDay !== undefined) {
    // A new rhythm is counted from the next date on, so what was made stays and what follows changes.
    const { endOn: _on, endAfter: _after, ended: _ended, ...open } = was, goes = wasOver ? from(open, today) : settled(was), next = first ?? (isNew ? was.first : dateAt(goes, goes.at) ?? today);
    if (input.lastDay && r.unit !== "week" && !isLastDay(next)) throw refuse(`lastDay is for a date at the end of a month. ${longDay(next)} is not.`);
    if (input.lastDay && r.unit !== "week") r.day = 31;
    else if (input.lastDay === false || first !== undefined || isNew || was.unit === "week") r.day = dayIn(next);
    if (r.every !== was.every || r.unit !== was.unit || first !== undefined || r.day !== was.day || isNew) { r.first = next; r.at = 0; }
  }
  if (input.endOn && input.endAfter) throw refuse("End it on a day or after a number of invoices, not both.");
  const ends = input.endOn !== undefined || input.endAfter !== undefined;
  if (ends) { delete r.endOn; delete r.endAfter; }
  if (input.endOn) r.endOn = dayFrom(input.endOn, "endOn");
  if (input.endAfter) r.endAfter = wholeIn(input.endAfter, "endAfter", 1, AFTER_MAX);
  // One that was over goes on from today, without what it missed.
  if (wasOver && (ends || rhythm(r) !== rhythm(was))) { delete r.ended; Object.assign(r, from(r, today)); }
  const out = settled(r);
  if (input.endAfter && out.made.length >= input.endAfter) throw refuse(`It made ${draftsWord(out.made.length)} already. Give a higher number, or end it.`);
  if (input.dueDays !== undefined) out.dueDays = wholeIn(input.dueDays, "dueDays", 0, DUE_DAYS_MAX);
  if (input.dueEndOfNextMonth !== undefined && typeof input.dueEndOfNextMonth !== "boolean") throw refuse("dueEndOfNextMonth must be true or false.");
  if (input.dueEndOfNextMonth) out.dueEndOfNextMonth = true; else if (input.dueEndOfNextMonth === false || input.dueDays !== undefined) delete out.dueEndOfNextMonth;
  if (input.period !== undefined) { if (input.period !== "begins" && input.period !== "before") throw refuse("period must be begins or before."); out.period = input.period; }
  return out;
}

export function repeatActions({ blank, count, keepClient, around, pick, newId, undoing, assists }: Shared) {
  /** The draft of its next date, and the date noted on it, in one step. */
  function makeNext(d: Draft, repeats: Repeats, r: Repeat, now: string): { r: Repeat; made: DraftOut } | null {
    const on = nextOf(r);
    if (!on) return null;
    const { date, due, ...content } = contentOn(r, on), inv = d.put({ ...blank(d, now), number: d.upcomingMissed(date), ...content, date, due, repeat: { id: r.id, on } });
    count(d, inv);
    d.settleNext();
    return { r: repeats.put(settled({ ...r, at: r.at + 1, made: [...r.made, { on, id: inv.id }] })), made: { id: inv.id, number: inv.number, client: inv.client.name, date: on, repeat: r.id } };
  }
  /** What is due by now, up to `room` drafts. */
  function catchUp(d: Draft, repeats: Repeats, start: Repeat, now: string, room = AT_ONCE): { r: Repeat; made: DraftOut[] } {
    const made: DraftOut[] = [];
    let r = start;
    for (let left = Math.min(room, dueNow(settled(r), now).length); left > 0; left--) { const one = makeNext(d, repeats, settled(r), now); if (!one) break; r = one.r; made.push(one.made); }
    return { r, made };
  }
  const nextText = (r: Repeat, now: string): string => { const next = nextOf(r); return next ? `The next one is ${shortDay(next, now)}.` : "That was the last one."; };

  /** Changes one of them, and answers with how it is now. */
  const onRepeat = (ctx: WorkerCtx, which: RepeatWhich | undefined, work: (r: Repeat, now: string) => { r: Repeat; message: string; detail?: string; back: string }): Promise<RepeatDid> => {
    const now = dayOf(new Date());
    return change(ctx, now, async (d) => {
      const repeats = await Repeats.of(d), { r, message, detail, back } = work(pickRepeat(repeats.all, which), now), kept = repeats.put(r);
      return { repeat: repeatOut(kept, d, now), made: [], message, ...(detail ? { detail } : {}), undo: undoing(d.remember(repeats.undoing()), back) };
    });
  };

  return {
    async "invoices.repeat.list.v1"(input: { id?: string } | undefined, ctx: WorkerCtx) {
      const now = dayOf(new Date()), [{ list, unread }, { book, rows }] = await Promise.all([readRepeats(ctx), read(ctx, now)]), d = { book, rows: () => rows };
      const chosen = input?.id === undefined ? list : [pickRepeat(list, { id: String(input.id) })];
      const RANK: Record<RepeatState, number> = { active: 0, paused: 1, ended: 2 }, drafts = new Map(rows.filter((r) => stateOf(r, now) === "draft").map((r) => [r.id, r]));
      return {
        today: now, unread,
        repeats: chosen.map((r) => repeatOut(r, d, now)).sort((a, b) => RANK[a.state] - RANK[b.state] || (a.next ?? "").localeCompare(b.next ?? "") || a.client.localeCompare(b.client)),
        toCheck: list.flatMap((r) => r.made.flatMap((m) => { const x = drafts.get(m.id); return x ? [{ id: x.id, number: x.number, client: x.client, date: x.date, repeat: r.id }] : []; })).sort((a, b) => a.date.localeCompare(b.date)),
      };
    },

    async "invoices.repeat.save.v1"(input: RepeatInput, ctx: WorkerCtx): Promise<RepeatDid> {
      const now = dayOf(new Date()), given = input ?? {}, { id, invoice: source, followMonth, every, unit, first, lastDay, endOn, endAfter, dueDays, dueEndOfNextMonth, period, ...content } = given;
      return change<RepeatDid>(ctx, now, async (d) => {
        const repeats = await Repeats.of(d), was = id === undefined ? null : pickRepeat(repeats.all, { id: String(id) });
        const inv = source === undefined ? null : await d.get(d.rows().some((r) => r.id === source) ? source : pick(d.rows(), { number: String(source) }));
        if (source !== undefined && !inv) throw refuse("That invoice is not here any more.", "not_found");
        let r: Repeat = was ?? {
          v: 1, id: newId("r"), every: 1, unit: "month", first: first === undefined && inv ? inv.date : now, day: dayIn(now), at: 0, ...(inv ? termsOf(inv.date, inv.due, d.book) : { dueDays: d.book.dueDays, ...monthEndIn({ ...d.book }) }), period: "begins", made: [], rev: 0,
          template: inv ? templateOf(inv) : { client: { name: "", address: "", taxNumber: "" }, currency: d.book.currency, lines: [], taxes: d.book.taxes, inclusive: d.book.inclusive, note: "" },
        };
        if (was && inv) r = { ...r, template: inv.repeat?.id === was.id ? templateFrom(inv, was, inv.repeat.on) : templateOf(inv) };
        r = withRhythm(r, given, now, !was);
        // The invoice it is made from is the one before the first.
        if (!was && inv && first === undefined) r = from({ ...r, at: 1 }, now);
        if (r.endOn && endOn && nextOf(r) === null) throw refuse("It would end before its next date. Choose a later day.");
        if (!was && inv && followMonth !== false) {
          const texts = [...inv.lines.map((l) => l.what), inv.note], its = period ?? periodIn(texts, r, inv.date);
          if (its) { const p = periodOf({ ...r, period: its }, inv.date); r = { ...r, period: its, template: { ...r.template, lines: r.template.lines.map((l) => ({ ...l, what: following(l.what, p) })), note: following(inv.note, p) } }; }
        }
        if (Object.values(content).some((v) => v !== undefined)) r = { ...r, template: templateOf(withContent(asInvoice(r.template, now, was || inv ? 1 : 0), content, around(d, ""))) };
        const missing = needsBeforeSending(asInvoice(r.template, now, 1));
        if (missing) throw refuse(missing);
        const name = r.template.client.name, due = dueNow(r, now).length;
        if (!was && assists(ctx)) {
          const same = (x: Repeat): string => JSON.stringify([x.every, x.unit, x.first, x.day, x.endOn, x.endAfter, x.template, x.dueEndOfNextMonth ?? x.dueDays]), there = repeats.all.find((x) => !x.ended && same(x) === same(r));
          if (there) return { repeat: repeatOut(there, d, now), made: [], message: `An invoice for ${name} repeats like that already${there.paused && nextOf(there) ? ", but it is paused" : ""}.`, already: true, undo: null };
        }
        if (due > CATCH_UP && !was) throw refuse(`It would make ${due} drafts at once. Choose a later first date.`);
        if (!was || content.client !== undefined || content.clientAddress !== undefined) keepClient(d, asInvoice(r.template, now, 1));
        const kept = repeats.put(r), { r: last, made } = due > CATCH_UP ? { r: kept, made: [] as DraftOut[] } : catchUp(d, repeats, kept, now), [one] = made;
        const drafts = made.length ? `Made ${made.length === 1 && one ? `${one.number} as a draft` : draftsWord(made.length)}. ` : "", next = nextOf(last);
        return {
          repeat: repeatOut(last, d, now), made, undo: undoing(d.remember(repeats.undoing()), was ? `Put the repeating invoice for ${name} back` : `Take back the repeating invoice for ${name}`),
          ...(was ? { message: `Saved the repeating invoice for ${name}.`, detail: `${drafts}${last.paused && next ? "It is paused." : next ? `The next one is ${shortDay(next, now)}.` : "No date is left."} Invoices it made stay as they are.` }
            : { message: `The invoice for ${name} repeats now.`, detail: `${drafts}${nextText(last, now)}` }),
        };
      });
    },

    async "invoices.repeat.make.v1"(input: (RepeatWhich & { next?: boolean; missed?: "all" | "latest" | "none" }) | undefined, ctx: WorkerCtx): Promise<MakeOut> {
      const now = dayOf(new Date()), { next, missed } = input ?? {}, one = input?.id !== undefined || input?.client !== undefined;
      if (missed !== undefined && !["all", "latest", "none"].includes(missed)) throw refuse("missed must be one of all, latest, none.");
      if ((next || missed) && !one) throw refuse("Say which repeating invoice: give its id or the client's name.");
      const { list } = await readRepeats(ctx), id = one ? pickRepeat(list, input).id : undefined;
      const asks = (all: readonly Repeat[]): AskOut[] => all.filter((r) => id === undefined || r.id === id).flatMap((r) => { const dates = dueNow(r, now); return dates.length > CATCH_UP ? [{ id: r.id, client: r.template.client.name, count: dates.length, from: dates[0] ?? now, to: dates[dates.length - 1] ?? now }] : []; });
      // Asked each time the app opens, so nothing is written when nothing is due.
      if (!next && !missed && !list.some((r) => (id === undefined || r.id === id) && dueNow(r, now).length && dueNow(r, now).length <= CATCH_UP)) {
        const ask = asks(list);
        return { message: ask.length ? askText(ask) : "No draft is due.", made: [], ask, undo: null };
      }
      const made: DraftOut[] = [];
      let undo: Undo | null = null, ask: AskOut[] = [], detail = "", more = true;
      for (let turn = 0; more; turn++) {
        const step = await change(ctx, now, async (d) => {
          const repeats = await Repeats.of(d), its: DraftOut[] = [];
          let left = false, said = "", back = "", changed = false;
          for (const r of id === undefined ? repeats.all : [pickRepeat(repeats.all, { id })]) {
            const dates = dueNow(r, now), name = r.template.client.name;
            if (next) {
              const got = makeNext(d, repeats, r, now);
              if (!got) throw refuse("It has ended, so there is no next one. Change when it ends first.", "conflict");
              its.push(got.made); said = `Dated ${longDay(got.made.date)}. ${nextText(got.r, now)}`; back = `Take back ${got.made.number}`;
            } else if (dates.length && (missed || dates.length <= CATCH_UP)) {
              const last = dates[dates.length - 1] ?? now, room = AT_ONCE - its.length;
              const got = missed === "none" ? { r: repeats.put(from(r, addDays(now, 1))), made: [] } : catchUp(d, repeats, missed === "latest" ? from(r, last) : r, now, room);
              its.push(...got.made); left ||= dueNow(got.r, now).length > 0; changed = true;
              if (missed) { said = `${missed === "all" ? "" : missed === "latest" ? `Left out ${datesWord(dates.length - 1)} before it. ` : ""}${nextText(got.r, now)}`; back = `Put the missed dates of ${name} back`; }
            }
          }
          // Taking back what was made by itself takes the drafts away. Their dates stay done, or they would be there again at once.
          const own = its.length || changed ? undoing(d.remember(next || missed ? repeats.undoing() : {}), back || `Take back ${its.length === 1 ? its[0]?.number : draftsWord(its.length)}`) : null;
          return { its, left, said, own, ask: asks(repeats.all) };
        });
        made.push(...step.its);
        ({ ask } = step); detail = step.said || detail; more = step.left;
        undo = turn || more ? null : step.own;
      }
      const [only] = made;
      return {
        made, ask, undo, message: made.length === 1 && only ? `Made ${only.number} for ${only.client} as a draft.` : made.length ? `Made ${draftsWord(made.length)} from repeating invoices.` : missed === "none" ? "Left out the missed dates." : ask.length ? askText(ask) : "No draft is due.",
        ...(detail ? { detail } : made.length ? { detail: "Check them, then send them yourself." } : {}),
      };
    },

    async "invoices.repeat.step.v1"(input: RepeatWhich & { do: Step }, ctx: WorkerCtx): Promise<RepeatDid> {
      if (!STEPS.includes(input?.do)) throw refuse(`do must be one of ${STEPS.join(", ")}.`);
      return onRepeat(ctx, input, (r, now) => {
        const name = r.template.client.name, state = stateOfRepeat(r), next = nextOf(r);
        if (input.do === "resume") {
          if (state === "active") throw refuse(`The invoice for ${name} repeats already.`, "conflict");
          const { paused: _paused, ended: _ended, ...rest } = r, on = from(rest, now);
          if (!nextOf(on)) throw refuse("No date is left. Change when it ends first.", "conflict");
          return { r: on, message: `The invoice for ${name} repeats again.`, detail: `${nextText(on, now)} Dates in between are not made.`, back: `${r.paused ? "Pause" : "End"} it again` };
        }
        if (!next) throw refuse(`The repeating invoice for ${name} has ended.`, "conflict");
        if (input.do === "skip") { const on = skipped(settled(r)); return { r: on, message: `Skipped ${shortDay(next, now)} for ${name}.`, detail: nextText(on, now), back: `Bring ${shortDay(next, now)} back` }; }
        if (input.do === "end") return { r: { ...r, ended: now }, message: `The invoice for ${name} no longer repeats.`, detail: "Invoices it made stay as they are.", back: `Let it repeat again` };
        if (r.paused) throw refuse(`The repeating invoice for ${name} is paused already.`, "conflict");
        return { r: { ...r, paused: true }, message: `Paused the repeating invoice for ${name}.`, detail: "No drafts are made until you resume it.", back: "Resume it" };
      });
    },

    async "invoices.repeat.delete.v1"(input: RepeatWhich, ctx: WorkerCtx) {
      return change(ctx, dayOf(new Date()), async (d) => {
        const repeats = await Repeats.of(d), r = pickRepeat(repeats.all, input), name = r.template.client.name;
        repeats.drop(r);
        return { message: `Deleted the repeating invoice for ${name}.`, detail: "Invoices it made stay as they are.", undo: undoing(d.remember(repeats.undoing()), `Bring back the repeating invoice for ${name}`) };
      });
    },
  };
}

const askText = (ask: readonly AskOut[]): string => `${ask.map((a) => `${datesWord(a.count)} of ${a.client}`).join(" and ")} went by. Ask which to make: all, only the latest, or none.`;
