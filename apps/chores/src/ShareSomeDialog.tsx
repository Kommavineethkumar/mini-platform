// Several chores of one's own go to the team in one press: tick them, read who will see what of them.
import { BusyButton, Button, Checkbox, Dialog, ErrorNote } from "@mini/kit";
import { useState } from "preact/hooks";
import type { ChoreRow } from "./core";
import { capital } from "./days";
import { explain } from "./useChores";
import type { Shared } from "./useShared";

const chores = (n: number): string => `${n} ${n === 1 ? "chore" : "chores"}`;

export function ShareSomeDialog({ own, have, shared, onShare, onClose }: { /** The person's own chores that can go. */ own: readonly ChoreRow[]; /** The names on the shared list. */ have: readonly string[]; shared: Shared; onShare: (rows: ChoreRow[]) => Promise<void>; onClose: () => void }) {
  const [picked, setPicked] = useState<readonly string[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const there = new Set(have.map((n) => n.toLowerCase())), free = own.filter((r) => !there.has(r.name.toLowerCase())), chosen = free.filter((r) => picked.includes(r.id)), all = free.length > 0 && chosen.length === free.length;
  async function share(): Promise<void> {
    if (busy || !chosen.length) return;
    setBusy(true); setError("");
    try { await onShare(chosen); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title={`Share with ${shared.place}`} sub="Pick what you do together." width={480} typed={[...picked].sort()} onClose={onClose}
      footer={<>{free.length > 1 && <Button kind="ghost" disabled={busy} onClick={() => setPicked(all ? [] : free.map((r) => r.id))}>{all ? "Pick none" : "Pick all"}</Button>}<Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Sharing…" disabled={!chosen.length || !shared.live} onClick={() => void share()}>{chosen.length ? `Share ${chores(chosen.length)}` : "Share chores"}</BusyButton></>}>
      <div class="ch-form">
        <fieldset class="ch-field ch-some">
          <legend class="sr-only">Your chores</legend>
          {own.map((r) => { const has = there.has(r.name.toLowerCase()); return <Checkbox key={r.id} label={r.name} sub={[has ? "One with this name is on the shared list" : capital(r.rhythm), r.place].filter(Boolean).join(", ")} checked={!has && picked.includes(r.id)} disabled={has} onChange={(on) => setPicked((was) => (on ? [...was, r.id] : was.filter((x) => x !== r.id)))} />; })}
        </fieldset>
        <p data-tells>{`They move from your list to the shared one. Everyone in ${shared.place} sees their names, places and notes, how often they are due and the days they were done, and can mark them done.`}</p>
        <p class="muted">What you wrote on those days stays with you.</p>
        {!shared.live && <p role="status">{shared.offline ? "You are offline. Share them when you are back online." : "The shared list is still opening."}</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
