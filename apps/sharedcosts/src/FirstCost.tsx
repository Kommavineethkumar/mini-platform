// The first screen while there is no group: who shared it, what it came to, and at once who owes whom. The press keeps it, as a group
// with that one cost in it.
import { BusyButton, Chip, ChipGroup, EmptyPanel, Field, LinkButton, Select, useFirstField } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { currencyOptions } from "./CostForm";
import { currencyOf } from "@mini/types/currencies";
import { type FirstAt, type FirstCostValues, readFirst } from "./readFirst";
import { ME, splitNames } from "./group";
import { example } from "./money";
import { messageOf } from "./shared";
import { moneyIn } from "./viewMoney";

/** `asked` goes up each time Mini asks for the first step. */
export function FirstCost({ today, usual, asked, onKeep, onGroup, onImport }: { today: string; usual: string; asked: number; onKeep: (v: FirstCostValues) => Promise<void>; onGroup: () => void; onImport: () => void }) {
  const form = useRef<HTMLFormElement>(null);
  const [names, setNames] = useState(""), [what, setWhat] = useState(""), [amount, setAmount] = useState(""), [payer, setPayer] = useState(ME), [currency, setCurrency] = useState(usual);
  const [choosing, setChoosing] = useState(false), [problem, setProblem] = useState<{ at: FirstAt | "all"; help: string } | null>(null), [busy, setBusy] = useState(false);
  useFirstField(form, asked);
  const others = splitNames(names), paidBy = others.includes(payer) ? payer : ME;
  const read = readFirst({ names, what, amount, payer: paidBy, currency }, today, moneyIn(currency));
  const put = <T,>(set: (v: T) => void) => (v: T) => { setProblem(null); set(v); };
  const wrong = (at: FirstAt) => (problem?.at === at ? problem.help : undefined);
  async function save(): Promise<void> {
    if (busy) return;
    if (!read.ok) { setProblem(read); requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()); return; }
    setBusy(true);
    try { await onKeep(read.values); } catch (e) { setProblem({ at: "all", help: messageOf(e) }); setBusy(false); }
  }
  return (
    <EmptyPanel fill level={2} icon="users" title="Who paid, and who owes whom?" body="Write down one thing you shared. Shared costs works out who pays whom, now and as more comes in.">
      <form ref={form} class="fields first-cost" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Shared with" value={names} placeholder="Ana, Ben" onInput={put(setNames)} error={wrong("names")} />
        <div class="pair">
          <Field label="What for" value={what} placeholder="Dinner" onInput={put(setWhat)} error={wrong("what")} />
          <Field label={`Amount (${currencyOf(currency).symbol})`} value={amount} placeholder={example(currency)} onInput={put(setAmount)} error={wrong("amount")} />
        </div>
        {others.length > 0 && <fieldset class="part-field">
          <legend class="lbl">Paid by</legend>
          <ChipGroup label="Paid by">{[ME, ...others].map((n) => <Chip key={n} pressed={n === paidBy} onClick={() => put(setPayer)(n)}>{n}</Chip>)}</ChipGroup>
        </fieldset>}
        {choosing && <Select label="Currency" value={currency} options={currencyOptions} onChange={put(setCurrency)} />}
        <div class="first-says" role={problem?.at === "all" ? "alert" : "status"}>
          {problem?.at === "all" ? <p class="problem">{problem.help}</p> : read.ok && (read.pays.length ? <ul>{read.pays.map((p) => <li key={p}>{p}</li>)}</ul> : <p>Nobody owes anything.</p>)}
        </div>
        <div class="first-acts"><BusyButton kind="primary" type="submit" busy={busy} busyLabel="Saving…">Save this cost</BusyButton></div>
        <p class="hint first-more">{!choosing && <span>{`Amounts are in ${currencyOf(currency).name}. `}<LinkButton size="inline" onClick={() => setChoosing(true)}>Change currency</LinkButton></span>}<span>{"Do you have a group in Splitwise? "}<LinkButton size="inline" onClick={onImport}>Import it</LinkButton></span><span>Nothing to split yet? <LinkButton size="inline" haspopup="dialog" onClick={onGroup}>Add group</LinkButton></span></p>
      </form>
    </EmptyPanel>
  );
}
