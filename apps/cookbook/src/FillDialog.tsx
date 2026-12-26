// "Fill the empty days": a dish of the team for each day of the shared week that has nothing yet. Nothing is planned until the
// person says so, and each day can have another dish or stay empty.
import { BusyButton, Button, Checkbox, Dialog, ErrorNote, IconButton, NumberField } from "@mini/kit";
import { useMemo, useState } from "preact/hooks";
import { type Desk, words } from "./api";
import { dayInWords } from "./days";
import { LIMITS } from "./dish";
import { another, fill, ideasFor } from "./fill";
import type { Eater } from "./notEaten";
import { Dots, Words } from "./parts";
import { counted } from "./sentences";
import { capital } from "./shopping";
import type { TeamRow } from "./teamDishes";
import type { SharedDinners } from "./useDinners";

const servesOk = (n: number | null): n is number => n !== null && Number.isInteger(n) && n >= 1 && n <= LIMITS.serves;

export function FillDialog({ days, rows, people, shared, desk, onClose }: { days: readonly string[]; rows: readonly TeamRow[]; people: readonly Eater[]; shared: SharedDinners; desk: Desk; onClose: () => void }) {
  const { ideas, apart } = useMemo(() => ideasFor(rows, shared.all, people, desk.today), [rows, shared.all, people, desk.today]);
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({}), [off, setOff] = useState<ReadonlySet<string>>(new Set()), [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [forMany, setForMany] = useState<number | null>(() => lastServes(shared) ?? ideas[0]?.serves ?? 2);
  // While it saves, the week has the new dinners before the Portal has answered: what was on screen stays until then.
  const [kept, setKept] = useState<{ list: ReturnType<typeof fill>; without: number } | null>(null), fresh = fill(days, ideas, chosen), { list, without } = kept ?? { list: fresh, without: days.length - fresh.length };
  const on = list.filter((l) => !off.has(l.date)), taken = new Set(list.map((l) => l.idea.id));

  const tick = (date: string, yes: boolean): void => { const next = new Set(off); if (yes) next.delete(date); else next.add(date); setOff(next); };
  function change(date: string, now: string): void {
    const id = another(ideas, now, taken);
    if (!id) return;
    // The other days keep what they show.
    setChosen({ ...Object.fromEntries(list.map((l) => [l.date, l.idea.id])), [date]: id });
    setSaid(`${capital(dayInWords(date, desk.today))}: ${ideas.find((i) => i.id === id)?.name}`);
  }
  async function plan(): Promise<void> {
    if (busy || !on.length) return;
    if (!servesOk(forMany)) { setError(`Choose for how many: a whole number from 1 to ${LIMITS.serves}.`); return; }
    setBusy(true); setKept({ list, without }); setError("");
    try { const r = await shared.fill(on.map((l) => ({ date: l.date, dish: l.idea.id, servings: forMany }))); onClose(); desk.tell(r.message, r.undo); } catch (e) { setError(words(e)); setBusy(false); setKept(null); }
  }
  return (
    <Dialog title="Fill the empty days" width={440} onClose={onClose} footer={
      list.length ? <><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Planning…" disabled={!on.length} onClick={() => void plan()}>{on.length ? `Plan ${counted(on.length, "dinner")}` : "Plan"}</BusyButton></> : <Button onClick={onClose}>Close</Button>
    }>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void plan(); }}>
        <p class="muted">{list.length ? "From the shared dishes: first what people would like, then what was not planned for a while." : days.length ? "Every shared dish is planned already, or has something in it that someone here does not eat." : "Every day has something planned now."}</p>
        {list.length > 0 && (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          <ul class="ticks fills" role="list">
            {list.map(({ date, idea }) => (
              <li key={date}>
                <Checkbox checked={!off.has(date)} onChange={(yes) => tick(date, yes)} label={<Words>{idea.name}</Words>} sub={<Dots text={`${capital(dayInWords(date, desk.today))} · ${idea.why}`} />} />
                {ideas.length > list.length && <IconButton icon="refresh" label={`Another dish for ${dayInWords(date, desk.today)}`} onClick={() => change(date, idea.id)} />}
              </li>
            ))}
          </ul>
        )}
        <p class="sr-only" role="status">{said}</p>
        {list.length > 0 && <NumberField label="For how many" invalid={!!error && !servesOk(forMany)} describedBy="fill-says" value={forMany} min={1} max={LIMITS.serves} steppers onInput={(n) => { setForMany(n); setError(""); }} />}
        {list.length > 0 && (without > 0 || apart > 0) && <p class="muted small">{[without ? `${counted(without, "day stays", "days stay")} empty, because there are no more shared dishes to suggest.` : "", apart ? `${counted(apart, "dish has", "dishes have")} something in ${apart === 1 ? "it" : "them"} that someone here does not eat, so ${apart === 1 ? "it is" : "they are"} not suggested.` : ""].filter(Boolean).join(" ")}</p>}
        <ErrorNote id="fill-says" error={error} />
        <button type="submit" hidden>Plan</button>
      </form>
    </Dialog>
  );
}

/** For how many the last dinner with a dish was planned: a household is mostly as many as last time. */
const lastServes = ({ all }: SharedDinners): number | undefined => all.filter((d) => d.serves).reduce<(typeof all)[number] | undefined>((a, d) => (!a || d.at > a.at ? d : a), undefined)?.serves;
