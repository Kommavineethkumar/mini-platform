// Writing an invoice: whom it is for, what for, the days, and what few invoices need folded away. The total follows while the
// person types. What is missing about themselves is asked for here, in its place, the first time.
import { mini } from "@mini/sdk";
import { BusyButton, Button, Checkbox, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, IconButton, LinkButton, RollingTally, Segmented, Select, TextArea, useKeepClear, useKeepFocus, useListMotion, useMakesRoom, useUnsaved } from "@mini/kit";
import { TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type InvoiceOut, minorOf, type RowOut } from "./answers";
import { keptAt } from "./client";
import type { Content } from "./content";
import { currencyOf } from "@mini/types/currencies";
import { addDays, dayOf, daysBetween, endOfNextMonth, isDay, shortDay } from "./days";
import { currencyOptions } from "./dialogs";
import { dueAfter, LINES_MAX, NAME_MAX, type Party, type Terms, termsOf } from "./invoice";
import { inField, readAmount, readQuantity, readRate, type Said, sameIn, toDecimal } from "./money";
import type { EarlierLine } from "./earlier";
import { isSeveral, type PastedLine, readPasted } from "./pasted";
import { inParts, LineRates, MIXED_HINT, MIXED_LABEL, ownTaxes, type OwnRates, type Rate, ratesOf, rateText, taxesIn, wrongRate } from "./LineRates";
import { api, messageOf, w } from "./shared";
import { type Priced, sumsOf } from "./sums";
import { useEarlier, WhatField } from "./WhatField";
import type { Added, ClientOut, SetupOut } from "./worker";

/** Clients offered under the box while a name is typed. */
const OFFERED = 5;
/** Days to pay in that are a press away, beside the person's usual ones. */
const DAYS = [0, 7, 14, 30];

/** Invoices of a client that are looked at for the last one. */
const LOOK_MOST = 200;

interface LineText extends OwnRates { key: number; what: string; quantity: string; price: string }
type Taxes = "none" | "one" | "two";
type Mine = { name: string; address: string; howToPay: string };

const BLANK_RATE: Rate = { name: "", rate: "" };
const isEmpty = (l: LineText): boolean => !l.what.trim() && !l.price.trim();
/** What a line is for, short enough to stand on a button. */
const short = (s: string): string => { const all = [...s]; return all.length > 24 ? `${all.slice(0, 23).join("").trimEnd()}…` : s; };
const partsIn = (r: Said): number => ("value" in r ? r.value : 0);

/** What the form reads of the paper that is changed. */
export type Written = Pick<InvoiceOut, "id" | "number" | "client" | "clientAddress" | "clientTaxNumber" | "lines" | "currency" | "taxes" | "usualTaxes" | "pricesIncludeTax" | "discount" | "discountPercent" | "date" | "due" | "note" | "sentOn">;
type Extra = Record<string, unknown>;
/** What the form does otherwise when it writes a quote (QuotesView.tsx): its words, its numbers, what else stands on it and where it is saved. */
export interface OtherForm {
  word: "quote"; number: string; days: number; offers: readonly number[]; until: string; untilWords: (days: number) => string;
  extra: Extra;
  fields: (value: Extra, put: (change: Extra) => void) => ComponentChildren;
  /** Rejects with what went wrong. Of one that is changed it gets only what was changed here. */
  save: (content: Content, extra: Extra, changeSent: boolean) => Promise<void>;
  /** The one that is changed as it is kept now: it may have been sent from elsewhere. */
  now: () => Promise<Pick<Written, "client" | "sentOn">>;
}

