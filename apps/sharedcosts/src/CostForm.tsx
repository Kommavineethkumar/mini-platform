// A cost, new or to change. While the person types, the line at the bottom says what it comes to: the form runs the same
// function as the worker, so what it says is what will be kept.
import { BusyButton, Button, Checkbox, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, Icon, IconButton, LinkButton, Segmented, Select, TextArea, useKeepFocus, textPx } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type CostFields, costFrom, itemsTotal, type LastSplit, lastSplit, personIn, type Place, shareRest } from "./costs";
import { dayInWords } from "./days";
import { CURRENCIES, currencyOf } from "@mini/types/currencies";
import { type Cost, effectsOf, NOTE_MAX, type Split, stillIn, worthOf } from "./group";
import { ITEMS_MAX } from "./items";
import { chosenIn, KIND_NAMES, KINDS, usualKind } from "./kinds";
import { decimalsToShow, digitsOf, example, toDecimal } from "./money";
import { Reveal, useSaid } from "./motion";
import { type Desk, type EntryOut, type GroupFull, messageOf, minorOf, personCalled, within } from "./shared";
import type { CostStart } from "./trip";
import { useSaving } from "./useSaving";
import { beyondWords, called, costSentence, questionWords } from "./words";

/** "items" is kept as exact amounts, with the items beside them. */
type Way = Split | "items";
const SPLIT_NAMES: { value: Way; label: string }[] = [{ value: "equally", label: "Equally" }, { value: "parts", label: "Parts" }, { value: "amounts", label: "Amounts" }, { value: "percent", label: "Percent" }, { value: "items", label: "Items" }];
const SEVERAL = "";
/** With this many people it is less work to pick a few than to take the others out. */
const A_LOT = 4;
export const currencyOptions = [...CURRENCIES].sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ value: c.code, label: `${c.name.charAt(0).toUpperCase()}${c.name.slice(1)} (${c.symbol === c.code ? c.code : `${c.symbol}, ${c.code}`})` }));
const write = (amount: number, code: string): string => amount.toFixed(decimalsToShow(minorOf(amount, code), code));
type Typed = Record<string, string>;
/** One line of a bill as it is typed. `key` stays with it while others come and go. */
interface TypedItem { key: number; what: string; amount: string; whose: ReadonlySet<string> }
/** The boxes that hold something: one typed in and emptied again is as it was. */
const filled = (t: Typed) => Object.entries(t).filter(([, v]) => v);

