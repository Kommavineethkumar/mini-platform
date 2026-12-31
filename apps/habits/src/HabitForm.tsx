// Add a habit, or change one: a name and how often. The amount and the start date are for those who need them.
import { Button, BusyButton, Checkbox, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, LinkButton, NumberField, Radio, Segmented, Select, useListMotion } from "@mini/kit";
import { Fragment } from "preact";
import { useRef, useState } from "preact/hooks";
import { AMOUNT_MAX, type Every, type HabitView, NAME_MAX, num, stepOf, type Ticker, UNIT_MAX } from "./core";
import { DAY_IDS, type DayId, shortWeekday, weekdayName } from "./days";
import { cleanName, type Details } from "./edits";
import { oftenOf, readLine } from "./typed";
import { useTickers } from "./useFollow";
import { explain } from "./useHabits";

const EVERY: { value: Every; label: string }[] = [{ value: "day", label: "Every day" }, { value: "days", label: "On chosen days" }, { value: "week", label: "A number of times a week" }];
/** `only`: how to keep to some of them by name, where the app tells names. */
const TICKS: Record<Ticker, { label: string; only?: { field: string; placeholder: string }; counts: string }> = {
  flashcards: { label: "When I answer cards in Flashcards", only: { field: "Only decks with this in their name", placeholder: "Any deck" }, counts: "the cards you answer" },
  focus: { label: "When I finish a focus block", only: { field: "Only blocks with this in their name", placeholder: "Any block" }, counts: "the minutes you focused" },
  workouts: { label: "When I finish a workout in Workouts", counts: "the workouts you finish" },
};
/** A line may say more than the name, so it may be longer. */
const LINE_MAX = 200;
const TIMES = ["1", "2", "3", "4", "5", "6", "7"].map((n) => ({ value: n, label: n }));

/** `save` answers what went wrong, or nothing when it is saved. `team` is there for a new habit where the person can keep one together
 *  with others: `whose` are the people who keep one of that name there already, whom they would join. */
