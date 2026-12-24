// Finds somebody else for one subscription and, with one press each, for what else the same person looks after.
import { BusyButton, Button, Checkbox, Dialog, ErrorNote, LinkButton } from "@mini/kit";
import { useState } from "preact/hooks";
import type { Me, Row } from "./teamSubs";
import { explain } from "./useBills";

/** `rows`: the one it was opened from first. */
export function StepBackDialog({ team, rows, me, onSave, onClose }: { team: string; rows: readonly Row[]; me: Me; onSave: (rows: Row[]) => Promise<void>; onClose: () => void }) {
  const [picks, setPicks] = useState<readonly string[]>(rows.slice(0, 1).map((r) => r.key)), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const owner = rows[0]?.sub.owner, picked = rows.filter((r) => picks.includes(r.key));
  async function save() {
    if (busy) return;
    if (!picked.length) { setError("Pick at least one subscription."); return; }
    setBusy(true); setError("");
    try { await onSave(picked); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Find someone to look after them" width={420} typed={[...picks].sort()} onClose={onClose}
      sub={`Everyone in ${team} sees which ones need someone, and takes over the ones they want. Until then ${owner?.id === me.id ? "you look" : `${owner?.name} looks`} after them.`}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Ask everyone</BusyButton></>}>
      <form class="bi-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <fieldset class="bi-field"><legend class="lbl">Subscriptions</legend>
          <div class="bi-picks">{rows.map((r) => <Checkbox key={r.key} checked={picks.includes(r.key)} label={r.sub.name} onChange={(on) => { setError(""); setPicks(on ? [...picks, r.key] : picks.filter((k) => k !== r.key)); }} />)}</div>
          {picked.length < rows.length && <LinkButton size="inline" onClick={() => { setError(""); setPicks(rows.map((r) => r.key)); }}>{`Pick all ${rows.length}`}</LinkButton>}
        </fieldset>
        <ErrorNote error={error} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}
