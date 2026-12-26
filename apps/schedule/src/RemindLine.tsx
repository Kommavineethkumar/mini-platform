// "Reminders" in the event form: when this person is told of this event, one line until it is opened. The usual, times of its own, or
// none. It is theirs alone, also on an event that others see, so it is there for someone who can only look at the event too. What the
// times mean is ownRemind.ts. The usual ones are changed here or from More (UsualDialog), and are saved at once.
import { useId, useState } from "preact/hooks";
import { Button, Dialog, Disclosure, Field, Icon, Segmented, Select } from "@mini/kit";
import { DAY_MINUTES, MINUTE } from "./model";
import { EARLIEST, MORNING, TIMES_MAX, cleanTimes, ownFor, ownFromText, ownText, remindsAt, timeSaid, timesSaid, upper, usualOf, wholeBefore, type Minds, type Usual } from "./ownRemind";

/** Offered to press; any other time is typed. */
const TIMED = [0, 5, 10, 15, 30, 60, DAY_MINUTES, 7 * DAY_MINUTES];
const WHOLE = [wholeBefore(0, MORNING), wholeBefore(1, 18 * 60), wholeBefore(1, MORNING), wholeBefore(7, MORNING)];
const UNITS = { minutes: 1, hours: 60, days: DAY_MINUTES, weeks: 7 * DAY_MINUTES } as const;
type Unit = keyof typeof UNITS;

const SHORT: Record<number, string> = { 0: "At the start", 60: "1 hour", [DAY_MINUTES]: "1 day", [7 * DAY_MINUTES]: "1 week" };
const shortSaid = (n: number, whole: boolean, hour12: boolean): string =>
  whole ? upper(timeSaid(n, true, hour12)) : SHORT[n] ?? (n < 60 ? `${n} min` : timeSaid(n, false, hour12).replace(/ before$/, ""));

interface TimesProps { times: readonly number[]; whole: boolean; hour12: boolean; label: string; disabled?: boolean | undefined; onChange: (times: number[]) => void }

/** The times as buttons that stay pressed, nearest first, and a way to add any other. */
export function Times({ times, whole, hour12, label, disabled, onChange }: TimesProps) {
  const [typing, setTyping] = useState(false);
  const [amount, setAmount] = useState(whole ? "2" : "45"), [unit, setUnit] = useState<Unit>("minutes"), [clock, setClock] = useState("09:00");
  // One that was typed keeps its button while the panel is open, so that a second press can bring it back.
  const [added, setAdded] = useState<number[]>([]);
  const shown = [...new Set([...(whole ? WHOLE : TIMED), ...added, ...times])].sort((a, b) => a - b);
  const full = times.length >= TIMES_MAX;
  const n = /^\d{1,4}$/.test(amount.trim()) ? Number(amount.trim()) : Number.NaN, m = /^(\d{1,2}):(\d{2})/.exec(clock);
  const asked = whole ? (m ? wholeBefore(n, Number(m[1]) * 60 + Number(m[2])) : Number.NaN) : n * UNITS[unit];
  const wrong = !Number.isFinite(asked) ? "Use a whole number." : asked > EARLIEST ? "At most 4 weeks before." : undefined;
  const add = () => {
    if (wrong || full) return;
    setAdded((was) => [...was, asked]);
    onChange(cleanTimes([...times, asked], whole));
    setTyping(false);
  };
  return (
    <div class="remind-times">
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset draws its own frame and legend, and the form lays these in rows. */}
      <div role="group" aria-label={label} class="remind-picks">
        {shown.map((t) => {
          const on = times.includes(t);
          return <Button key={t} size="sm" pressed={on} label={upper(timeSaid(t, whole, hour12))} disabled={disabled || (full && !on)}
            onClick={() => onChange(on ? times.filter((x) => x !== t) : cleanTimes([...times, t], whole))}>{shortSaid(t, whole, hour12)}</Button>;
        })}
        {!typing && <Button size="sm" kind="ghost" icon="plus" disabled={disabled || full} onClick={() => setTyping(true)}>Another time</Button>}
      </div>
      {typing && <div class="remind-other">
        <Field label={whole ? "Days before" : "How long before"} type="number" name="schedule-remind" value={amount} onInput={setAmount} onEnter={add} error={wrong} />
        {whole ? <Field label="At" type="time" name="schedule-remind-at" value={clock} onInput={setClock} onEnter={add} />
          : <Select label="Counted in" value={unit} options={(Object.keys(UNITS) as Unit[]).map((u) => ({ value: u, label: upper(u) }))} onChange={setUnit} />}
        <span class="remind-add"><Button size="sm" onClick={add} disabled={!!wrong}>Add</Button><Button size="sm" kind="ghost" onClick={() => setTyping(false)}>Cancel</Button></span>
      </div>}
      {full && <p class="when-said">{`That is as many as an event can have, ${TIMES_MAX}.`}</p>}
    </div>
  );
}