export function HabitForm({ habit, start, today, team, save, onClose }: { habit?: HabitView; /** What a new one is filled in with. */ start?: Details; today: string; team?: { place: string; whose: (name: string) => { who: string; starts: string } }; save: (d: Details, together: boolean) => Promise<string>; onClose: () => void }) {
  const [line, setLine] = useState(habit?.name ?? start?.name ?? ""), [ownEvery, setEvery] = useState<Every>(habit?.every ?? start?.every ?? "day");
  const [ownDays, setDays] = useState<DayId[]>(habit?.days.length ? habit.days : start?.days as DayId[] | undefined ?? ["mon", "wed", "fri"]), [ownTimes, setTimes] = useState(String(habit?.times || start?.times || 3));
  const [ownAmount, setAmount] = useState<number | null>(habit?.amount ?? start?.amount ?? 1), [ownUnit, setUnit] = useState(habit?.unit ?? start?.unit ?? ""), [from, setFrom] = useState(habit?.from ?? today);
  // A new one can be said in one line, as on the first screen: "Piano twice a week". What it says fills in the choices, and what the
  // person sets by hand counts more. A habit that is there already is only ever renamed.
  const [whole, setWhole] = useState(false), [mine, setMine] = useState({ often: false, amount: false });
  const read = habit || whole ? null : readLine(line), says = read && read.name !== line.trim().replace(/[\s,;:.–-]+$/u, "").replace(/\s+/g, " ") ? read : null;
  const name = says?.name ?? line, asSaid = !mine.often && says ? says : null, counted = !mine.amount && says?.amount !== undefined ? says : null;
  const every = asSaid ? asSaid.every ?? "day" : ownEvery, days = asSaid?.days as DayId[] | undefined ?? ownDays, times = asSaid?.times ? String(asSaid.times) : ownTimes, amount = counted?.amount ?? ownAmount, unit = counted?.unit ?? ownUnit;
  /** A choice made by hand starts from what is on screen, and is no longer the line's. */
  const often = (to: { every?: Every; days?: DayId[]; times?: string }) => { setEvery(to.every ?? every); setDays(to.days ?? days); setTimes(to.times ?? times); setMine((m) => ({ ...m, often: true })); };
  const count = (to: { amount?: number | null; unit?: string }) => { setAmount(to.amount === undefined ? amount : to.amount); setUnit(to.unit ?? unit); setMine((m) => ({ ...m, amount: true })); };
  const there = useTickers(), had = habit?.ticksWith?.app, tickers = (Object.keys(TICKS) as Ticker[]).filter((t) => t === had || there.includes(t));
  const [ticker, setTicker] = useState<Ticker | "none">(had ?? "none"), [only, setOnly] = useState(habit?.ticksWith?.name ?? ""), byName = ticker === "none" ? undefined : TICKS[ticker].only;
  const [nameError, setNameError] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [together, setTogether] = useState(false), joins = team && together ? team.whose(name.trim()) : undefined, whose = joins?.who;
  const form = useRef<HTMLFormElement>(null), fields = useRef<HTMLFieldSetElement>(null);
  // What a choice asks for next comes in under it, and the rest of the form makes room.
  useListMotion(fields, every === "day" ? [] : [every], { selector: ".often-more" });

  async function submit() {
    if (busy) return;
    setError("");
    try { cleanName(name); } catch (e) { setNameError(explain(e)); form.current?.querySelector("input")?.focus(); return; }
    if (every === "days" && !days.length) { setError("Choose at least one day of the week."); return; }
    if (together && !whose && from < today) { setError("Choose today to start on, or a later day."); return; }
    setBusy(true);
    const wrong = await save({ name, every, ...(every === "days" ? { days } : {}), ...(every === "week" ? { times: Number(times) } : {}), amount: amount ?? 1, unit, from, ...(ticker !== "none" ? { ticksWith: { app: ticker, ...(byName ? { name: only } : {}) } } : had ? { ticksWith: { app: ticker } } : {}) }, !!team && together);
    if (wrong) { setBusy(false); setError(wrong); }
  }
  const flip = (d: DayId) => often({ days: days.includes(d) ? days.filter((x) => x !== d) : [...days, d] });
  // Enter saves from any field, as in any form; on a button it presses the button.
  const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Enter" && !e.isComposing && e.target instanceof HTMLInputElement) { e.preventDefault(); void submit(); } };

  return (
    <Dialog title={habit ? "Edit habit" : "Add habit"} width={440} typed={[line, every, [...days].sort(), times, amount, unit, from, ticker, only, together]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void submit()}>{habit ? "Save changes" : "Add habit"}</BusyButton></>}>
      <form ref={form} class="form" onSubmit={(e) => { e.preventDefault(); void submit(); }} onKeyDown={onKeyDown}>
        <div><Field label="Name" value={line} autoFocus required placeholder={habit ? "Read" : "Read, or Piano twice a week"} error={nameError || undefined} onInput={(v) => { setLine([...v].slice(0, habit ? NAME_MAX : LINE_MAX).join("")); if (!v.trim()) setWhole(false); setNameError(""); }} />
        {!habit && <p class="says muted" role="status">{says && <>{`${says.name} · ${oftenOf({ every, days, times: Number(times), amount: amount ?? 1, unit })}. `}<LinkButton size="inline" onClick={() => { setWhole(true); form.current?.querySelector("input")?.focus(); }}>Keep it all as the name</LinkButton></>}</p>}</div>
        <fieldset ref={fields} class="often">
          <legend class="lbl">How often</legend>
          {EVERY.map((e) => (
            <Fragment key={e.value}>
              <Radio name="often" label={e.label} checked={every === e.value} onChange={() => often({ every: e.value })} />
              {every === e.value && e.value === "days" && <ChipGroup label="Days" class="often-more">{DAY_IDS.map((d, i) => <Chip key={d} pressed={days.includes(d)} label={weekdayName(i)} onClick={() => flip(d)}>{shortWeekday(i)}</Chip>)}</ChipGroup>}
              {every === e.value && e.value === "week" && <div class="often-more often-times"><Segmented kind="choice" label="Times a week" items={TIMES} value={times} onChange={(t) => often({ times: t })} /><span class="muted">{times === "1" ? "time" : "times"}, on any days</span></div>}
            </Fragment>
          ))}
        </fieldset>
        {team && <Checkbox checked={together} onChange={setTogether} label={`Keep it together with people in ${team.place}`} sub={!together ? undefined : whose ? `${whose} already. You join in, and they see the days you do it from ${joins?.starts || "today"} on.` : `They see its name, how often it is, that you keep it, and the days you do it from ${from > today ? "that day" : "today"} on.`} />}
        {together && !whose && <DateField label="Start on" value={from} min={today} onInput={setFrom} required hint="With a later day, others can join before it starts." />}
        <Disclosure title="More details" defaultOpen={(start?.amount ?? 1) > 1 || !!habit && (habit.amount > 1 || !!habit.unit || habit.from > today || !!had)}>
          <div class="more-fields">
            <div class="pair">
              <NumberField label="Amount for a day" value={amount} min={(amount ?? 1) < 100 ? 1 : 0} max={AMOUNT_MAX} step={stepOf((amount ?? 1) + 1)} steppers onInput={(n) => count({ amount: n })} />
              <Field label="What you count" value={unit} placeholder="glasses" onInput={(v) => count({ unit: [...v].slice(0, UNIT_MAX).join("") })} />
            </div>
            <p class="hint">{`With an amount above 1, each press adds ${stepOf(amount ?? 1) === 1 ? "one" : num(stepOf(amount ?? 1))}.`} “Enter an amount” in its menu takes any number at once.</p>
            {tickers.length > 0 && <Select label="Tick it for me" value={ticker} options={[{ value: "none", label: "No, I tick it myself" }, ...tickers.map((t) => ({ value: t, label: TICKS[t].label }))]} onChange={setTicker} hint={ticker === "none" ? undefined : `Habits looks when you open it, and before the evening reminder.${(amount ?? 1) > 1 ? ` The amount counts ${TICKS[ticker].counts}.` : ""}`} />}
            {byName && <Field label={byName.field} value={only} placeholder={byName.placeholder} onInput={(v) => setOnly([...v].slice(0, NAME_MAX).join(""))} />}
            {!together && <DateField label="From" value={from} onInput={setFrom} required />}
          </div>
        </Disclosure>
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
