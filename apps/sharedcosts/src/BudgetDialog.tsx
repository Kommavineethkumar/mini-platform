// The budget of a group: for all of it or for each month, for everyone together or for each person, and the days of a trip where that helps.
import { BusyButton, Button, Checkbox, DateField, Dialog, Disclosure, ErrorNote, Field, Segmented } from "@mini/kit";
import { currencyOf } from "@mini/types/currencies";
import { useRef, useState } from "preact/hooks";
import type { BudgetFields } from "./budgetChange";
import type { BudgetOut } from "./budgetWords";
import { dayCount, monthOf } from "./days";
import { budgetFor } from "./group";
import { monthName, spanOf } from "./insights";
import { decimalsToShow, example, readAmount } from "./money";
import { type Desk, type GroupFull, messageOf, minorOf } from "./shared";
import { useSaving } from "./useSaving";
import { countWord } from "./words";

type Of = "all" | "month";
/** A group that has costs over a longer time than this is a flat rather than a trip. */
const TRIP_DAYS = 62;
/** What a person chose of a budget: what is spent of it changes with every cost. */
const chosen = (b: BudgetOut | undefined): string => (b ? JSON.stringify([b.each ?? b.amount, b.each !== undefined, !!b.month, b.month ? "" : b.from, b.month ? "" : b.to]) : "");

export function BudgetDialog({ desk, group: g, onSave, onClose }: { desk: Desk; group: GroupFull; onSave: (budget: BudgetFields) => Promise<void>; onClose: () => void }) {
  const b = g.budget, now = chosen(b), had = useRef(now), held = b?.each ?? b?.amount;
  const [amount, setAmount] = useState(held === undefined ? "" : held.toFixed(decimalsToShow(minorOf(held, g.currency), g.currency))), [each, setEach] = useState(b?.each !== undefined);
  const [of, setOf] = useState<Of>(() => { const span = b || g.trip ? null : spanOf(g.entries); return b?.month || (span && dayCount(span.to) - dayCount(span.from) > TRIP_DAYS) ? "month" : "all"; });
  const [days, setDays] = useState(b?.from && b.to && !b.month ? { from: b.from, to: b.to } : { from: "", to: "" });
  const [error, setError] = useState<{ at: "amount" | "days" | ""; help: string } | null>(null), { busy, begin, end } = useSaving();
  const whole = readAmount(amount, g.currency), say = (n: number): string => desk.say(n, g.currency), change = (work: () => void): void => { setError(null); work(); };

  async function keep(fields: BudgetFields): Promise<void> {
    // The budget a teammate just set goes only when the person has seen it.
    if (now !== had.current) {
      had.current = now;
      setError({ at: "", help: `${b ? `Someone else just set another budget: ${say(minorOf(b.each ?? b.amount, g.currency))}${b.each === undefined ? "" : " for each person"}${b.month ? " a month" : ""}.` : "Someone else just took the budget away."} Press again to go ahead with yours.` });
      return;
    }
    if (!begin()) return;
    try { await onSave(fields); } catch (e) { setError({ at: "", help: messageOf(e) }); end(); }
  }
  async function save(): Promise<void> {
    if (!amount.trim()) { setError({ at: "amount", help: "Type the budget." }); return; }
    if ("help" in whole) { setError({ at: "amount", help: whole.help }); return; }
    const { from, to } = of === "all" ? days : { from: "", to: "" };
    if (!from !== !to) { setError({ at: "days", help: "Choose both the first and the last day, or leave both empty." }); return; }
    if (from > to) { setError({ at: "days", help: "The first day is after the last one." }); return; }
    await keep({ budget: amount, budgetEach: each, budgetMonthly: of === "month", budgetFrom: from, budgetTo: to });
  }

  const still = budgetFor(g.people, of === "month"), people = countWord(still, "person", "people"), all = "minor" in whole ? whole.minor : 0, month = monthName(monthOf(desk.today), desk.today);
  const comesTo = each && all ? `${people} now, ${say(all * still)} together${of === "month" ? " a month" : ""}` : `${people} in the group now`;
  return (
    <Dialog title="Budget" sub={g.shared ? "Everyone in the group sees it, and how much is left." : "See how much is left as costs come in."} width={400} typed={[amount, each, of, days]} onClose={onClose} footer={
      <>
        {b && <Button kind="ghost" class="to-start" disabled={busy} onClick={() => void keep({ budget: 0 })}>No budget</Button>}
        <Button onClick={onClose}>Cancel</Button>
        <BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton>
      </>
    }>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <ErrorNote id="budget-says" error={error?.help ?? null} />
        <Field label={`Budget (${currencyOf(g.currency).symbol})`} value={amount} placeholder={example(g.currency)} invalid={error?.at === "amount"} describedBy="budget-says" onInput={(v) => change(() => setAmount(v))}
          hint={"minor" in whole && /[.,'\s]|\d{4}/.test(amount.trim()) ? say(whole.minor) : undefined} />
        <fieldset class="part-field">
          <legend class="lbl">What it is for</legend>
          <Segmented kind="choice" label="What it is for" value={of} items={[{ value: "all", label: "All costs" }, { value: "month", label: "Each month" }]} onChange={(v) => change(() => setOf(v))} />
          {of === "month" && <p class="hint">{b?.month ? `If you change it, it counts from ${month}. The months before then have none.` : `It counts from ${month} on, and starts again each month.`}</p>}
        </fieldset>
        <Checkbox label="For each person" sub={comesTo} checked={each} onChange={(v) => change(() => setEach(v))} />
        {of === "all" && (
          <Disclosure title="First and last day" defaultOpen={!!days.from}>
            <div class="budget-days">
              <div class="pair">
                <DateField label="First day" value={days.from} invalid={error?.at === "days"} describedBy="budget-says" onInput={(from) => change(() => setDays({ ...days, from }))} />
                <DateField label="Last day" value={days.to} invalid={error?.at === "days"} describedBy="budget-says" onInput={(to) => change(() => setDays({ ...days, to }))} />
              </div>
              <p class="hint">Then you see what is left for each day. What was paid before the first day counts too.</p>
            </div>
          </Disclosure>
        )}
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}
