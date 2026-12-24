// What someone brings along to a shared dinner: one's own words, with what the others bring beside them, so that not everyone
// brings bread.
import { BusyButton, Button, Chip, ChipGroup, Dialog, ErrorNote, Field } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { words } from "./api";
import type { Planned } from "./dinners";
import { flat } from "./dish";
import { Words } from "./parts";

const OFTEN = ["Salad", "Bread", "Dessert", "Drinks", "Fruit", "Snacks"];

export function BringDialog({ meal, place, onSave, onClose }: { meal: Planned; place: string; onSave: (what: string) => Promise<void>; onClose: () => void }) {
  const had = meal.brings?.mine ?? "", mine = !!had;
  const [text, setText] = useState(had), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const others = meal.brings?.others ?? [], taken = others.map((p) => flat(p.what));
  const form = useRef<HTMLFormElement>(null);
  /** Back to the field, so that Return saves it. */
  const pick = (what: string): void => { setText(what); setError(""); form.current?.querySelector("input")?.focus(); };
  async function save(what: string): Promise<void> {
    if (busy) return;
    setBusy(true); setError("");
    try { await onSave(what); } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title={`Bring something to ${meal.name}`} width={420} onClose={onClose}
      footer={<>{mine && <Button kind="ghost" disabled={busy} onClick={() => void save("")}>Bring nothing</Button>}<Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save(text)}>Save</BusyButton></>}>
      <form ref={form} class="fields" onSubmit={(e) => { e.preventDefault(); void save(text); }}>
        <div>
          <Field label="You bring" value={text} autoFocus onInput={(t) => { setText(t); setError(""); }} placeholder="salad" hint={`Everyone in ${place} sees this.`} />
          <ChipGroup class="offered" label="Often brought">{OFTEN.filter((o) => flat(o) !== flat(text) && !taken.some((t) => t.includes(flat(o)))).map((o) => <Chip key={o} size="sm" icon="plus" onClick={() => pick(o.toLowerCase())}>{o}</Chip>)}</ChipGroup>
        </div>
        {others.length > 0 && (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          <ul class="eaters" role="list" aria-label="Others">{others.map((p) => <li key={p.id}><b><Words>{p.name}</Words></b> <Words class="muted">{`brings ${p.what}`}</Words></li>)}</ul>
        )}
        <ErrorNote error={error} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}
