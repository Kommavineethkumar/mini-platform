// Common chores to pick from: tick several and add them in one press. One that is in the list already says so.
import { BusyButton, Button, Checkbox, Dialog, ErrorNote } from "@mini/kit";
import { useState } from "preact/hooks";
import { IDEAS, type Idea, SHARED_IDEAS } from "./ideas";
import { capital } from "./days";
import { explain } from "./useChores";

export function IdeasDialog({ have, sharedIn, onAdd, onClose }: { have: readonly string[]; /** The workspace or project, for the shared list. */ sharedIn?: string; onAdd: (ideas: Idea[]) => Promise<void>; onClose: () => void }) {
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const groups = sharedIn ? SHARED_IDEAS : IDEAS, there = new Set(have.map((n) => n.toLowerCase()));
  async function add() {
    if (busy || !picked.length) return;
    setBusy(true); setError("");
    try { await onAdd(groups.flatMap((g) => g.ideas).filter((i) => picked.includes(i.name))); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Ideas" sub={sharedIn ? `Pick what you do together. Everyone in ${sharedIn} sees them and can change them later.` : "Pick what fits your home. You can change each one later."} width={600} typed={[...picked].sort()} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Adding…" disabled={!picked.length} onClick={() => void add()}>{picked.length ? `Add ${picked.length} ${picked.length === 1 ? "chore" : "chores"}` : "Add chores"}</BusyButton></>}>
      <div class="ch-ideas">
        {groups.map((g) => (
          <fieldset key={g.place} class="ch-field">
            <legend class="ch-group mini-home-label">{g.place}</legend>
            {g.ideas.map((i) => {
              const has = there.has(i.name.toLowerCase());
              return <Checkbox key={i.name} label={i.name} sub={has ? (sharedIn ? "On the shared list" : "In your list") : capital(i.rhythm)} checked={has || picked.includes(i.name)} disabled={has}
                onChange={(on) => setPicked((all) => (on ? [...all, i.name] : all.filter((n) => n !== i.name)))} />;
            })}
          </fieldset>
        ))}
      </div>
      <ErrorNote error={error} />
    </Dialog>
  );
}
