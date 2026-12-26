// A list that was pasted: what each line was read as, before any of it is added.
import { BusyButton, Button, Checkbox, Dialog, ErrorNote, useFieldId } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Fields } from "./core";
import { plural } from "./days";
import type { Line } from "./pasted";
import { preview } from "./preview";
import { explain } from "./useCountdowns";

export function PastedForm({ lines, onSave, onClose }: { lines: Line[]; onSave: (all: Fields[]) => Promise<void>; onClose: () => void }) {
  // "Birthdays" over a list says it for every line under it.
  const headed = lines.some((l) => !l.fields && /\b(?:birthdays?|anniversar(?:y|ies))\b/i.test(l.text));
  const [yearly, setYearly] = useState(headed), [busy, setBusy] = useState(false), [error, setError] = useState(""), errorId = useFieldId("cd-error");
  const all = lines.map((l) => l.fields && { ...l.fields, ...(yearly ? { yearly: true, up: false } : {}) }), found = all.flatMap((f) => f ?? []);
  // There is nothing left to write here, so Enter adds them.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => body.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>(".btn.primary")?.focus(), []);
  async function save() {
    if (busy) return;
    setBusy(true); setError("");
    try { await onSave(found); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title={`Add ${plural(found.length, "countdown")}`} width={440} typed={yearly !== headed} onClose={onClose} footer={<>
      <Button onClick={onClose}>Cancel</Button>
      <BusyButton kind="primary" busy={busy} busyLabel="Adding…" onClick={() => void save()}>{`Add all ${found.length}`}</BusyButton>
    </>}>
      <div ref={body} class="cd-form">
        <ul class="cd-pasted" aria-label="What was pasted">{lines.map((l, n) => <li key={n} class="cd-reads"><span class="cd-name">{l.text}</span><span>{all[n] ? preview(all[n]) : "No day in it, so it is left out"}</span></li>)}</ul>
        <Checkbox checked={yearly} onChange={setYearly} label="Every year, all of them" sub="Birthdays and anniversaries come every year without this" />
        <ErrorNote id={errorId} error={error} />
      </div>
    </Dialog>
  );
}
