// The first thing: what it is, where it is kept and how long its warranty is, right on the empty page. Its own page opens when it is
// added, so the day the warranty ends is what a person sees next. Everything else about it can wait, and is one press away.
// Beside it an example, added through the same action and named as one, so it says so in every list; one press removes it.
import { BusyButton, Button, Chip, ChipGroup, DateField, ErrorNote, Field, Segmented, textPx } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { explain } from "./api";
import { addMonths, fullDate, isDay } from "./days";
import type { ThingRow } from "./rows";
import type { ThingFields } from "./thing";
import { enterSaves, type Start } from "./ThingForm";

const STARTERS = ["Washing machine", "Laptop", "Bicycle", "Drill"];
const YEARS = [{ value: "0", label: "None" }, { value: "1", label: "1 year" }, { value: "2", label: "2 years" }, { value: "3", label: "3 years" }];

const EXAMPLE_NAME = "Washing machine (example)";
/** Bought a while ago, so that what is left of its warranty is the thing to see. */
export const exampleThing = (today: string): ThingFields => ({ name: EXAMPLE_NAME, place: "Laundry room", bought: addMonths(today, -14), warrantyMonths: 36, serial: "WM-20418", notes: "The receipt is in the blue folder." });
export const isExample = (r: Pick<ThingRow, "name">): boolean => r.name === EXAMPLE_NAME;

export function ExampleLine({ onRemove }: { onRemove: () => void }) {
  return <div class="bl-example"><p class="muted">The washing machine is an example. This is what you find again years later.</p><Button size="sm" onClick={onRemove}>Remove the example</Button></div>;
}

/** The keyboard goes to the first field, once it is drawn. */
export const focusFirst = (): void => { requestAnimationFrame(() => document.querySelector<HTMLElement>(".bl-new input")?.focus()); };

export function FirstThing({ today, onAdd, onMore, onExample, onImport }: { today: string; onAdd: (fields: ThingFields) => Promise<void>; /** The whole form, with what is filled in here. */ onMore: (start: Start) => void; onExample: () => Promise<void>; onImport: () => void }) {
  const [name, setName] = useState(""), [place, setPlace] = useState(""), [years, setYears] = useState("0"), [bought, setBought] = useState(today);
  const [busy, setBusy] = useState(false), [missing, setMissing] = useState(false), [error, setError] = useState("");
  const form = useRef<HTMLFormElement>(null), covered = years !== "0";
  const at = (nth: number) => form.current?.querySelectorAll<HTMLElement>("input")[nth]?.focus();
  const filled = { ...(place.trim() ? { place } : {}), ...(covered ? { bought, warrantyMonths: Number(years) * 12 } : {}) };
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await work(); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  const save = () => { if (!name.trim()) { setMissing(true); at(0); return; } void run(() => onAdd({ name, ...filled })); };
  return (
    <div class="bl-first">
      <form ref={form} class="bl-new" onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={enterSaves(save)}>
        <ChipGroup label="Start with one of these" class="bl-starters">{STARTERS.map((n) => <Chip key={n} pressed={name === n} onClick={() => { setName(n); setMissing(false); at(1); }}>{n}</Chip>)}</ChipGroup>
        <div class="bl-pair">
          <Field label="What is it" value={name} onInput={(v) => { setName(v); setMissing(false); }} error={missing ? "Give it a name." : undefined} placeholder="Washing machine" onEnter={save} />
          <Field label="Where it is kept" value={place} onInput={setPlace} placeholder="Kitchen" onEnter={save} />
        </div>
        <div class="bl-warranty">
          <div class="bl-field"><span class="lbl">Warranty</span><Segmented kind="choice" label="Warranty" value={years} onChange={setYears} items={YEARS} /></div>
          {covered && <DateField label="Bought on" value={bought} max={today} onInput={setBought} width={textPx(180)} />}
        </div>
        {covered && <p class="hint">{isDay(bought) ? `Until ${fullDate(addMonths(bought, Number(years) * 12))}` : "Say when it was bought, so the end can be counted."}</p>}
        <ErrorNote error={error} />
        <div class="bl-do"><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>Add thing</BusyButton><Button haspopup="dialog" onClick={() => onMore({ ...(name.trim() ? { name } : {}), ...filled })}>More details</Button></div>
      </form>
      <div class="bl-do"><Button size="sm" kind="ghost" icon="eye" disabled={busy} onClick={() => void run(onExample)}>See an example</Button><Button size="sm" kind="ghost" icon="upload" haspopup="dialog" onClick={onImport}>Import a list</Button></div>
    </div>
  );
}
