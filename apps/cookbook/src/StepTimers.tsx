// A timer for each time a step names, and one of the person's own. They are Mini's own timers: they count down beside the menu bar
// and in the Timers widget too, and say when they are up also after Cookbook is closed. TimerBar.tsx shows the ones that run.
import { Button, Dialog, ErrorNote, NumberField } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { words } from "./api";
import { isGoing } from "./cookTimer";
import { minutesText } from "./dish";
import { startTimer } from "./neighbours";
import { timesIn } from "./stepTimer";
import type { CookTimer } from "./unfinished";

const ASKING = "Mini asks you first. Your answer starts the timer.";
/** The longest one Mini keeps. */
const LONGEST = 24 * 60;
const OFTEN = [1, 3, 5, 10, 15, 20, 30, 45];

/** `timers`: those of this step. `own`: with a button for a timer of any length. */
export function StepTimers({ step, name, timers, own, onStart }: { step: string; name: string; timers: readonly CookTimer[]; own?: boolean; onStart: (minutes: number, timer: { id: string; at: number }) => void }) {
  const [busy, setBusy] = useState(0), [said, setSaid] = useState(""), [now, setNow] = useState(Date.now), [asking, setAsking] = useState(false);
  const times = timesIn(step), next = Math.min(...timers.filter((t) => isGoing(t, now)).map((t) => t.at));
  // Once one is up it can be started again.
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [next]);
  if (!times.length && !own) return null;
  const start = async (minutes: number): Promise<void> => {
    if (busy) return;
    setBusy(minutes); setSaid("");
    try { const made = await startTimer(name, minutes, () => setSaid(ASKING)); setNow(Date.now()); setSaid(""); onStart(minutes, made); } catch (e) { setSaid(words(e)); } finally { setBusy(0); }
  };
  return (
    <div class="step-timers">
      {times.map((m) => {
        const on = timers.find((t) => t.minutes === m && (t.left !== undefined || isGoing(t, now)));
        if (!on) return <Button key={m} icon="clock" busy={busy === m} disabled={!!busy} onClick={() => void start(m)}>{`Start a timer for ${minutesText(m)}`}</Button>;
        return <span key={m} role="status" class="muted num">{on.left !== undefined ? `Timer for ${minutesText(m)} is paused` : `Timer for ${minutesText(m)} is up at ${new Date(on.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`}</span>;
      })}
      {own && <Button kind="ghost" icon={times.length ? "plus" : "clock"} disabled={!!busy} onClick={() => setAsking(true)}>{times.length ? "Another timer" : "Set a timer"}</Button>}
      {said && <p role="status" class="muted">{said}</p>}
      {asking && <TimerDialog onClose={() => setAsking(false)} onStart={(m) => { setAsking(false); void start(m); }} />}
    </div>
  );
}

function TimerDialog({ onStart, onClose }: { onStart: (minutes: number) => void; onClose: () => void }) {
  const [minutes, setMinutes] = useState<number | null>(null), [error, setError] = useState("");
  const go = (): void => { if (minutes !== null && Number.isInteger(minutes) && minutes >= 1 && minutes <= LONGEST) onStart(minutes); else setError(`Give whole minutes, from 1 to ${LONGEST}.`); };
  return (
    <Dialog title="Set a timer" sub="Pick a time, or type your own." width={360} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={go}>Start timer</Button></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <div class="often">{OFTEN.map((m) => <Button key={m} label={minutesText(m)} onClick={() => onStart(m)}>{`${m} min`}</Button>)}</div>
        <NumberField label="Minutes" value={minutes} min={1} max={LONGEST} steppers onInput={(v) => { setMinutes(v); setError(""); }} />
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
