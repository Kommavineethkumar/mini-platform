// How much the team may pay for its subscriptions in a year: set, changed or taken away by whoever looks after the workspace.
import { BusyButton, Button, Dialog, ErrorNote, Field, LinkButton, Select } from "@mini/kit";
import { useState } from "preact/hooks";
import { typedAmount } from "./amounts";
import { CURRENCY_OPTIONS } from "./CurrencyDialog";
import type { Limit } from "./limit";
import { readMoney } from "@mini/sdk/money";
import { moneyOf, sayYear, symbolOf } from "./Price";
import { cashOf, type YearSum } from "./teamSubs";
import { explain } from "./useBills";

/** `sums`: what the team pays now, for each currency. */
export function LimitDialog({ team, limit, sums, currency: usual, onSave, onClose }: {
  team: string; limit?: Limit; sums: readonly YearSum[]; currency: string; onSave: (next: Pick<Limit, "amount" | "currency"> | null) => Promise<void>; onClose: () => void;
}) {
  const [currency, setCurrency] = useState(limit?.currency ?? sums[0]?.currency ?? usual);
  const [amount, setAmount] = useState(limit ? typedAmount(moneyOf(limit.currency), limit.amount / 10 ** cashOf(limit.currency).scale) : "");
  const [wrong, setWrong] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  async function send(next: Pick<Limit, "amount" | "currency"> | null) {
    setBusy(true); setError("");
    try { await onSave(next); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  function save() {
    if (busy) return;
    const money = readMoney(amount, cashOf(currency)), help = !amount.trim() ? "Type how much the team may pay in a year." : "help" in money ? money.help : "";
    setWrong(help);
    if (!help && "minor" in money) void send({ amount: money.minor, currency });
  }
  return (
    <Dialog title="Limit for a year" width={420} typed={[amount, currency]} onClose={onClose} sub={`Everyone in ${team} sees how much of it is left. It stops nothing.`}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>{limit ? "Save changes" : "Set the limit"}</BusyButton></>}>
      <form class="bi-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div class="bi-field">
          <div class="bi-pair">
            <Field label={`Amount (${symbolOf(currency)})`} value={amount} onInput={(v) => { setWrong(""); setAmount(v); }} error={wrong || undefined} autoFocus />
            <Select label="Currency" value={currency} onChange={(v) => { setWrong(""); setCurrency(v); }} options={CURRENCY_OPTIONS} />
          </div>
          {sums.length > 0 && <p class="hint">{`${team} pays ${sayYear(sums)} now.${sums.length > 1 || sums[0]?.currency !== currency ? " Only what is paid in this currency counts, as nothing is converted." : ""}`}</p>}
        </div>
        {limit && <LinkButton size="inline" onClick={() => { if (!busy) void send(null); }}>Remove the limit</LinkButton>}
        <ErrorNote error={error} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}
