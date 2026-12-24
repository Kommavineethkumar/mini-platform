// "Buy again": what the team wrote on the shared list before and bought. Ticking puts it back with the amount it had.
import { BusyButton, Button, Checkbox, Dialog, ErrorNote } from "@mini/kit";
import { useState } from "preact/hooks";
import { type Desk, type Done, words } from "./api";
import { type Bought, boughtText } from "./buyAgain";
import { Words } from "./parts";
import { counted } from "./sentences";

export function BuyAgainDialog({ again, desk, onClose }: { again: BuyAgain; desk: Desk; onClose: () => void }) {
  const [on, setOn] = useState<ReadonlySet<string>>(new Set()), [busy, setBusy] = useState<"" | "put" | "forget">(""), [error, setError] = useState("");
  // While it saves, the list has them before the Portal has answered: what was on screen stays until then.
  const [held, setHeld] = useState<readonly Bought[] | null>(null), things = held ?? again.things, picked = things.filter((b) => on.has(b.id)).map((b) => b.id);

  const turn = (id: string): void => { const next = new Set(on); if (!next.delete(id)) next.add(id); setOn(next); setError(""); };
  async function run(what: "put" | "forget"): Promise<void> {
    if (busy || !picked.length) return;
    setBusy(what); setHeld(things); setError("");
    try { const r = await again[what](picked); onClose(); desk.tell(r.message, r.undo); } catch (e) { setError(words(e)); setBusy(""); setHeld(null); }
  }
  return (
    <Dialog title="Buy again" width={420} onClose={onClose} footer={<>
      <Button onClick={onClose}>Cancel</Button>
      <BusyButton busy={busy === "forget"} busyLabel="Removing…" disabled={!picked.length || busy === "put"} onClick={() => void run("forget")}>Stop offering</BusyButton>
      <BusyButton kind="primary" busy={busy === "put"} busyLabel="Adding…" disabled={!picked.length || busy === "forget"} onClick={() => void run("put")}>{picked.length ? `Add ${counted(picked.length, "thing")}` : "Add"}</BusyButton>
    </>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void run("put"); }}>
        <p class="muted">What people wrote on this list before and bought, most often first.</p>
        {things.length ? (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          <ul class="ticks" role="list">
            {things.map((b) => <li key={b.id}><Checkbox checked={on.has(b.id)} onChange={() => turn(b.id)} label={<Words>{b.name}</Words>} sub={boughtText(b, desk.today)} /></li>)}
          </ul>
        ) : <p role="status">There is nothing to offer just now.</p>}
        <ErrorNote error={error} />
        <button type="submit" hidden>Add</button>
      </form>
    </Dialog>
  );
}
export interface BuyAgain {
  /** What was bought before and is not still to buy. */
  things: readonly Bought[];
  put(ids: readonly string[]): Promise<Done>;
  /** Takes things out of what is offered, for everyone. */
  forget(ids: readonly string[]): Promise<Done>;
}