export function CostForm({ desk, group: g, entry, start, groups, onGroup, onSave, onDelete, onClose }: {
  desk: Desk; group: GroupFull; entry?: EntryOut; /** What another app filled in for a new one. */ start?: CostStart;
  /** The groups it could be for, when the person picks. */ groups?: { id: string; name: string }[]; onGroup?: (id: string) => void;
  onSave: (fields: CostFields) => Promise<void>; onDelete?: () => void; onClose: () => void;
}) {
  const home = g.currency, group = useMemo(() => within(g), [g]), still = stillIn(group.people);
  const idOf = (name: string | undefined): string | undefined => personCalled(g, name)?.id;
  const typedOf = (list: readonly { person: string; amount: number }[]): Typed => Object.fromEntries(list.map((s) => [idOf(s.person) ?? "", write(s.amount, entry?.currency ?? home)]));
  const [what, setWhat] = useState(entry?.what ?? start?.what ?? ""), [amount, setAmount] = useState(entry ? write(entry.amount, entry.currency) : start?.amount ?? ""), [date, setDate] = useState(entry?.date ?? start?.date ?? desk.today);
  // A name that is not in the group, or could be two people, leaves the choice as it always starts.
  const idCalled = (name: string | undefined): string | undefined => { const p = name ? personIn(group.people, name) : ""; return typeof p === "string" ? undefined : p.id; };
  /** Only when each of them is in the group: a split that leaves somebody out by mistake is worse than one to change. */
  const startAmong = (): string[] => { const its = (start?.splitBetween ?? []).map(idCalled); return its.length && its.every((id) => id !== undefined) ? (its as string[]) : still.map((p) => p.id); };
  const startPayer = (): string => (entry ? (entry.paid?.length === 1 ? idOf(entry.paid[0]?.person) : SEVERAL) : idCalled(start?.paidBy) ?? still.find((p) => p.id === idOf(g.lastPayer ?? undefined))?.id) ?? group.people.find((p) => p.me)?.id ?? SEVERAL;
  const [payer, setPayer] = useState(startPayer);
  const [paid, setPaid] = useState<Typed>(() => (entry?.paid && entry.paid.length > 1 ? typedOf(entry.paid) : {}));
  const [split, setSplit] = useState<Way>(entry?.items ? "items" : entry?.split ?? "equally");
  const [among, setAmong] = useState<ReadonlySet<string>>(() => new Set(entry?.split === "equally" ? entry.shares?.map((s) => idOf(s.person) ?? "") : startAmong()));
  const startShares = (): Record<Split, Typed> => {
    const none = { equally: {}, amounts: {}, percent: {}, parts: Object.fromEntries(still.map((p) => [p.id, "1"])) };
    const kept = entry?.shares ?? [];
    return !entry?.split || entry.split === "equally" ? none : { ...none, [entry.split]: entry.split === "amounts" ? typedOf(kept.map((s) => ({ person: s.person, amount: s.value }))) : Object.fromEntries(kept.map((s) => [idOf(s.person) ?? "", String(s.value)])) };
  };
  const [shares, setShares] = useState(startShares);
  const keys = useRef(0), newItem = (): TypedItem => ({ key: ++keys.current, what: "", amount: "", whose: new Set() });
  const [items, setItems] = useState<TypedItem[]>(() => entry?.items?.map((i) => ({ key: ++keys.current, what: i.what, amount: write(i.amount, entry.currency), whose: new Set(i.for.map((n) => idOf(n) ?? "")) })) ?? [newItem()]);
  /** One yen in dollars is a number nobody knows: the rate is typed the other way round. */
  const upsideDown = (code: string): boolean => digitsOf(code) === 0 && digitsOf(home) > 0;
  const starts = start?.currency ?? home, [currency, setCurrency] = useState(entry?.currency ?? starts), [rate, setRate] = useState(entry?.rate ?? ""), [flipped, setFlipped] = useState(entry?.rateOtherWay ?? upsideDown(starts));
  // Another group has other people and maybe another currency; what the cost was, and what it came to, stays as typed.
  const was = useRef({ id: g.id, home, starts });
  useEffect(() => {
    const { id, home: hadHome, starts: hadStarts } = was.current;
    was.current = { id: g.id, home, starts };
    if (id === g.id) return;
    const code = currency === hadStarts ? starts : currency;
    setPayer(startPayer()); setPaid({}); setAmong(new Set(startAmong())); setShares(startShares());
    // What is on the bill stays as well, without who had it.
    setSplit(split === "items" ? split : "equally"); setItems(items.map((i) => ({ ...i, whose: new Set() })));
    setCurrency(code);
    if (code !== currency || home !== hadHome) { setRate(""); setFlipped(upsideDown(code)); }
    setProblem(null);
  }, [g.id]);
  const [note, setNote] = useState(entry?.note ?? ""), [monthly, setMonthly] = useState(!!entry?.monthly), [category, setCategory] = useState(entry?.category ?? "");
  const chosen = useMemo(() => chosenIn(g.entries), [g]);
  const [problem, setProblem] = useState<{ at: Place | "all"; help: string } | null>(null), { busy, begin, end } = useSaving();
  const form = useRef<HTMLFormElement>(null);
  // "Everyone" and "Share the rest equally" go once they are pressed.
  useKeepFocus(form);

  const listed = (t: Typed): { person: string; value: string }[] => group.people.map((p) => ({ person: p.id, value: t[p.id] ?? "" }));
  const fields: CostFields = {
    what, amount, date, note, category, monthly, currency, ...(currency === home ? {} : { rate, rateOtherWay: flipped }),
    ...(payer === SEVERAL ? { paid: listed(paid).map((s) => ({ person: s.person, amount: s.value })) } : { paidBy: payer }),
    ...(split === "items" ? { items: items.map((i) => ({ what: i.what, amount: i.amount, for: group.people.flatMap((p) => (i.whose.has(p.id) ? [p.id] : [])) })) } : split === "equally" ? { split, for: [...among] } : { split, shares: listed(shares[split]) }),
  };
  /** The same in the parts that are kept together. A box that is empty is as it was. */
  const parts = {
    what: [what], date: [date], note: [note], category: [category], monthly: [monthly], currency: [currency], amount: [amount, currency === home ? "" : rate, currency !== home && flipped], paid: [payer, payer === SEVERAL && filled(paid)],
    split: [split, split === "items" ? items.map((i) => [i.what, i.amount, [...i.whose].sort()]) : split === "equally" ? [...among].sort() : filled(shares[split]).sort()],
  };
  const [asOpened] = useState(parts);
  /** Of a cost there is already, only what was changed here: what another window or the Agent changed meanwhile stays. Another currency is for every amount. */
  function changes(): CostFields {
    const all = JSON.stringify(parts.currency) !== JSON.stringify(asOpened.currency), is = (k: keyof typeof parts): boolean => (all && k !== "note" && k !== "category") || JSON.stringify(parts[k]) !== JSON.stringify(asOpened[k]);
    return {
      ...(is("what") ? { what } : {}), ...(is("date") ? { date } : {}), ...(is("note") ? { note } : {}), ...(is("category") ? { category } : {}), ...(is("monthly") ? { monthly } : {}),
      ...(is("amount") ? { amount, ...(currency === home ? {} : { rate, rateOtherWay: flipped }) } : {}), ...(all ? { currency } : {}),
      ...(is("paid") ? { paid: fields.paid, paidBy: fields.paidBy } : {}), ...(is("split") ? { split: fields.split, for: fields.for, shares: fields.shares, items: fields.items } : {}),
    };
  }
  // What the cost is called has no part in the sums, so they show before it is typed.
  const tried = costFrom({ ...fields, what: what.trim() || "Cost" }, group, desk.today, { id: "", at: 0 });
  const cost: Cost | null = "ok" in tried ? tried.ok : null, effects = cost ? effectsOf(cost, home) : [];
  const typedAmount = costFrom({ what: "Cost", amount, currency, rate: 1 }, { ...group }, desk.today, { id: "", at: 0 });
  const whole = "ok" in typedAmount ? typedAmount.ok.amount : 0;

  // Two of a group often write down the same dinner: it is said, and can still be added.
  const twin = entry || !whole ? undefined : g.entries.find((e) => e.kind === "cost" && e.date === date && e.currency === currency && minorOf(e.amount, e.currency) === whole);

  function change(run: () => void): void { setProblem(null); run(); }
  async function save(): Promise<void> {
    const r = costFrom(fields, group, desk.today, { id: "", at: 0 });
    if ("help" in r) {
      setProblem(r);
      setTimeout(() => form.current?.querySelector<HTMLElement>(`[data-at="${r.at}"] :is(input, select, button)`)?.focus(), 0);
      return;
    }
    if (!begin()) return;
    try { await onSave(entry ? changes() : fields); } catch (e) { setProblem({ at: "all", help: messageOf(e) }); end(); }
  }

  const symbol = currencyOf(currency).symbol, marks = (at: Place) => (problem?.at === at ? { invalid: true, describedBy: "cost-says" } : {});
  const rest = (t: Typed, by: "amounts" | "percent", put: (t: Typed) => void) => {
    const filled = whole || by === "percent" ? shareRest(listed(t), by, whole, currency) : null;
    return filled && <Button size="sm" kind="ghost" onClick={() => change(() => put(Object.fromEntries(filled.map((s) => [s.person, s.value]))))}>Share the rest equally</Button>;
  };
  const inItem = (key: number, now: Partial<TypedItem>): void => change(() => setItems(items.map((i) => (i.key === key ? { ...i, ...now } : i))));
  function addItem(): void {
    change(() => setItems([...items, newItem()]));
    setTimeout(() => form.current?.querySelector<HTMLElement>(`[data-at="item.${items.length}"] input`)?.focus(), 0);
  }
  // Said once the name is typed, and only while the cost is split another way.
  const last = entry ? null : lastSplit(g.entries, what, g.people);
  const splitNow: Typed = split === "items" ? {} : split === "equally" ? Object.fromEntries([...among].map((id) => [id, "1"])) : shares[split];
  const another = !!last && (split !== last.split || group.people.some((p) => (Number(splitNow[p.id]) || 0) !== (Number(last.values[p.id]) || 0)));
  function splitLike({ split: way, values }: LastSplit): void {
    setSplit(way);
    if (way === "equally") setAmong(new Set(Object.keys(values))); else setShares({ ...shares, [way]: values });
  }
  const billed = split === "items" && !amount.trim() ? itemsTotal(fields.items ?? [], currency) : null;
  const sentence = problem?.help ?? (cost ? costSentence(cost, group, desk.say) : amount.trim() && "help" in tried ? tried.help : "");

  const said = useSaid(problem ? "" : sentence);

  return (
    <Dialog title={entry ? "Edit cost" : "Add cost"} sub={groups ? undefined : g.name} width={480} first={groups && `[data-at="${start?.what ? "amount" : "what"}"] input`} typed={[what, amount, date, payer, filled(paid), split, [...among].sort(), Object.values(shares).map(filled), items.filter((i) => i.what || i.amount || i.whose.size).map((i) => [i.what, i.amount, [...i.whose].sort()]), currency, rate, flipped, note, category, monthly]} onClose={onClose} footer={
      <>
        <p id="cost-says" class="sentence" data-problem={problem ? "" : undefined}>{sentence}</p>
        <p class="sr-only" role="status">{said}</p>
        <p class="sr-only" role="alert">{problem && problem.at !== "all" ? problem.help : ""}</p>
        {onDelete && <Button kind="ghost" class="to-start" icon="trash" onClick={onDelete}>Delete</Button>}
        <Button onClick={onClose}>Cancel</Button>
        <BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{entry ? "Save" : "Add cost"}</BusyButton>
      </>
    }>
      <form ref={form} class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {problem?.at === "all" && <ErrorNote error={problem.help} />}
        {entry?.question && <p class="asks" data-open={entry.question.kept ? undefined : ""}>{`${questionWords(entry.question)}.${entry.question.kept ? "" : " Once you save, that is answered."}`}</p>}
        {groups && <Select label="Group" value={g.id} options={groups.map((x) => ({ value: x.id, label: x.name }))} onChange={(id) => onGroup?.(id)} />}
        <div data-at="what"><Field label="What for" value={what} placeholder="Dinner" onInput={(v) => change(() => setWhat(v))} {...marks("what")} /></div>
        <div class="pair">
          <div data-at="amount"><Field label={`Amount (${symbol})`} value={amount} placeholder={example(currency)} onInput={(v) => change(() => setAmount(v))} {...marks("amount")}
            hint={cost && currency !== home ? `That is ${desk.say(worthOf(cost, home), home)}` : whole && /[.,'\s]/.test(amount.trim()) ? desk.say(whole, currency) : undefined} /></div>
          <div data-at="date"><DateField label="Day" value={date} onInput={(v) => change(() => setDate(v))} {...marks("date")} /></div>
        </div>
        {twin && <p class="twin"><Icon name="info" size={14} /><span>{`${desk.say(whole, currency)} is written down for ${dayInWords(date, desk.today)} already: ${twin.what}${twin.paid?.length === 1 ? `, paid by ${called(personCalled(g, twin.paid[0]?.person))}` : ""}.`}</span></p>}
        <fieldset class="part-field" data-at="paid">
          <legend class="lbl">Paid by</legend>
          <ChipGroup>
            {group.people.map((p) => <Chip key={p.id} pressed={payer === p.id} onClick={() => change(() => setPayer(p.id))}>{p.name}</Chip>)}
            <Chip pressed={payer === SEVERAL} onClick={() => change(() => setPayer(SEVERAL))}>Several people</Chip>
          </ChipGroup>
          <Reveal shows={payer === SEVERAL ? "several" : ""}>{payer === SEVERAL && (
            <div class="shares">
              {group.people.map((p) => <Row key={p.id} name={p.name} label={`${p.name} paid (${symbol})`} value={paid[p.id] ?? ""} onInput={(v) => change(() => setPaid({ ...paid, [p.id]: v }))} />)}
              {rest(paid, "amounts", setPaid)}
            </div>
          )}</Reveal>
        </fieldset>
        <fieldset class="part-field" data-at="for">
          <legend class="lbl">Split between</legend>
          <Segmented kind="choice" label="How to split" value={split} items={SPLIT_NAMES} onChange={(v) => change(() => setSplit(v))} />
          <Reveal shows={split}>{split === "items" ? (
            <div class="shares">
              {items.map((item, n) => {
                const name = item.what.trim() || `item ${n + 1}`, wrong = marks(`item.${n}`), all = still.every((p) => item.whose.has(p.id));
                return (
                  <fieldset key={item.key} class="item" data-at={`item.${n}`}>
                    <legend class="sr-only">{`Item ${n + 1}`}</legend>
                    <div class="share">
                      <div class="item-what"><Field ariaLabel={`Item ${n + 1}, what it was`} value={item.what} placeholder={n ? "Drinks" : "Pizza"} onInput={(what) => inItem(item.key, { what })} {...wrong} /></div>
                      <Field ariaLabel={`Item ${n + 1}, price (${symbol})`} width={textPx(104)} value={item.amount} placeholder="0" onInput={(v) => inItem(item.key, { amount: v })} {...wrong} />
                      {items.length > 1 && <IconButton icon="x" label={`Remove ${name}`} onClick={() => change(() => setItems(items.filter((i) => i.key !== item.key)))} />}
                    </div>
                    <ChipGroup>
                      {group.people.map((p) => <Chip key={p.id} pressed={item.whose.has(p.id)} onClick={() => inItem(item.key, { whose: new Set(group.people.map((x) => x.id).filter((id) => (id === p.id) !== item.whose.has(id))) })}>{p.name}</Chip>)}
                      {!all && <Button size="sm" kind="ghost" onClick={() => inItem(item.key, { whose: new Set(still.map((p) => p.id)) })}>Everyone</Button>}
                    </ChipGroup>
                  </fieldset>
                );
              })}
              {items.length < ITEMS_MAX && <Button size="sm" kind="ghost" icon="plus" onClick={addItem}>Add an item</Button>}
              {billed !== null && <Button size="sm" kind="ghost" onClick={() => change(() => setAmount(toDecimal(billed, currency).toFixed(decimalsToShow(billed, currency))))}>{`Set the amount to ${desk.say(billed, currency)}`}</Button>}
              {cost?.items && (
                <div class="comes-to">
                  <dl class="facts">{effects.filter((x) => x.part > 0).map((x) => <div key={x.person}><dt>{group.people.find((p) => p.id === x.person)?.name}</dt><dd class="num">{desk.say(x.part, home)}</dd></div>)}</dl>
                  <p class="muted">{beyondWords(cost.items, cost.amount, currency, desk.say)}</p>
                </div>
              )}
            </div>
          ) : split === "equally" ? (
            <ChipGroup>
              {group.people.map((p) => (
                <Chip key={p.id} pressed={among.has(p.id)} onClick={() => change(() => setAmong(new Set(group.people.map((x) => x.id).filter((id) => (id === p.id ? !among.has(id) : among.has(id))))))}>{p.name}</Chip>
              ))}
              {still.some((p) => !among.has(p.id)) && <Button size="sm" kind="ghost" onClick={() => change(() => setAmong(new Set(still.map((p) => p.id))))}>Everyone</Button>}
              {/* For one that only a few of many share: they are picked, and not all the others taken out one by one. */}
              {among.size >= A_LOT && still.every((p) => among.has(p.id)) && <Button size="sm" kind="ghost" onClick={() => change(() => setAmong(new Set()))}>Pick who</Button>}
            </ChipGroup>
          ) : (
            <div class="shares">
              {group.people.map((p) => {
                const part = effects.find((x) => x.person === p.id)?.part ?? 0;
                return <Row key={p.id} name={p.name} label={`${p.name}, ${split === "parts" ? "parts" : split === "percent" ? "percent" : `amount (${symbol})`}`} value={shares[split][p.id] ?? ""} unit={split === "percent" ? "%" : ""}
                  result={cost && (split !== "amounts" || currency !== home) ? desk.say(part, home) : undefined} steps={split === "parts"} onInput={(v) => change(() => setShares({ ...shares, [split]: { ...shares[split], [p.id]: v } }))} />;
              })}
              {split !== "parts" && rest(shares[split], split, (t) => setShares({ ...shares, [split]: t }))}
            </div>
          )}</Reveal>
          {last && another && <LinkButton onClick={() => change(() => splitLike(last))}>{`Split it like “${last.what}” from ${dayInWords(last.date, desk.today)}`}</LinkButton>}
        </fieldset>
        <Disclosure title="More details" defaultOpen={!!entry?.note || !!entry?.monthly || currency !== home}>
          <div class="fields">
            <Select label="Currency it was paid in" value={currency} options={currencyOptions} onChange={(v) => change(() => { setCurrency(v); setRate(""); setFlipped(upsideDown(v)); })} />
            {currency !== home && (
              <div data-at="rate"><Field label={flipped ? `1 ${home} in ${currency}` : `1 ${currency} in ${home}`} value={rate} placeholder="The rate you paid" onInput={(v) => change(() => setRate(v))} {...marks("rate")}
                hint={<LinkButton size="inline" onClick={() => change(() => { setFlipped(!flipped); setRate(""); })}>{flipped ? `Type it as 1 ${currency} in ${home}` : `Type it as 1 ${home} in ${currency}`}</LinkButton>} /></div>
            )}
            <Select label="Kind of cost" value={category} options={[{ value: "", label: what.trim() ? `${KIND_NAMES[usualKind(what, chosen)]} (by its name)` : "By its name" }, ...KINDS.map((k) => ({ value: k as string, label: KIND_NAMES[k] }))]} onChange={(v) => change(() => setCategory(v))} />
            <TextArea label="Note" value={note} onInput={setNote} rows={2} maxLength={NOTE_MAX} />
            <Checkbox label="Comes every month" sub="When the day comes again, one press adds the next one. Nothing is added by itself." checked={monthly} onChange={setMonthly} />
          </div>
        </Disclosure>
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

/** One person's number, with what it comes to beside it. */
function Row({ name, label, value, unit, result, steps, onInput }: { name: string; label: string; value: string; unit?: string; result?: string; steps?: boolean; onInput: (v: string) => void }) {
  const step = (e: KeyboardEvent): void => {
    if (!steps || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    onInput(String(Math.max(0, (Number(value) || 0) + (e.key === "ArrowUp" ? 1 : -1))));
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys count the parts in the field inside up and down
    <div class="share" onKeyDown={step}>
      <span class="share-name">{name}</span>
      {result !== undefined && <span class="num muted">{result}</span>}
      <Field ariaLabel={label} width={textPx(104)} value={value} placeholder="0" onInput={onInput} />
      {unit && <span class="muted" aria-hidden="true">{unit}</span>}
    </div>
  );
}
