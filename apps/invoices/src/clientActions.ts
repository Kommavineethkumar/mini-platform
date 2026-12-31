// The actions about one client: everything there is of them with a statement for a time, and a change of the details that are kept for the
// next invoices. What was written already is never touched by either.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type RowOut, rowOut, type WaitingOut } from "./answers";
import { habitOf, habitText, invoicedOf, nameKey, renamed, theirs, type Who, whoIs } from "./client";
import { dayFrom, textOf } from "./content";
import { dayOf } from "./days";
import { type Client, type Invoice, NAME_MAX, type Party, type Row, TEXT_MAX, waitingOf } from "./invoice";
import { toDecimal } from "./money";
import { byAnswer, invoiceFrom, type QuoteRow } from "./quote";
import { type QuoteRowOut, quoteRowOut } from "./quoteAnswers";
import { quote, readQuotes } from "./quoteStore";
import { nextOf, type Repeat, rhythmText, type RepeatState, stateOfRepeat } from "./repeat";
import { readRepeats, Repeats } from "./repeatStore";
import { currenciesOf, daysOf, type Entry, firstDay, isPeriod, PERIODS, type StatementPeriod, statementOf, type StatementSheet, statementText } from "./statement";
import { change, clients, type Draft, invoice, read, refuse, type Undoable, usualOf } from "./store";
import { sumsOf } from "./sums";
import { plainWriter } from "./words";
import type { ClientOut, Did, Undo } from "./worker";

export interface StatementOut {
  currency: string; from: string; to: string;
  before: number; invoiced: number; paid: number; /** Only where there is some. */ credited?: number; givenBack?: number; balance: number; overdue: number | null;
  entries: Entry[];
  /** The whole statement as text, for an email. */
  text: string;
}
export interface ClientRepeatOut { id: string; when: string; state: RepeatState; next: string | null; total: number; currency: string }
export interface ClientPageOut {
  today: string;
  name: string; address: string; taxNumber: string; kept: boolean;
  /** Other names that their earlier invoices have. */
  before: string[];
  owed: WaitingOut[];
  invoiced: { currency: string; thisYear: number; inAll: number; count: number }[];
  /** Null with fewer than three paid invoices. */
  pays: { daysAfterDue: number; invoices: number; words: string } | null;
  invoices: RowOut[]; count: number; more: number;
  quotes: QuoteRowOut[]; repeats: ClientRepeatOut[];
  /** The currencies a statement can be in. */
  currencies: string[];
  statement?: StatementOut;
}
export interface ClientAsk { client: string; period?: StatementPeriod; from?: string; to?: string; currency?: string; limit?: number }
export type ClientSaved = Omit<Did, "undo"> & { undo: Undo | null; already?: true; client: ClientOut };

export type ClientActions = {
  "invoices.client.get.v1": { input: ClientAsk; output: ClientPageOut };
  "invoices.client.save.v1": { input: { client: string; name?: string; address?: string; taxNumber?: string }; output: ClientSaved };
};

const LIMIT = 50, LIMIT_MAX = 2000, QUOTES_SHOWN = 100;
const today = (): string => dayOf(new Date());

export const partyOf = ({ name, address, taxNumber }: Party): Party => ({ name, address, taxNumber });
const same = (a: Client, b: Client): boolean => JSON.stringify([partyOf(a), a.before ?? []]) === JSON.stringify([partyOf(b), b.before ?? []]);

/** Puts a kept client back as they were before a change of their details. */
export function unkeep(d: Draft, { was, now }: NonNullable<Undoable["kept"]>): void {
  const at = d.clients.findIndex((c) => c.id === now.id), is = d.clients[at];
  if (!is || !same(is, now)) throw refuse(`${now.name} was changed since, so this can no longer be taken back.`, "conflict");
  if (!was) { d.clients = d.clients.filter((c) => c !== is); return; }
  if (nameKey(was.name) !== nameKey(is.name) && d.clients.some((c) => c !== is && nameKey(c.name) === nameKey(was.name))) throw refuse(`${was.name} is another client now, so this can no longer be taken back.`, "conflict");
  const { before: _before, ...rest } = is;
  d.clients = d.clients.map((c) => (c === is ? { ...rest, ...partyOf(was), ...(was.before ? { before: was.before } : {}) } : c));
}

/** What a change left for the next invoice goes with it: a client's details and the usual tax are as they were, where nothing came after it. */
export function unlast(d: Draft, { clients, usual }: NonNullable<Undoable["last"]>): void {
  const now = (a: object, b: object): boolean => JSON.stringify(a) === JSON.stringify(b);
  d.clients = d.clients.map((c) => clients.find((x) => x.now.id === c.id && now(x.now, c))?.was ?? c);
  if (usual && now(usualOf(d.book), usual.now)) Object.assign(d.book, usual.was);
}

