import { BusyButton, Button, Dialog, ErrorNote, Select } from "@mini/kit";
import { useState } from "preact/hooks";
import { CURRENCIES } from "@mini/types/currencies";
import { capital } from "./outlook";
import { explain } from "./useBills";

export const CURRENCY_OPTIONS = [...CURRENCIES].sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ value: c.code, label: `${capital(c.name)} (${c.symbol === c.code ? c.code : `${c.symbol}, ${c.code}`})` }));

export function CurrencyDialog({ code: was, hasBills, onSave, onClose }: { code: string; hasBills: boolean; onSave: (code: string) => Promise<void>; onClose: () => void }) {
  const [code, setCode] = useState(was);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    if (code === was) { onClose(); return; }
    setBusy(true); setError("");
    try { await onSave(code); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Currency" width={380} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton></>}>
      <div class="bi-form">
        <Select label="All amounts are in" value={code} onChange={setCode} options={CURRENCY_OPTIONS} hint={hasBills ? "The numbers stay as you wrote them. Nothing is converted." : undefined} />
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
