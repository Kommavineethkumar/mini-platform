// Above the shared week: what is left over of the last dinners, so that someone has it for lunch and it is not thrown away. It is
// up here because yesterday's dinner is not among the seven days any more.
import { BusyButton, Button, Dialog, ErrorNote, NumberField } from "@mini/kit";
import { useState } from "preact/hooks";
import { type Desk, type Done, type WeekPlan, words } from "./api";
import { dayInWords } from "./days";
import { LEFT_DAYS, LEFT_MAX, type LeftOver } from "./dinners";
import { Words } from "./parts";

export function LeftLine({ left, mayWrite, desk, onChange }: { left: NonNullable<WeekPlan["left"]>; mayWrite: boolean; desk: Desk; onChange: (l: LeftOver) => void }) {
  const [busy, setBusy] = useState("");
  if (!left.all.length) return null;
  async function run(l: LeftOver, work: () => Promise<Done>): Promise<void> {
    if (busy) return;
    setBusy(l.id);
    try { const r = await work(); desk.tell(r.message, r.undo); } catch (e) { desk.fail(e); }
    setBusy("");
  }
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul class="lines-up" role="list" aria-label="Left over">
      {left.all.map((l) => (
        <li key={l.id} data-mine={l.mine || undefined}>
          <Words class="line-text">{l.text}</Words>
          {mayWrite && (
            <span class="do">
              <Button size="sm" label={`Change what is left of ${l.name}`} onClick={() => onChange(l)}>Change</Button>
              <BusyButton size="sm" busy={busy === l.id} label={l.mine ? `Leave ${l.name} for someone else` : `I’ll have some ${l.name}`} onClick={() => void run(l, () => left.have(l, !l.mine))}>{l.mine ? "Not after all" : "I’ll have some"}</BusyButton>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function LeftDialog({ of, place, today, onSave, onClose }: { of: Pick<LeftOver, "name" | "date"> & { portions?: number }; place: string; today: string; onSave: (portions: number) => Promise<void>; onClose: () => void }) {
  const [n, setN] = useState<number | null>(of.portions ?? 1), [busy, setBusy] = useState(false), [error, setError] = useState(""), [wrong, setWrong] = useState("");
  async function save(portions: number | null): Promise<void> {
    if (busy) return;
    if (portions === null || !Number.isInteger(portions) || portions < 0 || portions > LEFT_MAX || (portions === 0 && !of.portions)) { setWrong(`Choose a whole number from 1 to ${LEFT_MAX}.`); return; }
    setBusy(true); setError("");
    try { await onSave(portions); } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title={`Left over of ${of.name}`} sub={`Everyone in ${place} sees it above the week until ${LEFT_DAYS} days after the dinner, and can say that they have some.`} width={400} onClose={onClose}
      footer={<>{!!of.portions && <Button kind="ghost" disabled={busy} onClick={() => void save(0)}>Nothing left</Button>}<Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save(n)}>Save</BusyButton></>}>
      <form class="fields" noValidate onSubmit={(e) => { e.preventDefault(); void save(n); }}>
        <NumberField label="Portions" value={n} min={1} max={LEFT_MAX} steppers hint={`Of the dinner ${dayInWords(of.date, today)}.`} error={wrong} onInput={(v) => { setN(v); setWrong(""); }} />
        <ErrorNote error={error} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}
