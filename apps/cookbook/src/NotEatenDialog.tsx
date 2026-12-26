// What people here do not eat: one's own words to write, and everyone's to read. Nobody is asked why.
import { BusyButton, Button, Chip, ChipGroup, Dialog, ErrorNote, Field } from "@mini/kit";
import { useState } from "preact/hooks";
import { type Desk, words } from "./api";
import { flat } from "./dish";
import { Words } from "./parts";
import type { NotEaten } from "./useNotEaten";

const OFTEN = ["Meat", "Pork", "Beef", "Fish", "Shellfish", "Nuts", "Eggs", "Dairy", "Gluten"];

/** Foods with commas between them, and the ones people often write down to press. */
export function FoodsField({ label, text, hint, onText }: { label: string; text: string; hint: string; onText: (text: string) => void }) {
  const have = text.split(",").map((w) => flat(w.trim())).filter(Boolean);
  return (
    <div>
      <Field label={label} value={text} autoFocus onInput={onText} placeholder="onions, nuts" hint={hint} />
      <ChipGroup class="offered" label="Often written down">{OFTEN.filter((o) => !have.includes(flat(o))).map((o) => <Chip key={o} size="sm" icon="plus" onClick={() => onText([...text.split(",").map((w) => w.trim()).filter(Boolean), o.toLowerCase()].join(", "))}>{o}</Chip>)}</ChipGroup>
    </div>
  );
}

export function NotEatenDialog({ eaters: { place, me, people, mayWrite, write }, desk, onClose }: { eaters: NotEaten; desk: Desk; onClose: () => void }) {
  const [text, setText] = useState(() => people?.find((p) => p.id === me)?.words.join(", ") ?? ""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  // Someone who may only look from now on keeps what they typed, to copy it.
  const typed = text.trim() !== (people?.find((p) => p.id === me)?.words.join(", ") ?? "");
  const others = (people ?? []).filter((p) => p.id !== me);
  async function save(): Promise<void> {
    if (busy || !mayWrite) return;
    setBusy(true); setError("");
    try { const r = await write(text); onClose(); desk.tell(r.message, r.undo); } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title="What people do not eat" width={440} onClose={onClose}
      footer={mayWrite ? <><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton></> : <Button onClick={onClose}>Close</Button>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {!mayWrite && typed && <p class="small" role="status">You can only look at this now, so it cannot be saved. Copy your words if you still need them.</p>}
        {(mayWrite || typed) && <FoodsField label="You do not eat" text={text} hint={`With commas between. Everyone in ${place} sees this.`} onText={(t) => { setText(t); setError(""); }} />}
        {others.length > 0 ? (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          <ul class="eaters" role="list" aria-label="Others">{others.map((p) => <li key={p.id}><b><Words>{p.name}</Words></b> <Words class="muted">{p.words.join(", ")}</Words></li>)}</ul>
        ) : <p class="muted">Nobody else has written anything down yet.</p>}
        <p class="muted small">Mini looks for these words in what is planned, and says so on the dinner. It can miss some, so ask when it matters.</p>
        <ErrorNote error={error} />
        {mayWrite && <button type="submit" hidden>Save</button>}
      </form>
    </Dialog>
  );
}
