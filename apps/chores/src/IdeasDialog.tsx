// Common chores to pick from: tick several and add them in one press. One that is in the list already says so.
import { BusyButton, Button, Checkbox, Dialog, ErrorNote } from "@mini/kit";
import { useState } from "preact/hooks";
import { capital } from "./glances";
import { IDEAS, type Idea } from "./ideas";
import { explain } from "./useChores";

export function IdeasDialog({ have, onAdd, onClose }: { have: readonly string[]; onAdd: (ideas: Idea[]) => Promise<void>; onClose: () => void }) {
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const there = new Set(have.map((n) => n.toLowerCase()));
  async function add() {
    if (busy || !picked.length) return;
    setBusy(true); setError("");
    try { await onAdd(IDEAS.flatMap((g) => g.ideas).filter((i) => picked.includes(i.name))); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Ideas" sub="Pick what fits your home. You can change each one later." width={600} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Adding…" disabled={!picked.length} onClick={() => void add()}>{picked.length ? `Add ${picked.length} ${picked.length === 1 ? "chore" : "chores"}` : "Add chores"}</BusyButton></>}>
      <div class="ch-ideas">
        {IDEAS.map((g) => (
          <fieldset key={g.place} class="ch-field">
            <legend class="ch-group">{g.place}</legend>
            {g.ideas.map((i) => {
              const has = there.has(i.name.toLowerCase());
              return <Checkbox key={i.name} label={i.name} sub={has ? "In your list" : capital(i.rhythm)} checked={has || picked.includes(i.name)} disabled={has}
                onChange={(on) => setPicked((all) => (on ? [...all, i.name] : all.filter((n) => n !== i.name)))} />;
            })}
          </fieldset>
        ))}
      </div>
      <ErrorNote error={error} />
    </Dialog>
  );
}
