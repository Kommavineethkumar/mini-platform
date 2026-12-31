// Writing a repeating invoice: whom it is for, what each one says, and how often it comes. The month and the like are put into a
// line with a button, and under the line stands what the next invoice will say.
import { mini } from "@mini/sdk";
import { BusyButton, Button, Checkbox, Chip, ChipGroup, Dialog, Disclosure, ErrorNote, Field, IconButton, RollingTally, Segmented, Select, TextArea, useKeepClear, useKeepFocus, useListMotion, useUnsaved } from "@mini/kit";
import { currencyOf } from "@mini/types/currencies";
import { useEffect, useRef, useState } from "preact/hooks";
import { minorOf } from "./answers";
import { keptAt } from "./client";
import type { Content } from "./content";
import { dayOf, isDay, shortDay } from "./days";
import { currencyOptions } from "./dialogs";
import { LINES_MAX, NAME_MAX, WHAT_MAX } from "./invoice";
import { inField, readAmount, readQuantity, readRate, sameIn, type Said, toDecimal } from "./money";
import { filled, hasWords, type Period, periodOf, type Word, wordFor, WORDS } from "./repeat";
import type { RepeatDid, RepeatInput, RepeatOut } from "./repeatActions";
import { inParts, LineRates, MIXED_HINT, MIXED_LABEL, ownTaxes, type OwnRates, type Rate, ratesOf, rateText, taxesIn, wrongRate } from "./LineRates";
import type { EarlierLine } from "./earlier";
import { dueIn, endsIn, restartOf, rhythmOf, RhythmFields, type RhythmText, wrongIn } from "./RhythmFields";
import { api, messageOf, w } from "./shared";
import { sumsOf } from "./sums";
import { useEarlier, WhatField } from "./WhatField";
import type { ClientOut, SetupOut } from "./worker";

const OFFERED = 5;
const WORD_NAME: Record<Word, string> = { month: "Month", year: "Year", quarter: "Quarter", dates: "Dates" };
interface LineText extends OwnRates { key: number; what: string; quantity: string; price: string }
type Wrong = { at: string; text: string };

const isEmpty = (l: LineText): boolean => !l.what.trim() && !l.price.trim();
const partsIn = (r: Said): number => ("value" in r ? r.value : 0);
const ratesIn = (taxes: readonly { name: string; rate: number }[]): Rate[] => taxes.map(rateText);

