// The smaller dialogs: lending, the list for the insurance, the currency, and what was deleted.
import { BusyButton, Button, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, ListRow, Select, SettingRow, Skeleton, TimeField, Toggle, useFieldId, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { copyText } from "@mini/kit/src/copyText";
import { TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import { mini } from "@mini/sdk";
import { belongings, explain, saveFile } from "./api";
import { CURRENCIES, currencyOf } from "@mini/types/currencies";
import { addDays, addMonths, fullDate, isDay, monthText } from "./days";
import { columnDecimals, example, readPrice, toDecimal, toKept } from "./money";
import { isTime, type Morning } from "./reminder";
import { enterSaves } from "./ThingForm";
import type { ThingRow } from "./rows";
import { Dots } from "./ThingList";
import { sayMoney } from "./viewMoney";
import type { Actions, Deleted } from "./worker";

const PEOPLE_SHOWN = 5;
const BACK_IN: readonly [string, (day: string) => string][] = [["In a week", (d) => addDays(d, 7)], ["In 2 weeks", (d) => addDays(d, 14)], ["In a month", (d) => addMonths(d, 1)]];

export function LendDialog({ row, people = [], today, onSave, onClose }: { row: ThingRow; /** Who borrowed something before. */ people?: readonly string[]; today: string; onSave: (loan: { to: string; since: string; back: string }) => Promise<void>; onClose: () => void }) {
  const [to, setTo] = useState(row.lent?.to ?? "");
  const [since, setSince] = useState(row.lent?.since ?? today);
  const [back, setBack] = useState(row.lent?.back ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), errorId = useFieldId("bl-error");
  const kept = useKeptForm(mini, `lend:${row.id}`, row.name, { to, since, back }, (v) => { setTo(v.to); setSince(v.since); setBack(v.back); }, {}, row.lent ? [] : ["since"]);
  async function save() {
    if (busy) return;
    setBusy(true); setError("");
    try { await onSave({ to, since, back }); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  const known = people.filter((p) => p.toLowerCase() !== to.trim().toLowerCase()).slice(0, PEOPLE_SHOWN);
  return (
    <Dialog title={row.lent ? "Change the loan" : "Lend it"} sub={row.name} width={400} typed={[to, since, back]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{row.lent ? "Save changes" : "Lend it"}</BusyButton></>}>
      <form class="bl-form" onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={enterSaves(() => void save())}>
        <TypedBack kept={kept} />
        <div class="bl-field">
        <Field label="Who has it" invalid={!!error && !to.trim()} describedBy={errorId} value={to} onInput={setTo} placeholder="Ana" onEnter={() => void save()} autoFocus />
        {known.length > 0 && <ChipGroup label="People you lent to before">{known.map((p) => <Chip key={p} size="sm" onClick={() => { setTo(p); setError(""); }}>{p}</Chip>)}</ChipGroup>}
        </div>
        <div class="bl-pair">
          <DateField label="Since" value={since} max={today} onInput={setSince} />
          <DateField label="Back by (optional)" value={back} min={since} onInput={setBack} />
        </div>
        {isDay(since) && <ChipGroup label="Back by">{BACK_IN.map(([words, day]) => <Chip key={words} size="sm" pressed={back === day(since)} onClick={() => setBack(back === day(since) ? "" : day(since))}>{words}</Chip>)}</ChipGroup>}
        <ErrorNote id={errorId} error={error} />
      </form>
    </Dialog>
  );
}

type InsuranceOut = Actions["belongings.insurance.v1"]["output"];

export function InsuranceDialog({ today, onPrices, onSaved, onClose }: { today: string; /** Fills in the prices that are missing. */ onPrices: () => void; onSaved: (words: string) => void; onClose: () => void }) {
  const [list, setList] = useState<InsuranceOut | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => { belongings.call("belongings.insurance.v1", {}).then(setList, (e) => setError(explain(e))); }, []);
  const decimals = list ? columnDecimals(list.places.flatMap((p) => p.rows.flatMap((r) => (r.price ? [toKept(r.price)] : []))), list.currency) : 0;
  const say = (price: number) => sayMoney(toKept(price), list?.currency ?? "", decimals);
  const copy = async (text: string) => { const ok = await copyText(text); setCopied(ok); setError(ok ? "" : "This window cannot copy. Save the list as a file instead."); };
  return (
    <Dialog title="For insurance" sub="What your things cost when you bought them, by place" width={560} onClose={onClose}
      footer={list && list.count > 0 ? <><Button onClick={() => onSaved(saveFile(`Belongings ${today}.csv`, `\ufeff${list.csv}`, "text/csv;charset=utf-8"))}>Save as a spreadsheet file</Button><Button kind="primary" icon={copied ? "check" : "copy"} onClick={() => void copy(list.text)}>{copied ? "Copied" : "Copy list"}</Button></> : <Button onClick={onClose}>Close</Button>}>
      <ErrorNote error={error} />
      <span class="sr-only" role="status">{copied ? "List copied" : ""}</span>
      {!list ? !error && <Skeleton height={80} /> : !list.count ? <p class="muted">Nothing to list yet. Add the things you own first, with what they cost.</p> : (
        <div class="bl-ins">
          <p class="bl-total"><b class="num">{say(list.total)}</b> <span class="muted">{`for ${list.count - list.unpriced} ${list.count - list.unpriced === 1 ? "thing" : "things"}${list.unpriced ? `. ${list.unpriced} more ${list.unpriced === 1 ? "has" : "have"} no price.` : ""}`}</span></p>
          {list.unpriced > 0 && <div class="bl-ins-fill"><Button size="sm" haspopup="dialog" onClick={onPrices}>{list.unpriced === 1 ? "Fill in the missing price" : "Fill in missing prices"}</Button></div>}
          {list.places.map((p) => (
            <Disclosure key={p.place} title={<span class="bl-ins-place"><span>{p.place}</span><span class="num">{p.total ? say(p.total) : <span class="muted">No price</span>}</span></span>}>
              {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
              <ul role="list" class="bl-ins-rows">{p.rows.map((r, i) => (
                <li key={i} class="bl-ins-row"><span>{r.name}{r.made && <span class="muted">{` ${r.made}`}</span>}</span><span class="num">{r.price ? say(r.price) : <span class="muted">No price</span>}</span>
                  <span class="muted bl-ins-sub"><Dots text={[r.serial && `Serial number ${r.serial}`, r.bought && `Bought ${monthText(r.bought)}`].filter(Boolean).join(" · ")} /></span></li>
              ))}</ul>
            </Disclosure>
          ))}
          <p class="hint">{`The list has each thing with its serial number, the day it was bought and its price, as of ${fullDate(today)}. Things sold or gone are left out.`}</p>
        </div>
      )}
    </Dialog>
  );
}

/** What is missing for the insurance, all in one window: a price beside each thing that has none. What is left empty stays without one. */
export function PricesDialog({ rows, currency, onSave, onClose }: { rows: readonly ThingRow[]; currency: string; onSave: (prices: { row: ThingRow; price: number }[]) => Promise<void>; onClose: () => void }) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [wrong, setWrong] = useState<Record<string, string>>({}), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null), given = rows.filter((r) => typed[r.id]?.trim());
  useEffect(() => { if (Object.keys(wrong).length) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [wrong]);
  async function save() {
    if (busy || !given.length) return;
    const help: Record<string, string> = {}, prices: { row: ThingRow; price: number }[] = [];
    for (const row of given) {
      const read = readPrice(typed[row.id] ?? "", currency);
      if ("help" in read) help[row.id] = read.help; else prices.push({ row, price: toDecimal(read.minor) });
    }
    setWrong(help);
    if (Object.keys(help).length) return;
    setBusy(true); setError("");
    try { await onSave(prices); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Fill in prices" sub="What each cost when it was bought. Leave out the ones you do not know." width={480} typed={typed} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" disabled={!given.length} onClick={() => void save()}>{given.length > 1 ? `Save ${given.length} prices` : "Save price"}</BusyButton></>}>
      <form ref={form} class="bl-prices" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {rows.map((r, i) => (
          <div key={r.id} class="bl-price">
            <span class="bl-price-of"><span>{r.name}</span>{(r.place || r.maker) && <span class="muted">{[r.maker, r.model, r.place].filter(Boolean).join(", ")}</span>}</span>
            <Field ariaLabel={`Price of ${r.name} (${currencyOf(currency).symbol})`} autoFocus={i === 0} value={typed[r.id] ?? ""} placeholder={example(currency)} error={wrong[r.id]} onInput={(v) => setTyped((all) => ({ ...all, [r.id]: v }))} onEnter={() => void save()} />
          </div>
        ))}
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}

export function CurrencyDialog({ currency, onSave, onClose }: { currency: string; onSave: (code: string) => Promise<void>; onClose: () => void }) {
  const [code, setCode] = useState(currency);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    if (code === currency) { onClose(); return; }
    setBusy(true);
    try { await onSave(code); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  const label = (c: (typeof CURRENCIES)[number]) => `${c.name.charAt(0).toUpperCase()}${c.name.slice(1)} (${c.symbol === c.code ? c.code : `${c.symbol}, ${c.code}`})`;
  return (
    <Dialog title="Currency" width={380} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton></>}>
      <div class="bl-form">
        <Select label="Prices are in" value={code} onChange={setCode} hint="The numbers stay as you wrote them. Nothing is converted."
          options={[...CURRENCIES].sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ value: c.code, label: label(c) }))} />
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

export function MorningDialog({ morning, onSave, onClose }: { morning: Morning; onSave: (m: Morning) => Promise<void>; onClose: () => void }) {
  // They pressed "Remind me", so the switch is on already and Save is all that is left. One that is set opens as it is, to change or turn off.
  const [on, setOn] = useState(true);
  const [at, setAt] = useState(morning.at);
  const [error, setError] = useState(""), errorId = useFieldId("bl-error");
  const [busy, setBusy] = useState(false);
  async function save() {
    if (busy) return;
    if (on && !isTime(at)) { setError("Give the time, like 09:00."); return; }
    setBusy(true); setError("");
    try { await onSave({ on, at: isTime(at) ? at : morning.at }); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Remind me in the morning" width={400} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton></>}>
      <form class="bl-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div>
          <SettingRow first title="Morning reminder" sub="One notice, on a morning when something is due: a last day to return it, the end of a warranty, or a thing lent, borrowed or booked. It never says which thing. Only while Mini is open." control={<Toggle on={on} onChange={(v) => { setOn(v); setError(""); }} label="Morning reminder" />} />
          {on && <SettingRow title="Time" control={<TimeField ariaLabel="Time" invalid={!!error && !isTime(at)} describedBy={errorId} value={at} onInput={setAt} width={130} />} />}
        </div>
        <ErrorNote id={errorId} error={error} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

export function DeletedDialog({ onRestore, onClear, onClose }: { onRestore: (id: string) => Promise<void>; onClear: () => Promise<void>; onClose: () => void }) {
  const [gone, setGone] = useState<Deleted[] | null>(null);
  const [sure, setSure] = useState(false);
  /** What was just done, for a screen reader: the row that leaves shows it to everyone else. */
  const [said, setSaid] = useState("");
  const [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useKeepFocus(list);
  useListMotion(list, gone?.map((d) => d.id) ?? [], { selector: "li", ready: !!gone });
  const read = () => belongings.call("belongings.deleted.v1", {}).then((r) => setGone(r.deleted), (e) => setError(explain(e)));
  useEffect(() => { void read(); }, []);
  // The last row takes the keyboard with it, so it goes to Close.
  useEffect(() => {
    if (gone?.length === 0 && document.activeElement === document.body) [...list.current?.closest('[role="dialog"]')?.querySelectorAll("button") ?? []].pop()?.focus();
  }, [gone]);
  async function attempt(work: () => Promise<void>, done: string) {
    setError(""); setSure(false);
    try { await work(); await read(); setSaid(done); } catch (e) { setError(explain(e)); }
  }
  const what = (d: Deleted) => (d.kind === "photo" ? `Photo of ${d.name}` : d.name);
  return (
    <Dialog title="Deleted things" sub="Each is kept for 30 days, with its photos." width={440} onClose={onClose}
      footer={sure
        ? <><span class="bl-foot-start muted" role="alert">This cannot be undone.</span><Button onClick={() => setSure(false)}>Keep them</Button><Button kind="danger" onClick={() => void attempt(onClear, "All deleted for good")}>Delete for good</Button></>
        : <>{!!gone?.length && <Button kind="ghost" class="bl-foot-start" onClick={() => setSure(true)}>Delete all for good</Button>}<Button onClick={onClose}>Close</Button></>}>
      <div ref={list} class="bl-deleted">
        {!gone && !error && <Skeleton height={34} />}
        {gone?.length === 0 && <p class="muted">Nothing left to bring back.</p>}
        {!!gone?.length && (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          <ul role="list">{gone.map((d) => <li key={d.id}><ListRow size="lg" wrap title={what(d)} sub={d.when} actions={<Button size="sm" label={`Bring back ${what(d)}`} onClick={() => void attempt(() => onRestore(d.id), `Back in your list: ${what(d)}`)}>Bring back</Button>} /></li>)}</ul>
        )}
      </div>
      <p class="sr-only" role="status">{said}</p>
      <ErrorNote error={error} />
    </Dialog>
  );
}