export function Editor({ setup, of, sent = [], whom, other, onSaved, onClose, onDetails }: { setup: SetupOut; /** The one that is changed; a new one without it. */ of?: Written; other?: OtherForm; /** The first lines of a new one, from another app. */ sent?: PastedLine[]; /** Whom a new one is for, when it was begun from their page. */ whom?: Party; /** Without it, `other` says what comes after. */ onSaved?: (r: Added) => void; onClose: () => void; onDetails: () => void }) {
  const word = other?.word ?? "invoice", nextNumber = other?.number ?? setup.nextNumber, usualDays = other?.days ?? setup.dueDays, usual: Terms = { dueDays: usualDays, ...(!other && setup.dueEndOfNextMonth ? { dueEndOfNextMonth: true } : {}) };
  const today = dayOf(new Date()), theirs = whom && setup.clients.find((c) => c.name === whom.name), [start] = useState(() => (of ? taxesIn(of) : { taxes: theirs?.taxes ?? setup.taxes, extra: [] })), startTaxes = start.taxes, startCode = of?.currency ?? (theirs?.currency || setup.currency.code);
  const [client, setClient] = useState(of?.client ?? whom?.name ?? ""), [address, setAddress] = useState(of?.clientAddress ?? whom?.address ?? ""), [taxNumber, setTaxNumber] = useState(of?.clientTaxNumber ?? whom?.taxNumber ?? "");
  const keys = useRef(0), blank = (): LineText => ({ key: ++keys.current, what: "", quantity: "1", price: "", rates: [] });
  const [lines, setLines] = useState<LineText[]>(() => (of?.lines.length ? of.lines.map((l) => ({ key: ++keys.current, what: l.what, quantity: String(l.quantity), price: inField(minorOf(l.price, startCode), startCode), ...ratesOf(l, startTaxes) })) : sent.length ? sent.map((l) => ({ ...blank(), ...l })) : [blank()]));
  /** The lines as they were before several were put in at once. */
  const [before, setBefore] = useState<{ lines: LineText[]; count: number; /** The number of the invoice they came from, when they were not pasted. */ from?: string; /** The tax as it was, where theirs came along. */ tax?: () => void } | null>(null);
  /** The last invoice of this client, whose lines can be used again. */
  const [latest, setLatest] = useState<RowOut | null>(null);
  const [removed, setRemoved] = useState<{ line: LineText; at: number } | null>(null);
  const [code, setCode] = useState(startCode), [taxes, setTaxes] = useState<Taxes>(startTaxes.length > 1 ? "two" : startTaxes.length ? "one" : "none");
  const [first, setFirst] = useState<Rate>(startTaxes[0] ? rateText(startTaxes[0]) : BLANK_RATE), [second, setSecond] = useState<Rate>(startTaxes[1] ? rateText(startTaxes[1]) : BLANK_RATE), [inclusive, setInclusive] = useState(of?.pricesIncludeTax ?? theirs?.pricesIncludeTax ?? setup.pricesIncludeTax);
  /** Some lines have a rate of their own. `extra`: taxes that stand here only because a line has them. */
  const [mixed, setMixed] = useState(!!of?.usualTaxes), [extraTaxes, setExtraTaxes] = useState(start.extra);
  const [off, setOff] = useState<"percent" | "amount">(of?.discount && of.discountPercent === null ? "amount" : "percent"), [discount, setDiscount] = useState(!of?.discount ? "" : of.discountPercent === null ? inField(minorOf(of.discount, startCode), startCode) : String(of.discountPercent));
  const [date, setDate] = useState(of?.date ?? today), [due, setDue] = useState(of?.due ?? dueAfter(today, usual)), [monthEnd, setMonthEnd] = useState(!other && !!(of ? termsOf(of.date, of.due, usual) : usual).dueEndOfNextMonth), [given, setGiven] = useState(of?.number ?? null), [note, setNote] = useState(of?.note ?? ""), [extra, setExtra] = useState<Extra>(other?.extra ?? {});
  /** One that was not typed is the next free one, also when another invoice is written meanwhile. */
  const [ofDay, setOfDay] = useState<{ date: string; number: string } | null>(null), ownNumber = ofDay?.date === date ? ofDay.number : nextNumber, number = given ?? ownNumber, earlier = useEarlier(code);
  const [me] = useState(setup.details), [mine, setMine] = useState<Mine>({ name: me.name, address: me.address, howToPay: me.howToPay }), [asks] = useState(() => !of?.sentOn && (!me.name || (!other && !me.howToPay)));
  const [wrong, setWrong] = useState<{ at: string; text: string } | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [leaving, setLeaving] = useState(false), [more, setMore] = useState(!!of?.discount);
  const form = useRef<HTMLFormElement>(null), box = useRef<HTMLDivElement>(null), bar = useRef<HTMLDivElement>(null), rows = useRef<HTMLUListElement>(null), extras = useRef<HTMLDivElement>(null), hadTaxes = useRef(taxes);
  useKeepFocus(box);
  useKeepClear(mini.ui, () => bar.current);
  // A line that is added, removed or put back, and the fields a tax asks for. The total rolls when one of these changed it, not while its numbers are typed.
  useListMotion(rows, lines.map((l) => String(l.key)));
  useMakesRoom(extras, taxes, taxes === "two" && hadTaxes.current === "one" ? ":scope > .rate ~ .rate" : hadTaxes.current === "none" ? ":scope > :is(.rate, .mini-check)" : ":not(*)");
  useLayoutEffect(() => { hadTaxes.current = taxes; });

  const rates = taxes === "none" ? [] : taxes === "one" ? [first] : [first, second], itsOwn = (l: LineText) => { const own = mixed ? ownTaxes(l, rates, extraTaxes) : undefined; return own ? { taxes: own } : {}; };
  const readIn = (list: readonly LineText[]): Priced["lines"] => list.map((l) => { const { taxes: own } = itsOwn(l); return { what: l.what, quantity: partsIn(readQuantity(l.quantity.trim() || "1")), price: partsIn(readAmount(l.price, code)), ...(own ? { taxes: inParts(own) } : {}) }; });
  /** What the invoice says, in the parts that are kept together: another currency or tax goes with every amount it is for. */
  const parts: Record<string, unknown> = { client, clientAddress: address, clientTaxNumber: taxNumber, lines: lines.filter((l) => !isEmpty(l)).map((l) => ({ what: l.what, quantity: l.quantity, price: l.price, ...itsOwn(l) })), discount: discount.trim() && [off, discount], taxes: rates, inclusive, date, due, note, code };
  const [asOpened] = useState(parts);
  const typed = JSON.stringify([client, address, taxNumber, lines.map(({ key: _key, ...l }) => l), code, taxes, first, second, inclusive, mixed, off, discount, date, due, given, note, mine, extra]);
  const [opened] = useState(typed);
  // Kept while it is typed, so that Mini closing loses none of it. A new one keeps its days, currency and tax with the words: they are what its prices were typed for.
  const bare = (list: readonly LineText[]) => list.map(({ key: _key, ...l }) => l), usualRates = setup.taxes.map(rateText);
  const kept = useKeptForm(mini, `${other ? "quote" : "invoice"} ${of?.id ?? ""}`.trim(), client.trim(), { client, address, taxNumber, lines: bare(lines), code, taxes, first, second, inclusive, mixed, off, discount, date, due, monthEnd, given, note, mine, extra }, (v) => {
    setClient(v.client); setAddress(v.address); setTaxNumber(v.taxNumber); setLines(v.lines.map((l) => ({ ...l, key: ++keys.current }))); setCode(v.code); setTaxes(v.taxes); setFirst(v.first); setSecond(v.second); setInclusive(v.inclusive); setMixed(v.mixed);
    setOff(v.off); setDiscount(v.discount); setDate(v.date); setDue(v.due); setMonthEnd(v.monthEnd); setGiven(v.given); setNote(v.note); setMine(v.mine); setExtra(v.extra); setBefore(null); setRemoved(null); setMore(!!v.discount);
  }, of || !(whom || sent.length) ? undefined : {
    client: "", address: "", taxNumber: "", lines: bare([blank()]), code: setup.currency.code, taxes: usualRates.length > 1 ? "two" : usualRates.length ? "one" : "none", first: usualRates[0] ?? BLANK_RATE, second: usualRates[1] ?? BLANK_RATE, inclusive: setup.pricesIncludeTax,
  }, of ? [] : ["code", "taxes", "first", "second", "inclusive", "date", "due", "monthEnd"]);
  useUnsaved(typed !== opened);
  useEffect(() => { form.current?.querySelector<HTMLElement>(of?.client || whom ? '[name="what"]' : '[name="client"]')?.focus({ preventScroll: true }); }, []);

  // One of December that is written in January has a number of the old year. Until it is known the usual one stands there, and saving gives the right one.
  useEffect(() => {
    if (of || other || !isDay(date) || date >= today) return;
    let on = true;
    api.call("invoices.setup.v1", { date }).then((s) => { if (on) setOfDay({ date, number: s.nextNumber }); }, () => { /* saving says what is wrong */ });
    return () => { on = false; };
  }, [date, nextNumber]);

  /** Setting one field clears what was said about any. */
  const put = <T,>(set: (v: T) => void) => (v: T): void => { setWrong(null); setError(""); set(v); };
  const err = (at: string): string | undefined => (wrong?.at === at ? wrong.text : undefined);

  const sums = useMemo(() => {
    const cut = off === "percent" ? partsIn(readRate(discount)) : partsIn(readAmount(discount, code));
    return sumsOf({
      lines: readIn(lines),
      ...(cut ? { discount: off === "percent" ? { percent: cut } : { amount: cut } } : {}), taxes: rates.map((t) => ({ name: t.name, rate: partsIn(readRate(t.rate)) })), inclusive,
    });
  }, [typed]);

  /** Another currency for the same numbers: what was typed is still what it was, also in a line that can be put back. */
  function switchTo(next: string): void {
    const again = (l: LineText): LineText => ({ ...l, price: sameIn(l.price, code, next) });
    setCode(next);
    setLines(lines.map(again));
    if (off === "amount") setDiscount(sameIn(discount, code, next));
    if (removed) setRemoved({ ...removed, line: again(removed.line) });
    if (before) setBefore({ ...before, lines: before.lines.map(again) });
  }

  // ---------------------------------------------------------------- the client
  const words = client.trim().toLowerCase(), known = setup.clients[keptAt(setup.clients, client)];
  const offered = known ? [] : setup.clients.filter((c) => c.name.toLowerCase().includes(words)).slice(0, OFFERED);
  function taxLike([a, b]: readonly { name: string; rate: number }[]): void {
    setTaxes(b ? "two" : a ? "one" : "none");
    if (a) setFirst(rateText(a));
    if (b) setSecond(rateText(b));
  }
  function fill(c: ClientOut): void {
    put(setClient)(c.name);
    setAddress(c.address); setTaxNumber(c.taxNumber);
    if (!of) {
      if (c.currency) switchTo(c.currency);
      taxLike(c.taxes);
      setInclusive(c.pricesIncludeTax);
    }
  }
  function take(c: ClientOut): void {
    fill(c);
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[name="what"]')?.focus());
  }

  /** A name typed in full is the client that is kept: the details come along as with a press on it, unless some were typed. */
  const leaveClient = (): void => { if (!of && known && !address.trim() && !taxNumber.trim()) fill(known); };
  const nothing = lines.every(isEmpty), whose = !of && nothing && known ? known.name : "";
  useEffect(() => {
    if (!whose) { setLatest(null); return; }
    let on = true;
    // Only a help: when it cannot be read, the form works as it does without.
    api.call("invoices.client.get.v1", { client: whose, limit: LOOK_MOST }).then((r) => {
      if (on) setLatest(r.invoices.filter((x) => x.total > 0 && !x.cancelledOn).sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))[0] ?? null);
    }, () => { if (on) setLatest(null); });
    return () => { on = false; };
  }, [whose]);
  async function sameLines(from: RowOut): Promise<void> {
    try {
      const got = await api.call("invoices.get.v1", { id: from.id }), { lines: its, currency } = got, theirTaxes = got.usualTaxes ? taxesIn(got) : null;
      // Lines with another rate bring the taxes along that they are different from, and take them away again.
      setBefore({ lines, count: its.length, from: from.number, ...(theirTaxes ? { tax: () => { setTaxes(taxes); setFirst(first); setSecond(second); setInclusive(inclusive); setMixed(mixed); setExtraTaxes(extraTaxes); } } : {}) }); setRemoved(null);
      setCode(currency);
      if (theirTaxes) { put(taxLike)(theirTaxes.taxes); setInclusive(got.pricesIncludeTax); setMixed(true); setExtraTaxes(theirTaxes.extra); }
      put(setLines)(its.map((l) => ({ key: ++keys.current, what: l.what, quantity: String(l.quantity), price: inField(minorOf(l.price, currency), currency), ...ratesOf(l, theirTaxes?.taxes ?? []) })));
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[name="what"]')?.focus());
    } catch (e) { setError(messageOf(e)); }
  }

  // ---------------------------------------------------------------- the lines
  const setLine = (key: number, change: Partial<LineText>): void => put(setLines)(lines.map((l) => (l.key === key ? { ...l, ...change } : l)));
  /** What was billed before, with the price and the tax it had then. A tax that is not on this invoice yet comes along, with 0 % for the other lines. */
  function putEarlier(l: LineText, was: EarlierLine): void {
    const added = (was.taxes ?? []).filter((t) => !rates.some((r) => r.name === t.name)).slice(0, Math.max(0, 2 - rates.length)).map((t): Rate => ({ name: t.name, rate: "0" })), all = [...rates, ...added];
    if (was.taxes) { setMixed(true); if (added.length) { setTaxes(all.length > 1 ? "two" : "one"); if (all[0]) setFirst(all[0]); if (all[1]) setSecond(all[1]); setExtraTaxes([...extraTaxes, ...added.map((t) => t.name)]); } }
    const own = was.taxes ? ratesOf(was, all.map((r) => ({ name: r.name, rate: 0 }))) : { rates: [] };
    put(setLines)(lines.map((x) => (x.key === l.key ? { key: l.key, what: was.what, quantity: l.quantity, price: was.price === null ? l.price : inField(minorOf(was.price, code), code), ...own } : x)));
  }
  function addLine(): void {
    setLines([...lines, blank()]);
    requestAnimationFrame(() => [...(form.current?.querySelectorAll<HTMLElement>('[name="what"]') ?? [])].pop()?.focus());
  }
  /** A line with words or a price in it can be put back where it stood, until another one is removed. */
  function removeLine(l: LineText, at: number): void {
    put(setLines)(lines.length === 1 ? [blank()] : lines.filter((x) => x !== l));
    setBefore(null);
    if (!isEmpty(l)) setRemoved({ line: l, at });
  }
  /** Several lines on the clipboard, or a row of a table, are several lines here too. They take the place of an empty one. */
  function pasteLines(e: ClipboardEvent, l: LineText, at: number): void {
    const text = e.clipboardData?.getData("text/plain") ?? "", box = e.target as HTMLInputElement;
    if (box.name !== "what" || !isSeveral(text)) return;
    const read = readPasted(text, code), room = LINES_MAX - lines.length + (isEmpty(l) ? 1 : 0), added = read.slice(0, Math.max(0, room)).map((x) => ({ ...blank(), ...x }));
    if (!added.length) return;
    e.preventDefault();
    put(setLines)([...lines.slice(0, isEmpty(l) ? at : at + 1), ...added, ...lines.slice(at + 1)]);
    setRemoved(null); setBefore({ lines, count: added.length });
    // On to the first price that is still missing, else to the last of them.
    const next = added.find((x) => !x.price), i = (isEmpty(l) ? at : at + 1) + (next ? added.indexOf(next) : added.length - 1);
    requestAnimationFrame(() => form.current?.querySelectorAll<HTMLElement>(`[name="${next ? "price" : "what"}"]`)[i]?.focus());
  }
  function takeOut(): void {
    if (!before) return;
    put(setLines)(before.lines);
    before.tax?.();
    setBefore(null);
    requestAnimationFrame(() => [...(form.current?.querySelectorAll<HTMLElement>('[name="what"]') ?? [])].pop()?.focus());
  }
  function putBack(): void {
    if (!removed) return;
    const { line, at } = removed, [only] = lines, rest = lines.length === 1 && only && isEmpty(only) ? [] : lines;
    put(setLines)([...rest.slice(0, at), line, ...rest.slice(at)]);
    setRemoved(null);
    requestAnimationFrame(() => form.current?.querySelectorAll<HTMLElement>('[name="what"]')[Math.min(at, rest.length)]?.focus());
  }
  const goesOn = (e: KeyboardEvent): boolean => e.key === "Enter" && !e.isComposing && !e.metaKey && !e.ctrlKey && (e.target as HTMLElement).tagName === "INPUT";
  /** Enter after the client goes to the first line while nothing is on the invoice: it would be saved empty. */
  function clientKey(e: KeyboardEvent): void {
    if (!goesOn(e) || (e.target as HTMLInputElement).name !== "client" || !client.trim() || !lines.every(isEmpty)) return;
    e.preventDefault();
    form.current?.querySelector<HTMLElement>('[name="what"]')?.focus();
  }
  /** Enter after the words goes to a price that is still missing. In the last line it adds the next one; in one that is still empty, and anywhere else, it saves. */
  function lineKey(e: KeyboardEvent, i: number): void {
    const l = lines[i];
    if (!goesOn(e) || !l || isEmpty(l)) return;
    if ((e.target as HTMLInputElement).name === "what" && !l.price.trim()) {
      e.preventDefault();
      (e.currentTarget as HTMLElement).querySelector<HTMLElement>('[name="price"]')?.focus();
    } else if (i === lines.length - 1) { e.preventDefault(); addLine(); }
  }

  // ---------------------------------------------------------------- saving
  function check(): { at: string; text: string } | Content {
    const filled = lines.filter((l) => !isEmpty(l)), out: NonNullable<Content["lines"]> = [];
    for (const l of filled) {
      const quantity = readQuantity(l.quantity.trim() || "1"), price = readAmount(l.price, code);
      if (!l.what.trim()) return { at: `what ${l.key}`, text: "Say what it is for." };
      if ("help" in quantity) return { at: `quantity ${l.key}`, text: quantity.help };
      if ("help" in price) return { at: `price ${l.key}`, text: l.price.trim() ? price.help : "Type the price of one." };
      const other = mixed && wrongRate(l, rates);
      if (other) return other;
      out.push({ what: l.what, quantity: quantity.value / 1000, price: toDecimal(price.value, code), ...itsOwn(l) });
    }
    if (!client.trim() && !out.length) return { at: "client", text: `Say who the ${word} is for, or add a line.` };
    for (const [i, t] of rates.entries()) {
      const rate = readRate(t.rate);
      if (!t.name.trim()) return { at: `tax ${i}`, text: "Type what it is called, like VAT." };
      if ("help" in rate) return { at: `rate ${i}`, text: rate.help };
    }
    const cut = !discount.trim() ? null : off === "percent" ? readRate(discount) : readAmount(discount, code);
    if (cut && "help" in cut) return { at: "discount", text: cut.help };
    if (cut && off === "amount" && cut.value > sums.subtotal) return { at: "discount", text: "That is more than the lines come to." };
    if (!isDay(date)) return { at: "date", text: `Choose the day of the ${word}.` };
    if (!isDay(due)) return { at: "due", text: other ? "Choose the last day it holds." : "Choose the day it is due." };
    if (due < date) return { at: "due", text: "Choose a day after the date." };
    if (!number.trim()) return { at: "number", text: `Give it a number, like ${other ? "Q-0001" : "2026-001"}.` };
    return {
      client, clientAddress: address, clientTaxNumber: taxNumber, lines: out, discountPercent: cut && off === "percent" ? cut.value / 1000 : null, discountAmount: cut && off === "amount" ? toDecimal(cut.value, code) : null,
      taxes: rates.filter((t) => !(extraTaxes.includes(t.name) && !partsIn(readRate(t.rate)))).map((t) => ({ name: t.name, rate: partsIn(readRate(t.rate)) / 1000 })), pricesIncludeTax: inclusive, date, due, note, currency: code, ...(number.trim() === (of?.number ?? ownNumber) ? {} : { number }),
    };
  }
  /** Only what was changed here: what another window or the Agent changed meanwhile stays. */
  function changes(c: Content): Content {
    const same = (k: string): boolean => JSON.stringify(parts[k]) === JSON.stringify(asOpened[k]), money = !same("code");
    const { lines: l, discountPercent, discountAmount, taxes: t, pricesIncludeTax, currency, date: day, due: until, client: who, clientAddress, clientTaxNumber, note: said, number: called } = c;
    return {
      ...(same("client") ? {} : { client: who }), ...(same("client") && same("clientAddress") ? {} : { clientAddress }), ...(same("client") && same("clientTaxNumber") ? {} : { clientTaxNumber }),
      ...(money ? { currency } : {}), ...(money || !same("lines") ? { lines: l } : {}), ...(money || !same("discount") ? { discountPercent, discountAmount } : {}),
      ...(same("taxes") ? {} : { taxes: t }), ...(same("inclusive") ? {} : { pricesIncludeTax }), ...(same("date") && same("due") ? {} : { date: day, due: until }), ...(same("note") ? {} : { note: said }), ...(called === undefined ? {} : { number: called }),
    };
  }
  /** Sent from elsewhere while the form was open: the person was told, and a second press changes it anyway. */
  const sentSince = useRef(false);
  async function save(): Promise<void> {
    if (busy) return;
    const content = check();
    if ("at" in content) {
      setWrong(content);
      if (/^(tax|rate|discount)/.test(content.at)) setMore(true);
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setBusy(true); setError("");
    try {
      const told = Object.fromEntries(Object.entries(mine).filter(([k, v]) => v.trim() !== me[k as keyof Mine]));
      if (asks && Object.keys(told).length) await api.call("invoices.setup.save.v1", told);
      const anyway = !!of?.sentOn || sentSince.current;
      if (other) { await other.save(of ? changes(content) : content, of ? Object.fromEntries(Object.entries(extra).filter(([k, v]) => v !== other.extra[k])) : extra, anyway); return; }
      onSaved?.(await (of ? api.call("invoices.update.v1", { id: of.id, set: changes(content), ...(anyway ? { changeSent: true } : {}) }) : api.call("invoices.create.v1", content)));
    } catch (e) {
      // The worker's own words are for the Agent. Here it was a draft when the form opened, and was sent from elsewhere since.
      const since = of && !of.sentOn && !sentSince.current && await (other ? other.now() : api.call("invoices.get.v1", { id: of.id })).catch(() => null);
      sentSince.current ||= !!since && !!since.sentOn;
      setError(since && since.sentOn ? `${of.number} was marked as sent while you were changing it, so ${since.client} may have it as it was. Press Save changes again to do it anyway.` : messageOf(e));
      setBusy(false);
    }
  }
  const leave = (): void => { if (typed === opened) onClose(); else setLeaving(true); };

  const { symbol, name: codeName } = currencyOf(code), money = (n: number): string => w.full(n, code), quick = daysBetween(date, due);
  const about = [rates.length ? `${rates.map((t) => `${t.name || "Tax"} ${t.rate || "0"}%`).join(" and ")}${inclusive ? " in the prices" : ""}` : "No tax", ...(lines.some((l) => itsOwn(l).taxes) ? ["another rate on some lines"] : []), discount.trim() ? "a discount" : "no discount", codeName].join(", ");
  const rate = (i: number, t: Rate, set: (t: Rate) => void) => (
    <div class="rate" key={i}>
      <Field label={taxes === "two" ? `Name of tax ${i + 1}` : "Name of the tax"} value={t.name} onInput={(v) => put(set)({ ...t, name: v })} placeholder={taxes === "two" ? ["CGST", "SGST"][i] : "VAT"} error={err(`tax ${i}`)} />
      <Field label="Percent" value={t.rate} onInput={(v) => put(set)({ ...t, rate: v })} error={err(`rate ${i}`)} trailing={<span class="unit">%</span>} />
    </div>
  );
  return (
    <div ref={box} class="column editor">
      <header class="page-head">
        <IconButton icon="left" label={of ? `Back to ${of.number}` : `All ${word}s`} onClick={leave} />
        <div class="page-name"><h2>{of ? `Edit ${of.number}` : `New ${word}`}</h2></div>
      </header>
      <form ref={form} aria-label={of ? `Edit ${of.number}` : `New ${word}`} onSubmit={(e) => { e.preventDefault(); void save(); }}
        onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); leave(); } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); } }}>
        <TypedBack kept={kept} />
        <section>
          <h3>Who it is for</h3>
          <div class="who">
            {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter in the field goes on, as in the lines below */}
            <div class="who-name" onKeyDown={clientKey} onFocusOut={(e) => { if ((e.target as HTMLInputElement).name === "client") leaveClient(); }}>
              <Field label="Client" name="client" value={client} onInput={(v) => put(setClient)(v.slice(0, NAME_MAX))} error={err("client")} placeholder="A person or a business" />
              {offered.length > 0 && <ChipGroup label="Clients you wrote to before">{offered.map((c) => <Chip key={c.id} onClick={() => take(c)}>{c.name}</Chip>)}</ChipGroup>}
              <Field label={`Their ${setup.details.taxLabel === "Tax number" ? "tax number" : setup.details.taxLabel}, if needed`} value={taxNumber} onInput={put(setTaxNumber)} />
            </div>
            <TextArea label="Their address" value={address} onInput={put(setAddress)} rows={4} />
          </div>
        </section>

        <section>
          <h3>What it is for</h3>
          <div class="lines">
            <div class="line line-head" aria-hidden="true"><span>Description</span><span>Quantity</span><span>{`Price (${symbol})`}</span><span>Amount</span><span /></div>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul ref={rows} role="list">{lines.map((l, i) => (
              <li key={l.key} class="line" data-flip-key={l.key} onKeyDown={(e) => lineKey(e, i)} onPaste={(e) => pasteLines(e, l, i)}>
                <WhatField label={`Line ${i + 1}, description`} value={l.what} onInput={(what) => setLine(l.key, { what })} onPick={(was) => putEarlier(l, was)} earlier={earlier} code={code} priced={!!l.price.trim()} placeholder={i === 0 ? "Logo design, June rent, 3 lessons" : undefined} error={err(`what ${l.key}`)} />
                <Field ariaLabel={`Line ${i + 1}, quantity`} value={l.quantity} onInput={(v) => setLine(l.key, { quantity: v })} error={err(`quantity ${l.key}`)} />
                <Field ariaLabel={`Line ${i + 1}, price of one in ${codeName}`} name="price" value={l.price} onInput={(v) => setLine(l.key, { price: v })} placeholder="Price" error={err(`price ${l.key}`)} />
                <output class="line-sum" aria-label={`Line ${i + 1}, amount`}>{money(sums.lines[i] ?? 0)}</output>
                {mixed && rates.length > 0 && <LineRates at={i + 1} line={l} taxes={rates} error={err} onChange={(own) => put(setLines)(lines.map((x) => (x === l ? { key: l.key, what: l.what, quantity: l.quantity, price: l.price, ...own } : x)))} />}
                <IconButton icon="x" label={`Remove line ${i + 1}`} disabled={lines.length === 1 && isEmpty(l)} onClick={() => removeLine(l, i)} />
              </li>
            ))}</ul>
          </div>
          <div class="line-acts">
            <Button icon="plus" onClick={addLine}>Add line</Button>
            {latest && nothing && <Button kind="ghost" icon="copy" onClick={() => void sameLines(latest)}>{`Same lines as ${latest.number}, ${shortDay(latest.date, today)}`}</Button>}
            {removed && <Button kind="ghost" icon="undo" onClick={putBack}>{removed.line.what.trim() ? `Put back “${short(removed.line.what.trim())}”` : "Put the line back"}</Button>}
            {before && <Button kind="ghost" icon="undo" onClick={takeOut}>{before.from ? `Take out the lines of ${before.from}` : before.count === 1 ? "Take out the pasted line" : `Take out the ${before.count} pasted lines`}</Button>}
            <span class="sr-only" role="status">{before ? `${before.count} ${before.count === 1 ? "line" : "lines"} added` : ""}</span>
          </div>
        </section>

        <section>
          <h3>Dates and number</h3>
          <div class="three">
            <DateField label="Date" value={date} onInput={(v) => { put(setDate)(v); if (isDay(v) && isDay(date) && isDay(due)) setDue(monthEnd ? endOfNextMonth(v) : addDays(v, Math.max(0, quick))); }} error={err("date")} />
            <DateField label={other?.until ?? "Due"} value={due} min={date} onInput={(v) => { put(setDue)(v); setMonthEnd(!other && isDay(date) && isDay(v) && !!termsOf(date, v, usual).dueEndOfNextMonth); }} error={err("due")} hint={isDay(date) && isDay(due) && quick >= 0 ? (other ? other.untilWords(quick) : monthEnd ? "End of next month" : quick === 0 ? "The same day" : `${quick} day${quick === 1 ? "" : "s"} later`) : undefined} />
            <Field label="Number" value={number} onInput={put(setGiven)} error={err("number")} />
          </div>
          {isDay(date) && <ChipGroup label={other ? "Days it holds" : "Days to pay in"}>{[...new Set([...(other?.offers ?? DAYS), usualDays])].sort((a, b) => a - b).map((n) => <Chip key={n} pressed={isDay(due) && !monthEnd && quick === n} onClick={() => { put(setDue)(addDays(date, n)); setMonthEnd(false); }}>{n ? `${n} day${n === 1 ? "" : "s"}` : "The same day"}</Chip>)}{!other && <Chip pressed={monthEnd} onClick={() => { put(setDue)(endOfNextMonth(date)); setMonthEnd(true); }}>End of next month</Chip>}</ChipGroup>}
        </section>

        <Disclosure title="Tax, discount and currency" sub={about} open={more} onToggle={setMore}>
          <div ref={extras} class="fields">
            <Select label="Tax" value={taxes} onChange={put(setTaxes)} options={[{ value: "none", label: "No tax" }, { value: "one", label: "One tax" }, { value: "two", label: "Two taxes on the same amount" }]} hint={taxes === "none" ? undefined : "Use the names and rates that apply to you."} />
            {taxes !== "none" && rate(0, first, setFirst)}
            {taxes === "two" && rate(1, second, setSecond)}
            {taxes !== "none" && <Checkbox checked={inclusive} onChange={put(setInclusive)} label="The prices have the tax in them already" />}
            {taxes !== "none" && <Checkbox checked={mixed} onChange={put(setMixed)} label={MIXED_LABEL} sub={mixed ? MIXED_HINT : undefined} />}
            <div class="off">
              <Field label="Discount on everything" value={discount} onInput={put(setDiscount)} placeholder="None" error={err("discount")} hint={sums.discount ? `${money(sums.discount)} off` : undefined} />
              <Segmented kind="choice" label="Discount as" value={off} onChange={put(setOff)} items={[{ value: "percent", label: "%" }, { value: "amount", label: symbol }]} />
            </div>
            <Select label="Currency" value={code} onChange={put(switchTo)} options={currencyOptions} />
          </div>
        </Disclosure>

        {other?.fields(extra, (change) => put(setExtra)({ ...extra, ...change }))}
        <TextArea label={`Note on the ${word}`} value={note} onInput={put(setNote)} rows={2} placeholder="Thank you, an order number, a project" />

        {asks ? (
          <section>
            <h3>From you</h3>
            <p class="muted plain">Asked once, and kept for every {word}. You can also fill it in later.</p>
            <div class="who">
              <div class="who-name"><Field label="Your name or business" value={mine.name} onInput={(v) => put(setMine)({ ...mine, name: v.slice(0, NAME_MAX) })} />
                {!other && <TextArea label="How to pay you" value={mine.howToPay} onInput={(v) => put(setMine)({ ...mine, howToPay: v })} rows={2} placeholder="Bank account, UPI or a payment link" />}</div>
              <TextArea label="Your address" value={mine.address} onInput={(v) => put(setMine)({ ...mine, address: v })} rows={5} />
            </div>
          </section>
        ) : !of?.sentOn && typed === opened ? <p class="muted plain">{`From ${me.name}. `}<LinkButton size="inline" onClick={onDetails}>Change your details</LinkButton></p> : null}

        <div ref={bar} class="save-bar">
          <ErrorNote error={error} />
          <p class="total" aria-live="off"><span class="total-name">{sums.tax ? `Total with ${money(sums.tax)} tax` : "Total"}</span><b class="money"><RollingTally value={money(sums.total)} /></b></p>
          <Button onClick={leave}>Cancel</Button>
          <BusyButton kind="primary" type="submit" busy={busy} busyLabel="Saving…">{of ? "Save changes" : `Save ${word}`}</BusyButton>
        </div>
      </form>
      {leaving && <Dialog title="Leave without saving?" sub="What you typed here will be lost." width={380} onClose={() => setLeaving(false)}
        footer={<><Button onClick={() => setLeaving(false)}>Keep editing</Button><Button kind="danger" onClick={onClose}>Discard</Button></>} />}
    </div>
  );
}