export function RepeatForm({ setup, of, onSaved, onClose }: { setup: SetupOut; /** The one that is changed; a new one without it. */ of?: RepeatOut; onSaved: (r: RepeatDid) => void; onClose: () => void }) {
  const today = dayOf(new Date()), startCode = of?.currency ?? setup.currency.code, keys = useRef(0), blank = (): LineText => ({ key: ++keys.current, what: "", quantity: "1", price: "", rates: [] }), [start] = useState(() => (of ? taxesIn(of) : { taxes: setup.taxes, extra: [] }));
  const [client, setClient] = useState(of?.client ?? ""), [address, setAddress] = useState(of?.clientAddress ?? ""), [taxNumber, setTaxNumber] = useState(of?.clientTaxNumber ?? ""), [note, setNote] = useState(of?.note ?? "");
  const [lines, setLines] = useState<LineText[]>(() => (of ? of.lines.map((l) => ({ key: ++keys.current, what: l.what, quantity: String(l.quantity), price: inField(minorOf(l.price, startCode), startCode), ...ratesOf(l, start.taxes) })) : [blank()]));
  const [code, setCode] = useState(startCode), [rates, setRates] = useState<Rate[]>(() => ratesIn(start.taxes)), [inclusive, setInclusive] = useState(of?.pricesIncludeTax ?? setup.pricesIncludeTax), [mixed, setMixed] = useState(!!of?.usualTaxes), [extraTaxes, setExtraTaxes] = useState(start.extra);
  const earlier = useEarlier(code), itsOwn = (l: LineText) => { const own = mixed ? ownTaxes(l, rates, extraTaxes) : undefined; return own ? { taxes: own } : {}; };
  const [off, setOff] = useState<"percent" | "amount">(of?.discount && of.discountPercent === null ? "amount" : "percent"), [discount, setDiscount] = useState(!of?.discount ? "" : of.discountPercent === null ? inField(minorOf(of.discount, startCode), startCode) : String(of.discountPercent));
  const [t, setT] = useState<RhythmText>(() => ({ every: of?.every ?? 1, unit: of?.unit ?? "month", first: of ? of.next ?? restartOf(of, today) : today, lastDay: false, ends: of?.endOn ? "on" : of?.endAfter ? "after" : "never", endOn: of?.endOn ?? "", endAfter: of?.endAfter ?? 12, dueDays: of?.dueDays ?? setup.dueDays, monthEnd: !!(of ?? setup).dueEndOfNextMonth }));
  const [startT] = useState(t), [chosen, setChosen] = useState(false), [period, setPeriod] = useState<Period>(of?.period ?? "begins");
  const [wrong, setWrong] = useState<Wrong | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [leaving, setLeaving] = useState(false), [more, setMore] = useState(!!of?.discount);
  const form = useRef<HTMLFormElement>(null), box = useRef<HTMLDivElement>(null), bar = useRef<HTMLDivElement>(null), rows = useRef<HTMLUListElement>(null);
  /** Where a word is put in: the line, and the place in it, that was written in last. */
  const caret = useRef<{ key: number | "note"; at: number } | null>(null);
  useKeepFocus(box);
  useKeepClear(mini.ui, () => bar.current);
  useListMotion(rows, lines.map((l) => String(l.key)));
  /** What each one says, in the parts that are kept together. */
  const parts = { client, address, taxNumber, note, lines: lines.map((l) => ({ what: l.what, quantity: l.quantity, price: l.price, ...itsOwn(l) })), code, rates, inclusive, discount: [off, discount] }, typed = JSON.stringify([parts, t, period, mixed && lines.map((l) => l.rates)]);
  const [opened] = useState({ typed, parts, period });
  useUnsaved(typed !== opened.typed);
  useEffect(() => { form.current?.querySelector<HTMLElement>(of ? '[name="what"]' : '[name="client"]')?.focus({ preventScroll: true }); }, []);

  const put = <T,>(set: (v: T) => void) => (v: T): void => { setWrong(null); setError(""); set(v); };
  const err = (at: string): string | undefined => (wrong?.at === at ? wrong.text : undefined);
  const ownParts = (l: LineText) => { const { taxes } = itsOwn(l); return taxes ? { taxes: inParts(taxes) } : {}; };
  const cut = off === "percent" ? partsIn(readRate(discount)) : partsIn(readAmount(discount, code));
  const sums = sumsOf({
    lines: lines.map((l) => ({ what: l.what, quantity: partsIn(readQuantity(l.quantity.trim() || "1")), price: partsIn(readAmount(l.price, code)), ...ownParts(l) })),
    ...(cut ? { discount: off === "percent" ? { percent: cut } : { amount: cut } } : {}), taxes: rates.map((x) => ({ name: x.name, rate: partsIn(readRate(x.rate)) })), inclusive,
  });

  /** Another currency for the same numbers: what was typed is still what it was. */
  function switchTo(next: string): void {
    setCode(next);
    setLines(lines.map((l) => ({ ...l, price: sameIn(l.price, code, next) })));
    if (off === "amount") setDiscount(sameIn(discount, code, next));
  }

  // ---------------------------------------------------------------- the client
  const words = client.trim().toLowerCase(), known = setup.clients[keptAt(setup.clients, client)];
  /** A name typed in full brings the details that are kept along, unless some were typed. */
  const theirs = !of && !address.trim() && !taxNumber.trim() ? known : undefined;
  const offered = known ? [] : setup.clients.filter((c) => c.name.toLowerCase().includes(words)).slice(0, OFFERED);
  function take(c: ClientOut): void {
    put(setClient)(c.name);
    setAddress(c.address); setTaxNumber(c.taxNumber);
    if (!of) { if (c.currency) switchTo(c.currency); setRates(ratesIn(c.taxes)); setInclusive(c.pricesIncludeTax); }
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[name="what"]')?.focus());
  }

  // ---------------------------------------------------------------- the lines and the words that follow the date
  const setLine = (key: number, change: Partial<LineText>): void => put(setLines)(lines.map((l) => (l.key === key ? { ...l, ...change } : l)));
  /** What was billed before, with the price and the tax it had then. A tax that is not on this repeating invoice yet comes along, with 0 % for the other lines. */
  function putEarlier(l: LineText, was: EarlierLine): void {
    const added = (was.taxes ?? []).filter((t) => !rates.some((r) => r.name === t.name)).slice(0, Math.max(0, 2 - rates.length)).map((t): Rate => ({ name: t.name, rate: "0" })), all = [...rates, ...added];
    if (was.taxes) { setMixed(true); if (added.length) { setRates(all); setExtraTaxes([...extraTaxes, ...added.map((t) => t.name)]); } }
    const own = was.taxes ? ratesOf(was, all.map((r) => ({ name: r.name, rate: 0 }))) : { rates: [] };
    put(setLines)(lines.map((x) => (x.key === l.key ? { key: l.key, what: was.what, quantity: l.quantity, price: was.price === null ? l.price : inField(minorOf(was.price, code), code), ...own } : x)));
  }
  function addLine(): void {
    if (lines.length >= LINES_MAX) return;
    setLines([...lines, blank()]);
    requestAnimationFrame(() => [...(form.current?.querySelectorAll<HTMLElement>('[name="what"]') ?? [])].pop()?.focus());
  }
  /** Enter goes from the words to a price that is missing, and after the last line it adds one. */
  function lineKey(e: KeyboardEvent, i: number): void {
    const l = lines[i], from = e.target as HTMLInputElement;
    if (e.key !== "Enter" || e.isComposing || e.metaKey || e.ctrlKey || from.tagName !== "INPUT" || !l || isEmpty(l)) return;
    if (from.name === "what" && !l.price.trim()) { e.preventDefault(); (e.currentTarget as HTMLElement).querySelector<HTMLElement>('[name="price"]')?.focus(); }
    else if (i === lines.length - 1) { e.preventDefault(); addLine(); }
  }
  const day = chosen || of?.unit === "week" ? undefined : of?.day, rhythm = rhythmOf(isDay(t.first) ? t : { ...t, first: today }, day), next = isDay(t.first) ? t.first : today, about = { ...rhythm, period }, span = periodOf(about, next);
  const says = (text: string): string | undefined => (hasWords(text) ? `Next: “${filled(text, about, next)}”` : undefined);
  const isMoving = [...lines.map((l) => l.what), note].some(hasWords);
  const spanText = (p: Period): string => { const { start, end } = periodOf({ ...rhythm, period: p }, next); return `${shortDay(start, "")} to ${shortDay(end, "")}`; };
  function putWord(word: Word): void {
    const at = caret.current, line = lines.find((l) => l.key === at?.key) ?? lines[lines.length - 1], isNote = at?.key === "note", text = isNote ? note : line?.what ?? "";
    const i = at && (isNote || at.key === line?.key) ? Math.min(at.at, text.length) : text.length, before = text.slice(0, i), after = text.slice(i), piece = `${before && !/\s$/.test(before) ? " " : ""}{${word}}${after && !/^[\s.,)]/.test(after) ? " " : ""}`;
    if (isNote) put(setNote)(before + piece + after); else if (line) setLine(line.key, { what: (before + piece + after).slice(0, WHAT_MAX) });
    const to = i + piece.length;
    caret.current = { key: isNote ? "note" : line?.key ?? 0, at: to };
    requestAnimationFrame(() => { const f = isNote ? form.current?.querySelector<HTMLTextAreaElement>(".repeat-note textarea") : form.current?.querySelectorAll<HTMLInputElement>('[name="what"]')[line ? lines.indexOf(line) : 0]; f?.focus(); f?.setSelectionRange(to, to); });
  }
  const wasAt = (key: number | "note") => (e: FocusEvent): void => { const f = e.target as HTMLInputElement; if (key === "note" || f.name === "what") caret.current = { key, at: f.selectionStart ?? f.value.length }; };

  // ---------------------------------------------------------------- saving
  function check(): Wrong | Omit<Content, "date" | "due" | "number"> {
    if (!client.trim()) return { at: "client", text: "Say who it is for." };
    const out: NonNullable<Content["lines"]> = [], first = lines[0];
    for (const l of lines.filter((x) => !isEmpty(x))) {
      const quantity = readQuantity(l.quantity.trim() || "1"), price = readAmount(l.price, code);
      if (!l.what.trim()) return { at: `what ${l.key}`, text: "Say what it is for." };
      if ("help" in quantity) return { at: `quantity ${l.key}`, text: quantity.help };
      if ("help" in price) return { at: `price ${l.key}`, text: l.price.trim() ? price.help : "Type the price of one." };
      const other = mixed && wrongRate(l, rates);
      if (other) return other;
      out.push({ what: l.what, quantity: quantity.value / 1000, price: toDecimal(price.value, code), ...itsOwn(l) });
    }
    if (!out.length) return { at: `what ${first?.key}`, text: "Say what it is for." };
    const bad = wrongIn(t);
    if (bad) return bad;
    if (chosen && of && t.first < today) return { at: "first", text: "Choose today or a later day." };
    for (const [i, x] of rates.entries()) {
      const rate = readRate(x.rate);
      if (!x.name.trim()) return { at: `tax ${i}`, text: "Type what it is called, like VAT." };
      if ("help" in rate) return { at: `rate ${i}`, text: rate.help };
    }
    const less = !discount.trim() ? null : off === "percent" ? readRate(discount) : readAmount(discount, code);
    if (less && "help" in less) return { at: "discount", text: less.help };
    if (less && off === "amount" && less.value > sums.subtotal) return { at: "discount", text: "That is more than the lines come to." };
    return {
      client, clientAddress: theirs?.address ?? address, clientTaxNumber: theirs?.taxNumber ?? taxNumber, lines: out, discountPercent: less && off === "percent" ? less.value / 1000 : null, discountAmount: less && off === "amount" ? toDecimal(less.value, code) : null,
      taxes: rates.filter((x) => !(extraTaxes.includes(x.name) && !partsIn(readRate(x.rate)))).map((x) => ({ name: x.name, rate: partsIn(readRate(x.rate)) / 1000 })), pricesIncludeTax: inclusive, note, currency: code,
    };
  }
  /** Of one that is changed only what was changed here: a new day would count its dates anew. */
  function dates(): RepeatInput {
    const often = { every: t.every ?? 1, unit: t.unit }, last = t.lastDay ? { lastDay: true } : {}, due = dueIn(t);
    if (!of) return { ...often, ...last, ...due, period, first: t.first, ...(t.ends === "never" ? {} : endsIn(t)) };
    const ends = t.ends !== startT.ends || (t.ends === "on" && t.endOn !== startT.endOn) || (t.ends === "after" && t.endAfter !== startT.endAfter);
    return {
      ...(t.every === startT.every && t.unit === startT.unit ? {} : often), ...last, ...(JSON.stringify(due) === JSON.stringify(dueIn(startT)) ? {} : due), ...(period === opened.period ? {} : { period }),
      ...(chosen ? { first: t.first } : {}), ...(ends ? endsIn(t) : {}),
    };
  }
  /** Of what it says, too, only what was changed here: what another window or the Agent changed meanwhile stays. Another currency goes with every amount it is for. */
  function changes(c: Omit<Content, "date" | "due" | "number">): RepeatInput {
    const same = (k: keyof typeof parts): boolean => JSON.stringify(parts[k]) === JSON.stringify(opened.parts[k]), money = !same("code"), who = !same("client");
    const { client: name, clientAddress, clientTaxNumber, lines: its, discountPercent, discountAmount, taxes, pricesIncludeTax, note: said, currency } = c;
    return {
      ...(who ? { client: name } : {}), ...(who || !same("address") ? { clientAddress } : {}), ...(who || !same("taxNumber") ? { clientTaxNumber } : {}), ...(same("note") ? {} : { note: said }),
      ...(money ? { currency } : {}), ...(money || !same("lines") ? { lines: its } : {}), ...(money || !same("discount") ? { discountPercent, discountAmount } : {}), ...(same("rates") ? {} : { taxes }), ...(same("inclusive") ? {} : { pricesIncludeTax }),
    };
  }
  async function save(): Promise<void> {
    if (busy) return;
    const checked = check();
    if ("at" in checked) {
      setWrong(checked);
      if (/^(tax|rate|discount)/.test(checked.at)) setMore(true);
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setBusy(true); setError("");
    try { onSaved(await api.call("invoices.repeat.save.v1", { ...(of ? { id: of.id, ...changes(checked) } : checked), ...dates() })); }
    catch (e) { setError(messageOf(e)); setBusy(false); }
  }
  const leave = (): void => { if (typed === opened.typed) onClose(); else setLeaving(true); };

  const { symbol, name: codeName } = currencyOf(code), money = (n: number): string => w.full(n, code), title = of ? "Edit the repeating invoice" : "New repeating invoice";
  const summary = [rates.length ? `${rates.map((x) => `${x.name || "Tax"} ${x.rate || "0"}%`).join(" and ")}${inclusive ? " in the prices" : ""}` : "No tax", ...(lines.some((l) => itsOwn(l).taxes) ? ["another rate on some lines"] : []), discount.trim() ? "a discount" : "no discount", codeName].join(", ");
  const setTaxes = (n: number): void => put(setRates)([...rates, { name: "", rate: "" }, { name: "", rate: "" }].slice(0, n));
  return (
    <div ref={box} class="column editor">
      <header class="page-head">
        <IconButton icon="left" label={of ? "Back" : "Repeating invoices"} onClick={leave} />
        <div class="page-name"><h2>{title}</h2><p class="muted">{of ? "It changes the ones that follow. Invoices it made stay as they are." : "You get a draft on each date, and send it yourself."}</p></div>
      </header>
      <form ref={form} aria-label={title} onSubmit={(e) => { e.preventDefault(); void save(); }}
        onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); leave(); } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); } }}>
        <section>
          <h3>Who it is for</h3>
          <div class="who">
            <div class="who-name">
              <Field label="Client" name="client" value={client} onInput={(v) => put(setClient)(v.slice(0, NAME_MAX))} error={err("client")} placeholder="A person or a business" />
              {offered.length > 0 && <ChipGroup label="Clients you wrote to before">{offered.map((c) => <Chip key={c.id} onClick={() => take(c)}>{c.name}</Chip>)}</ChipGroup>}
              <Field label={`Their ${setup.details.taxLabel === "Tax number" ? "tax number" : setup.details.taxLabel}, if needed`} value={taxNumber} onInput={put(setTaxNumber)} />
            </div>
            <TextArea label="Their address" value={address} onInput={put(setAddress)} rows={4} />
          </div>
        </section>

        <section>
          <h3>When it comes</h3>
          <RhythmFields value={t} onChange={(change) => { if (change.first !== undefined) setChosen(true); put(setT)({ ...t, ...change }); }} today={today} day={day} firstLabel={of?.count ? "Next date" : "First date"} wrong={wrong} made={of?.count} isNew={!of} />
        </section>

        <section>
          <h3>What each one says</h3>
          <div class="lines">
            <div class="line line-head" aria-hidden="true"><span>Description</span><span>Quantity</span><span>{`Price (${symbol})`}</span><span>Amount</span><span /></div>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul ref={rows} role="list">{lines.map((l, i) => (
              <li key={l.key} class="line" data-flip-key={l.key} onKeyDown={(e) => lineKey(e, i)} onFocusOut={wasAt(l.key)}>
                <WhatField label={`Line ${i + 1}, description`} value={l.what} onInput={(what) => setLine(l.key, { what })} onPick={(was) => putEarlier(l, was)} earlier={earlier} code={code} priced={!!l.price.trim()} placeholder={i === 0 ? "Rent, a monthly fee, 4 lessons" : undefined} error={err(`what ${l.key}`)} hint={says(l.what)} />
                <Field ariaLabel={`Line ${i + 1}, quantity`} value={l.quantity} onInput={(v) => setLine(l.key, { quantity: v })} error={err(`quantity ${l.key}`)} />
                <Field ariaLabel={`Line ${i + 1}, price of one in ${codeName}`} name="price" value={l.price} onInput={(v) => setLine(l.key, { price: v })} placeholder="Price" error={err(`price ${l.key}`)} />
                <output class="line-sum" aria-label={`Line ${i + 1}, amount`}>{money(sums.lines[i] ?? 0)}</output>
                {mixed && rates.length > 0 && <LineRates at={i + 1} line={l} taxes={rates} error={err} onChange={(own) => put(setLines)(lines.map((x) => (x === l ? { key: l.key, what: l.what, quantity: l.quantity, price: l.price, ...own } : x)))} />}
                <IconButton icon="x" label={`Remove line ${i + 1}`} disabled={lines.length === 1 && isEmpty(l)} onClick={() => put(setLines)(lines.length === 1 ? [blank()] : lines.filter((x) => x !== l))} />
              </li>
            ))}</ul>
          </div>
          <div class="line-acts"><Button icon="plus" onClick={addLine}>Add line</Button></div>
          <div class="moving">
            <p id="moving" class="muted plain">Put in what changes each time:</p>
            <ChipGroup labelledBy="moving">{WORDS.map((x) => <Chip key={x} icon="plus" onClick={() => putWord(x)}>{`${WORD_NAME[x]}: ${wordFor(x, span)}`}</Chip>)}</ChipGroup>
            {isMoving && <Select label="Which time they name" value={period} onChange={put(setPeriod)} options={[{ value: "begins", label: `The time that starts then (${spanText("begins")})` }, { value: "before", label: `The time before it (${spanText("before")})` }]} />}
          </div>
        </section>

        <Disclosure title="Tax, discount and currency" sub={summary} open={more} onToggle={setMore}>
          <div class="fields">
            <Select label="Tax" value={String(rates.length)} onChange={(n) => setTaxes(Number(n))} options={[{ value: "0", label: "No tax" }, { value: "1", label: "One tax" }, { value: "2", label: "Two taxes on the same amount" }]} hint={rates.length ? "Use the names and rates that apply to you." : undefined} />
            {rates.map((x, i) => {
              const set = (change: Partial<Rate>): void => put(setRates)(rates.map((y, k) => (k === i ? { ...y, ...change } : y)));
              return (
                <div class="rate" key={i}>
                  <Field label={rates.length > 1 ? `Name of tax ${i + 1}` : "Name of the tax"} value={x.name} onInput={(name) => set({ name })} placeholder={rates.length > 1 ? ["CGST", "SGST"][i] : "VAT"} error={err(`tax ${i}`)} />
                  <Field label="Percent" value={x.rate} onInput={(rate) => set({ rate })} error={err(`rate ${i}`)} trailing={<span class="unit">%</span>} />
                </div>
              );
            })}
            {rates.length > 0 && <Checkbox checked={inclusive} onChange={put(setInclusive)} label="The prices have the tax in them already" />}
            {rates.length > 0 && <Checkbox checked={mixed} onChange={put(setMixed)} label={MIXED_LABEL} sub={mixed ? MIXED_HINT : undefined} />}
            <div class="off">
              <Field label="Discount on everything" value={discount} onInput={put(setDiscount)} placeholder="None" error={err("discount")} hint={sums.discount ? `${money(sums.discount)} off` : undefined} />
              <Segmented kind="choice" label="Discount as" value={off} onChange={put(setOff)} items={[{ value: "percent", label: "%" }, { value: "amount", label: symbol }]} />
            </div>
            <Select label="Currency" value={code} onChange={put(switchTo)} options={currencyOptions} />
          </div>
        </Disclosure>

        <div class="repeat-note" onFocusOut={wasAt("note")}><TextArea label="Note on each invoice" value={note} onInput={put(setNote)} rows={2} placeholder="Thank you, an order number, a project" hint={says(note)} /></div>

        <div ref={bar} class="save-bar">
          <ErrorNote error={error} />
          <p class="total" aria-live="off"><span class="total-name">{sums.tax ? `Each one, with ${money(sums.tax)} tax` : "Each one"}</span><b class="money"><RollingTally value={money(sums.total)} /></b></p>
          <Button onClick={leave}>Cancel</Button>
          <BusyButton kind="primary" type="submit" busy={busy} busyLabel="Saving…">{of ? "Save changes" : "Save and repeat"}</BusyButton>
        </div>
      </form>
      {leaving && <Dialog title="Leave without saving?" sub="What you typed here will be lost." width={380} onClose={() => setLeaving(false)}
        footer={<><Button onClick={() => setLeaving(false)}>Keep editing</Button><Button kind="danger" onClick={onClose}>Discard</Button></>} />}
    </div>
  );
}
