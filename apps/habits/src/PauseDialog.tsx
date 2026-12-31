// A pause with an end: the habits start again by themselves on the day that is chosen, so nobody has to remember it.
import { BusyButton, Button, DateField, Dialog, ErrorNote } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import type { HabitView } from "./core";
import { dateText, parseDate } from "./days";
import { explain } from "./useHabits";

const WEEK = 7, AHEAD_DAYS = 366;

/** `all`: every habit that is on, asked for once. `onSave` gets the first day they count again. */
export function PauseDialog({ habits, all, today, onSave, onClose }: { habits: readonly HabitView[]; all?: boolean; today: number; onSave: (until: number) => Promise<void>; onClose: () => void }) {
  const one = all ? undefined : habits[0], was = one?.pausedUntil;
  const [text, setText] = useState(was ?? dateText(today + WEEK)), [busy, setBusy] = useState(false), [error, setError] = useState(""), [wrong, setWrong] = useState(""), form = useRef<HTMLFormElement>(null);
  const say = (words: string) => { setWrong(words); form.current?.querySelector("input")?.focus(); };
  async function save() {
    if (busy) return;
    const until = parseDate(text);
    if (until === null) { say("Choose the day to start again."); return; }
    if (until <= today) { say("Choose a day that is still to come."); return; }
    if (until > today + AHEAD_DAYS) { say("Choose a day within a year."); return; }
    setBusy(true); setError("");
    try { await onSave(until); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title={one ? one.status === "paused" ? `When does ${one.name} start again?` : `Pause ${one.name}` : `Pause all ${habits.length} habits`} width={360} typed={[text]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{one?.status === "paused" ? "Save" : "Pause"}</BusyButton></>}>
      <form ref={form} class="form" onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && !e.repeat && e.target instanceof HTMLInputElement) { e.preventDefault(); void save(); } }}>
        <DateField label="Start again on" value={text} min={dateText(today + 1)} onInput={(v) => { setText(v); setError(""); setWrong(""); }} required error={wrong || undefined} hint={one ? "It starts again by itself. Its run stays as it is." : "They start again by themselves. Their runs stay as they are."} />
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