type Dated = { client: string; date: string };
const spelledBy = (...lists: (readonly Dated[])[]): string[] => lists.flat().filter((x) => x.client).sort((a, b) => b.date.localeCompare(a.date)).map((x) => x.client);
const repeatName = (r: Repeat): Dated => ({ client: r.template.client.name, date: "" });

/** Whom is meant: by the name in full, or by a part that fits only one. */
function pickClient(given: unknown, kept: readonly Client[], spelled: readonly string[]): Who {
  if (typeof given !== "string" || !given.trim()) throw refuse("Say which client: give their name.");
  const name = kept.find((c) => c.id === given)?.name ?? given.trim(), exact = whoIs(name, kept, spelled);
  if (exact.kept || spelled.some((n) => exact.has(n))) return exact;
  const words = nameKey(name).split(/\s+/), found = new Map<string, Who>();
  for (const n of [...kept.map((c) => c.name), ...spelled]) if (words.every((x) => nameKey(n).includes(x))) { const w = whoIs(n, kept, spelled); found.set(nameKey(w.name), w); }
  const [only, ...others] = found.values();
  if (!only) throw refuse(`No client is called ${name}.`, "not_found");
  if (others.length) throw refuse(`Several clients fit “${name}”. Say which one: ${[...found.values()].slice(0, 6).map((w) => w.name).join(", ")}${found.size > 6 ? ` or ${found.size - 6} more` : ""}.`, "conflict");
  return only;
}

/** What a client who is not kept had on the last thing that was written for them. */
async function lastParty(ctx: WorkerCtx, who: Who, rows: readonly Row[], quotes: readonly QuoteRow[], repeats: readonly Repeat[]): Promise<Invoice | null> {
  const latest = <T extends Dated>(list: readonly T[]): T | undefined => list.filter((x) => who.has(x.client)).sort((a, b) => b.date.localeCompare(a.date))[0];
  const row = latest(rows), q = latest(quotes), repeat = repeats.find((r) => who.has(r.template.client.name));
  const it = row && (!q || row.date >= q.date) ? await invoice(ctx, row.id) : q ? await quote(ctx, q.id) : null;
  return it ? (it as unknown as Invoice) : repeat ? (repeat.template as unknown as Invoice) : null;
}

/** The days a statement is about: a named time, or from one day to another. */
function daysFrom(ask: ClientAsk, now: string, first: string): { from: string; to: string } {
  const { period, from, to } = ask;
  if (period !== undefined && !isPeriod(period)) throw refuse(`period must be one of ${PERIODS.join(", ")}.`);
  if (period !== undefined && (from !== undefined || to !== undefined)) throw refuse("Give a period, or from and to, not both.");
  if (period !== undefined) return daysOf(period, now, first);
  const end = to === undefined ? now : dayFrom(to, "to"), start = from === undefined ? (first < end ? first : end) : dayFrom(from, "from");
  if (end > now) throw refuse("A statement ends today or on an earlier day.");
  if (start > end) throw refuse("The first day is after the last one. Choose an earlier first day.");
  return { from: start, to: end };
}