export interface RemindView {
  minds: Minds;
  /** Whether the person is reminded of anything: the switch in Schedule's settings and in More. */
  on: boolean;
  /** The event is this person's: the usual reminders are for those alone. */
  mine: boolean;
  hour12: boolean;
  /** Turns them on: for every event, or only for those with times of their own. */
  onTurnOn: (every: boolean) => Promise<void>;
  onUsual: (usual: Usual) => Promise<void>;
}
type How = "usual" | "own" | "none";
const HOWS: { value: How; label: string }[] = [{ value: "usual", label: "The usual" }, { value: "own", label: "Choose times" }, { value: "none", label: "None" }];

/** What the closed line says. */
export function remindSaid(text: string | undefined, whole: boolean, v: Pick<RemindView, "minds" | "on" | "mine" | "hour12">): string {
  const own = ownFor(ownFromText(text), whole);
  if (own && own.times.length === 0) return "None";
  if (own) return `${upper(timesSaid(own.times, whole, v.hour12))}${v.on ? "" : " · turned off"}`;
  if (!v.on) return "Off";
  const usual = v.mine ? usualOf(v.minds)[whole ? "whole" : "timed"] : [];
  return usual.length ? upper(timesSaid(usual, whole, v.hour12)) : "None";
}

export function RemindLine({ value, whole, start, repeats, now, disabled, onChange, ...v }: RemindView & {
  /** As the draft holds it (ownRemind.ts `ownText`). */
  value: string | undefined; whole: boolean; start: number | null; repeats: boolean; now: number; disabled?: boolean; onChange: (value: string | undefined) => void;
}) {
  const { minds, on, mine, hour12 } = v, [open, setOpen] = useState(false), [usualOpen, setUsualOpen] = useState(false), [busy, setBusy] = useState(false), [failed, setFailed] = useState("");
  const own = ownFor(ownFromText(value), whole), kind = whole ? "whole" : "timed", usual = usualOf(minds)[kind];
  const [emptied, setEmptied] = useState(false);
  const how: How = !own ? "usual" : own.times.length || emptied ? "own" : "none";
  const say = (times: number[]) => onChange(ownText({ times, ...(whole && times.length ? { whole: true as const } : {}) }));
  const choose = (next: How) => {
    setEmptied(false);
    if (next === "usual") onChange(undefined);
    else if (next === "none") say([]);
    else if (how !== "own") say(mine && usual.length ? [...usual] : whole ? [wholeBefore(0, MORNING)] : [10]);
  };
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setFailed("");
    try { await work(); } catch (e) { setFailed(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  // One that was past when it was chosen does not come any more. Close to the start it still does, at once.
  const past = !own || repeats || start === null ? [] : own.times.filter((n) => remindsAt(start, n, whole) < now - MINUTE && (whole || n > 15 || start <= now));
  const id = useId();
  return (
    <Disclosure class="remind" title="Reminders" sub={open ? undefined : <span class="remind-said"><Icon name="bell" size={12} />{remindSaid(value, whole, v)}</span>} open={open} onToggle={setOpen}>
      <div class="remind-body">
        <Segmented kind="choice" label="Reminders" items={HOWS} value={how} onChange={(h) => { if (!disabled) choose(h); }} />
        {how === "usual" && <p class="when-said remind-now">{mine ? usual.length ? `${upper(timesSaid(usual, whole, hour12))}, as for your other events.` : `Nothing is set as the usual for ${whole ? "whole days" : "events"}.` : "The usual reminders are for events you are on. Choose times to be reminded of this one."}{" "}
          <button type="button" aria-expanded={usualOpen} aria-controls={id} disabled={disabled} onClick={() => setUsualOpen(!usualOpen)}>{usualOpen ? "Done" : "Change the usual"}</button></p>}
        {how === "usual" && usualOpen && <div id={id} class="remind-usual">
          <Times times={usual} whole={whole} hour12={hour12} label={whole ? "The usual for whole days" : "The usual"} disabled={busy} onChange={(times) => void run(() => v.onUsual({ ...usualOf(minds), [kind]: times }))} />
          <p class="when-said">For every event of yours that has no times of its own. Saved at once.</p>
        </div>}
        {how === "own" && <Times times={own?.times ?? []} whole={whole} hour12={hour12} label="Remind me" disabled={disabled} onChange={(times) => { setEmptied(times.length === 0); say(times); }} />}
        {how === "own" && own?.times.length === 0 && <p class="when-said">Choose a time, or nothing comes for this event.</p>}
        {past.length > 0 && <p class="when-said" role="status">{`${upper(timesSaid(past, whole, hour12))} is past already, so ${past.length === 1 ? "that one does" : "those do"} not come.`}</p>}
        {!on && how !== "none" && <div class="remind-off" role="status">
          <p>{how === "own" ? "Reminders are turned off, so this one would not come. Turn them on:" : "Reminders are turned off. Turn them on:"}</p>
          <span>
            {how === "own" && <Button size="sm" disabled={busy} onClick={() => void run(() => v.onTurnOn(false))}>Only for events I choose</Button>}
            <Button size="sm" disabled={busy} onClick={() => void run(() => v.onTurnOn(true))}>For all my events</Button>
          </span>
        </div>}
        {failed && <p class="when-said" role="alert">{failed}</p>}
        <p class="when-said">Only you are reminded, on this device and while Mini is open. {repeats ? "It counts for each date." : "A new time for the event moves its reminders along."}</p>
      </div>
    </Disclosure>
  );
}

/** The usual reminders, from More. */
export function UsualDialog({ minds, hour12, onUsual, onClose }: Pick<RemindView, "minds" | "hour12" | "onUsual"> & { onClose: () => void }) {
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState("");
  const usual = usualOf(minds);
  const save = async (next: Usual) => {
    setBusy(true); setFailed("");
    try { await onUsual(next); } catch (e) { setFailed(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog title="Usual reminders" sub="For every event of yours that has no times of its own" width={460} onClose={onClose} footer={<><span class="grow" /><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <div class="remind-dialog">
        <section><h3>Events with a time</h3><Times times={usual.timed} whole={false} hour12={hour12} label="Events with a time" disabled={busy} onChange={(timed) => void save({ ...usual, timed })} /></section>
        <section><h3>Whole days</h3><Times times={usual.whole} whole hour12={hour12} label="Whole days" disabled={busy} onChange={(whole) => void save({ ...usual, whole })} /></section>
        {usual.timed.length + usual.whole.length === 0 && <p class="when-said" role="status">With nothing chosen here, only events with times of their own remind you.</p>}
        {failed && <p class="when-said" role="alert">{failed}</p>}
        <p class="when-said">Saved at once, on this device. A reminder comes while Mini is open. One that came up while it was closed is shown when you open Mini, if the event is still ahead.</p>
      </div>
    </Dialog>
  );
}
