// "Plan these again": what the team ate in the week on screen, on the same days of another week. Nothing is planned until the person
// says so, and what is planned there already starts unticked.
import { BusyButton, Button, Checkbox, Dialog, ErrorNote, Select } from "@mini/kit";
import { useState } from "preact/hooks";
import { againOn, weeksFor } from "./again";
import { type Desk, words } from "./api";
import { dayAndMonth, weekday } from "./days";
import type { PlannedWeek } from "./dinners";
import { Words } from "./parts";
import { counted } from "./sentences";
import type { SharedDinners } from "./useDinners";

export function AgainDialog({ week, shared, desk, onClose, onPlanned }: { week: PlannedWeek; shared: SharedDinners; desk: Desk; onClose: () => void; /** Called with the first day of the week they went to. */ onPlanned: (from: string) => void }) {
  const weeks = weeksFor(week.from, desk.today), [to, setTo] = useState(weeks[0]?.from ?? ""), [turned, setTurned] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  // While it saves, the other week has them before the Portal has answered: what was on screen stays until then.
  const [kept, setKept] = useState<ReturnType<typeof againOn> | null>(null), list = kept ?? againOn(week, shared.all, to);
  // What is there already is off unless the person wants it twice; everything else is on unless they do not.
  const on = list.filter((l) => turned.has(l.id) === l.there);

  const turn = (id: string): void => { const next = new Set(turned); if (!next.delete(id)) next.add(id); setTurned(next); setError(""); };
  async function plan(): Promise<void> {
    if (busy || !on.length) return;
    setBusy(true); setKept(list); setError("");
    try { const r = await shared.again(on.map(({ id, date }) => ({ id, date }))); onClose(); onPlanned(to); desk.tell(r.message, r.undo); } catch (e) { setError(words(e)); setBusy(false); setKept(null); }
  }
  return (
    <Dialog title="Plan these again" width={440} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Planning…" disabled={!on.length} onClick={() => void plan()}>{on.length ? `Plan ${counted(on.length, "dinner")}` : "Plan"}</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void plan(); }}>
        <Select label="For which week" value={to} options={weeks.map((w) => ({ value: w.from, label: w.name }))} onChange={(v) => { setTo(v); setTurned(new Set()); setError(""); }} hint="Each goes on the same day of that week. People say again whether they cook or eat along." />
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul class="ticks" role="list">
          {list.map((l) => (
            <li key={l.id}><Checkbox checked={turned.has(l.id) === l.there} onChange={() => turn(l.id)} label={<Words>{l.name}</Words>} sub={`${weekday(l.date)} ${dayAndMonth(l.date, desk.today)}${l.there ? ". Planned for that day already" : l.beside.length ? `, next to ${l.beside.join(", ")}` : ""}`} /></li>
          ))}
        </ul>
        <ErrorNote error={error} />
        <button type="submit" hidden>Plan</button>
      </form>
    </Dialog>
  );
}