export function clientActions({ newId, undoing, clientOut }: { newId: (kind: string) => string; undoing: (token: string, title: string) => Undo; clientOut: (c: Client) => ClientOut }) {
  return {
    async "invoices.client.get.v1"(ask: ClientAsk, ctx: WorkerCtx): Promise<ClientPageOut> {
      const now = today(), [{ book, rows }, kept, quotes, repeats] = await Promise.all([read(ctx, now), clients(ctx), readQuotes(ctx).then((q) => q.rows, () => []), readRepeats(ctx).then((r) => r.list, () => [])]);
      const who = pickClient(ask?.client, kept, spelledBy(rows, quotes, repeats.map(repeatName))), mine = theirs(rows, who, now), currencies = currenciesOf(mine);
      const party = who.kept ? partyOf(who.kept) : { ...partyOf((await lastParty(ctx, who, rows, quotes, repeats))?.client ?? { name: "", address: "", taxNumber: "" }), name: who.name };
      const shown = mine.slice(0, typeof ask.limit === "number" && ask.limit >= 1 ? Math.min(LIMIT_MAX, Math.floor(ask.limit)) : LIMIT), habit = habitOf(mine, now);
      const out: ClientPageOut = {
        today: now, ...party, kept: !!who.kept, before: [...new Map([...mine.map((r) => r.client), ...(who.kept?.before ?? [])].filter((n) => nameKey(n) !== nameKey(who.name) && who.has(n)).map((n) => [nameKey(n), n])).values()],
        owed: waitingOf(mine, now).map((x) => ({ ...x, total: toDecimal(x.total, x.currency), overdue: toDecimal(x.overdue, x.currency) })),
        invoiced: invoicedOf(mine, now).map((x) => ({ currency: x.currency, thisYear: toDecimal(x.year, x.currency), inAll: toDecimal(x.all, x.currency), count: x.count })),
        pays: habit && { daysAfterDue: habit.days, invoices: habit.count, words: `${habitText(habit)}.` },
        invoices: shown.map((r) => rowOut(r, now)), count: mine.length, more: mine.length - shown.length,
        quotes: quotes.filter((q) => who.has(q.client)).sort(byAnswer(now, (q) => !!invoiceFrom(q, rows))).slice(0, QUOTES_SHOWN).map((q) => quoteRowOut(q, rows, now)),
        repeats: repeats.filter((r) => who.has(r.template.client.name)).map((r) => ({ id: r.id, when: rhythmText(r), state: stateOfRepeat(r), next: nextOf(r), total: toDecimal(sumsOf(r.template).total, r.template.currency), currency: r.template.currency })),
        currencies,
      };
      if (ask.period === undefined && ask.from === undefined && ask.to === undefined) return out;
      const code = typeof ask.currency === "string" && ask.currency.trim() ? ask.currency.trim().toUpperCase() : currencies[0] ?? (who.kept?.currency || book.currency);
      if (ask.currency !== undefined && !currencies.includes(code)) throw refuse(currencies.length ? `Nothing was invoiced to ${who.name} in ${code}. There is ${currencies.join(", ")}.` : `Nothing was sent to ${who.name} yet.`, "not_found");
      const s = statementOf(mine, code, daysFrom(ask, now, firstDay(mine, code, now)), now), dec = (n: number): number => toDecimal(n, code), sheet: StatementSheet = { ...s, me: book.details, client: party };
      return { ...out, statement: {
        currency: code, from: s.from, to: s.to, before: dec(s.before), invoiced: dec(s.invoiced), paid: dec(s.paid), ...(s.credited ? { credited: dec(s.credited) } : {}), ...(s.refunded ? { givenBack: dec(s.refunded) } : {}), balance: dec(s.balance), overdue: s.overdue === null ? null : dec(s.overdue),
        entries: s.rows.map((e) => ({ ...e, amount: dec(e.amount), balance: dec(e.balance) })), text: statementText(sheet, plainWriter),
      } };
    },

    async "invoices.client.save.v1"(input: ClientActions["invoices.client.save.v1"]["input"], ctx: WorkerCtx): Promise<ClientSaved> {
      const now = today(), { client, name, address, taxNumber } = input ?? {};
      if (name === undefined && address === undefined && taxNumber === undefined) throw refuse("Give what to change: name, address or taxNumber.");
      return change<ClientSaved>(ctx, now, async (d) => {
        const repeats = await Repeats.of(d), quotes = await readQuotes(ctx).then((q) => q.rows, () => []), rows = d.rows();
        const who = pickClient(client, d.clients, spelledBy(rows, quotes, repeats.all.map(repeatName))), last = who.kept ? null : await lastParty(ctx, who, rows, quotes, repeats.all);
        const was = who.kept ?? null, old: Client = was ?? { address: last?.client.address ?? "", taxNumber: last?.client.taxNumber ?? "", name: who.name, id: newId("c"), currency: last?.currency ?? "", taxes: last?.taxes ?? [], inclusive: last?.inclusive ?? false };
        const to: Party = {
          name: name === undefined ? old.name : textOf(name, "The client's name", NAME_MAX), address: address === undefined ? old.address : textOf(address, "The client's address", TEXT_MAX, true),
          taxNumber: taxNumber === undefined ? old.taxNumber : textOf(taxNumber, "The client's tax number", 60),
        };
        if (!to.name) throw refuse("Type the client's name.");
        const other = whoIs(to.name, d.clients).kept;
        if (other && other !== was) throw refuse(`${other.name} is another client${nameKey(other.name) === nameKey(to.name) ? "" : ` who was called ${to.name} before`}. Type another name.`, "conflict");
        const next = renamed(old, to);
        if (was && same(was, next)) return { client: clientOut(was), message: `${was.name} has those details already.`, already: true, undo: null };
        d.clients = was ? d.clients.map((c) => (c === was ? next : c)) : [next, ...d.clients];
        // The ones that repeat are written later, so they follow. What was put on one of them alone stays.
        for (const r of repeats.all) {
          const its = r.template.client;
          if (!who.has(its.name)) continue;
          const party = { name: to.name, address: its.address === old.address ? to.address : its.address, taxNumber: its.taxNumber === old.taxNumber ? to.taxNumber : its.taxNumber };
          if (JSON.stringify(party) !== JSON.stringify(partyOf(its))) repeats.put({ ...r, template: { ...r.template, client: party } });
        }
        const token = d.remember({ kept: { was, now: next }, ...repeats.undoing() });
        return { client: clientOut(next), message: `Saved the details of ${next.name}.`, detail: "They stand on the next invoices. The ones you wrote already stay as they are.", undo: undoing(token, `Put ${old.name} back as they were`) };
      });
    },
  };
}
