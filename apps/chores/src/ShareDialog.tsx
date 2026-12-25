// Before a chore of one's own goes to the team: who will see it, and what of it.
import { BusyButton, Button, Dialog, ErrorNote } from "@mini/kit";
import { useState } from "preact/hooks";
import { explain } from "./useChores";
import type { Shared } from "./useShared";

export function ShareDialog({ name, shared, onShare, onClose }: { name: string; shared: Shared; onShare: () => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function share() {
    if (busy) return;
    setBusy(true); setError("");
    try { await onShare(); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title={`Share with ${shared.place}`} sub={name} width={420} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Sharing…" disabled={!shared.live} onClick={() => void share()}>Share chore</BusyButton></>}>
      <div class="ch-form">
        <p data-tells>{`It moves from your list to the shared one. Everyone in ${shared.place} sees its name, place and notes, how often it is due and the days it was done, and can mark it done.`}</p>
        <p class="muted">What you wrote on those days stays with you.</p>
        {!shared.live && <p role="status">{shared.offline ? "You are offline. Share it when you are back online." : "The shared list is still opening."}</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
