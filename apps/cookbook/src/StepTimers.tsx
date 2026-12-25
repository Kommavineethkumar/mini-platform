// A timer for each time a step names. It is Mini's own timer: it counts down beside the menu bar and in the Timers widget, can be
// paused and stopped there, and says when it is up also after Cookbook is closed.
import { Button } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { words } from "./api";
import { minutesText } from "./dish";
import { startTimer } from "./neighbours";
import { timesIn } from "./stepTimer";

/** `ends`: when the timers of this step that were started here are up, by their minutes. */
export function StepTimers({ step, name, ends, onStart }: { step: string; name: string; ends: Readonly<Record<number, number>>; onStart: (minutes: number, at: number) => void }) {
  const [busy, setBusy] = useState(0), [said, setSaid] = useState(""), [now, setNow] = useState(Date.now);
  const times = timesIn(step), next = Math.min(...Object.values(ends).filter((at) => at > now));
  // Once one is up it can be started again.
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [next]);
  if (!times.length) return null;
  const start = async (minutes: number): Promise<void> => {
    if (busy) return;
    setBusy(minutes); setSaid("");
    try { const at = await startTimer(name, minutes, () => setSaid("Mini asks you first. Your answer starts the timer.")); setNow(Date.now()); setSaid(""); onStart(minutes, at); } catch (e) { setSaid(words(e)); } finally { setBusy(0); }
  };
  return (
    <div class="step-timers">
      {times.map((m) => { const at = ends[m] ?? 0; return at > now
        ? <span key={m} role="status" class="muted num">{`Timer for ${minutesText(m)} is up at ${new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`}</span>
        : <Button key={m} icon="clock" busy={busy === m} disabled={!!busy} onClick={() => void start(m)}>{`Start a timer for ${minutesText(m)}`}</Button>; })}
      {said && <p role="status" class="muted">{said}</p>}
    </div>
  );
}
