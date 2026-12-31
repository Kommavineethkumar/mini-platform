// "Remind me" about one item of an app: a small dialog with the few times that make sense now, a day and time of one's own, and
// "Keep reminding until done". Any app shows it for one of its items; the reminder is Mini's own (Platform tools keeps it), so it comes
// with the others, stands on the Reminders page and opens the item again. The times and the asking are in @mini/types/remindMe.
//
//   {remind && <RemindMeDialog what={{ text: invoice.number, about: { app: mini.app.id, params: { invoice: invoice.id } } }}
//     invoke={mini.invoke} onClose={() => setRemind(null)} onSet={(said) => toast(said)} />}
import { useMemo, useState } from "preact/hooks";
import { pickedAt, remindMe, remindTimes, type RemindWhat } from "@mini/types/remindMe";
import { Checkbox, Dialog, ErrorNote, Button, useFieldId } from "./components";
import { DateInput } from "./dateBox";
import { BusyButton } from "./pending";
import { addDays } from "./quickAdd";
import "./remindMe.css";

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }), dayClock = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
const pad = (n: number): string => String(n).padStart(2, "0");
const sameDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString();
/** "today at 6:00 PM", "tomorrow at 9:00 AM", "Mon, 9:00 AM". */
export function remindSaid(at: number, now: number): string {
  if (sameDay(at, now)) return `today at ${clock.format(at)}`;
  if (sameDay(at, addDays(now, 1))) return `tomorrow at ${clock.format(at)}`;
  return at - now < 7 * 86_400_000 ? dayClock.format(at) : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(at);
}

export interface RemindMeProps {
  what: Omit<RemindWhat, "keep">;
  /** The app's own `mini.invoke`. */
  invoke: (action: string, input: unknown) => Promise<{ status: string; output?: unknown; error?: { message?: string } }>;
  onClose: () => void;
  /** It is set: a line to say, such as "Reminder set for tomorrow at 9:00 AM". */
  onSet?: (said: string, made: { id: string; at: number }) => void;
  /** The person's own evening and morning, in minutes of the day, when the app knows them. */
  evening?: number; morning?: number;
}

export function RemindMeDialog({ what, invoke, onClose, onSet, evening, morning }: RemindMeProps) {
  const now = useMemo(() => Date.now(), []), times = useMemo(() => remindTimes(now, evening, morning), [now, evening, morning]);
  const [chosen, setChosen] = useState<string>(times[0]?.id ?? "own");
  const first = new Date(times.find((t) => t.id === "morning")?.at ?? now + 86_400_000);
  const [day, setDay] = useState(`${first.getFullYear()}-${pad(first.getMonth() + 1)}-${pad(first.getDate())}`), [time, setTime] = useState(`${pad(first.getHours())}:${pad(first.getMinutes())}`);
  const [keep, setKeep] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  // The day or the time that cannot be: the two boxes say so too, until either is another.
  const [past, setPast] = useState(false), why = useFieldId("rm");
  const wrong = past && chosen === "own" ? { "aria-invalid": true, "aria-describedby": why } : {};
  async function save() {
    if (busy) return;
    const at = chosen === "own" ? pickedAt(day, time, Date.now()) : times.find((t) => t.id === chosen)?.at ?? null;
    if (at === null) { setPast(true); setError("Choose a day and a time that are still ahead."); return; }
    setBusy(true); setPast(false); setError("");
    try { const made = await remindMe(invoke, { ...what, keep }, at); onSet?.(`Reminder set for ${remindSaid(made.at, Date.now())}`, made); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : "Mini could not set the reminder. Try again."); setBusy(false); }
  }
  const move = (e: KeyboardEvent) => {
    const all = [...times.map((t) => t.id as string), "own"], i = all.indexOf(chosen), step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    // Enter on a time sets the reminder for it: the time is chosen already, so there is nothing else Enter could mean.
    if (e.key === "Enter" && !busy) { e.preventDefault(); void save(); return; }
    if (!step) return;
    e.preventDefault();
    const next = all[(i + step + all.length) % all.length] ?? "own";
    setChosen(next);
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-time="${next}"]`)?.focus();
  };
  const row = (id: string, label: string, sub: string) => (
    // biome-ignore lint/a11y/useSemanticElements: a choice is drawn as a row with its time beside it and keeps the kit's rules for a button; a native radio would look different
    <button key={id} type="button" role="radio" aria-checked={chosen === id} tabIndex={chosen === id ? 0 : -1} data-time={id} class="mini-remind-row" onClick={() => { setChosen(id); setError(""); }}>
      <span class="mini-remind-dot" aria-hidden="true" /><span class="mini-remind-label">{label}</span><span class="mini-remind-sub num">{sub}</span>
    </button>
  );
  return (
    <Dialog title="Remind me" sub={what.text} width={400} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Setting…" onClick={() => void save()}>Set reminder</BusyButton></>}>
      <form class="mini-remind" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div role="radiogroup" aria-label="When" class="mini-remind-times" onKeyDown={move}>
          {times.map((t) => row(t.id, t.label, t.id === "week" ? dayClock.format(t.at) : clock.format(t.at)))}
          {row("own", "Another time", chosen === "own" ? "" : "Pick a day and time")}
        </div>
        {chosen === "own" && <div class="mini-remind-own">
          <DateInput class="inp" aria-label="Day" value={day} {...wrong} onInput={(d) => { setDay(d); setPast(false); setError(""); }} />
          <input class="inp" type="time" aria-label="Time" value={time} {...wrong} onInput={(e) => { setTime(e.currentTarget.value); setPast(false); setError(""); }} />
        </div>}
        <Checkbox checked={keep} onChange={setKeep} label="Keep reminding until done" sub="Said again after 10 minutes, then less often, four times at most." />
        <ErrorNote id={why} error={error} />
      </form>
    </Dialog>
  );
}
