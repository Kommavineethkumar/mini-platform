// "Skip runs…" in a routine's menu (../skip.ts): leave out the next run, or every run until a day, and go on by itself after
// that. Each choice says when the routine runs again, so there is nothing to work out.
import { Button, DateField, Dialog, Radio } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useMemo, useRef, useState } from "preact/hooks";
import { deviceTzOffset, deviceZone, formatWhen, midLine } from "../core";
import { type Clock, type SkipChoice, type SkipId, SKIP_MAX_DAYS, dateUntil, dayField, runAt, skipChoices } from "../skip";
import { type RoutineRow, api, explain } from "./api";
import { useFocusBack } from "./focus";

const LABEL: Record<SkipChoice["id"], string> = { next: "The next run only", today: "The rest of today", week: "For a week" };

/** "Runs again Mon 28 Dec 09:00", as the row shows its times. */
const again = (r: RoutineRow, back: number | undefined, clock: Clock, now: number) =>
  back === undefined ? "Then it goes back to its own schedule" : `Runs again ${midLine(formatWhen(back, clock.tz, now, r.schedule.timeZone))}`;

export function SkipRuns({ routine: r, onClose, onSkipped }: { routine: RoutineRow; onClose: () => void; onSkipped: () => void }) {
  const clock = useMemo<Clock>(() => ({ zone: deviceZone(), tz: deviceTzOffset() }), []);
  const [now] = useState(() => Date.now());
  const choices = useMemo(() => skipChoices(r, clock, now), []);
  const [picked, setPicked] = useState<SkipId>(choices[0]?.id ?? "date");
  const [day, setDay] = useState(() => dayField(clock, now, 7));
  const [busy, setBusy] = useState(false);
  useFocusBack(busy);
  const saving = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = dateUntil(clock, now, day);
  const dayBack = typeof chosen === "number" ? runAt(r, chosen, now) : undefined;
  // A day before the next run would skip nothing: say so rather than close as if it had worked.
  const dayProblem = typeof chosen === "string" ? chosen : typeof r.host?.nextAt === "number" && chosen <= r.host.nextAt ? "No run is due before that day. Choose a later one." : null;
  const until = picked === "date" ? (dayProblem ? undefined : (chosen as number)) : choices.find((c) => c.id === picked)?.until;

  const skip = async () => {
    if (saving.current || until === undefined) return;
    saving.current = true;
    setBusy(true); setError(null);
    try {
      await api.skipRuns(r.id, until);
      const back = runAt(r, until, now);
      mini.ui.toast(`Skipping “${r.label}”. ${again(r, back, clock, now)}`);
      onSkipped();
      onClose();
    } catch (e) { setError(explain(e)); setBusy(false); saving.current = false; }
  };

  return (
    <Dialog title={`Skip runs of “${r.label}”`} width={420} onClose={() => { if (!saving.current) onClose(); }}
      sub={`It stays on and goes back to its schedule by itself. Run now still works${r.triggerOnEvent ? ", and so does its event" : ""}.`}
      footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button kind="primary" onClick={() => void skip()} disabled={busy || until === undefined}>{busy ? "Saving…" : "Skip runs"}</Button></>}>
      <div class="rc-skip" role="radiogroup" aria-label="Skip">
        {choices.map((c) => <Radio key={c.id} name="skip" checked={picked === c.id} onChange={() => setPicked(c.id)} label={LABEL[c.id]} sub={again(r, c.back, clock, now)} />)}
        <Radio name="skip" checked={picked === "date"} onChange={() => setPicked("date")} label="Until a day I choose" sub={picked === "date" && !dayProblem ? again(r, dayBack, clock, now) : undefined} />
        {picked === "date" && <div class="rc-skip-day"><DateField ariaLabel="Run again from" value={day} onInput={setDay} min={dayField(clock, now, 1)} max={dayField(clock, now, SKIP_MAX_DAYS)} error={dayProblem ?? undefined} /></div>}
      </div>
      {error && <div class="rc-err" role="alert">{error}</div>}
    </Dialog>
  );
}
